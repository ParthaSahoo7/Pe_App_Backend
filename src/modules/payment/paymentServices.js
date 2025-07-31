import Stripe from 'stripe';
import Payment from './../../models/Payment.js';
import Order from './../../models/Order.js';
import Subscription from './../../models/Subscription.js';
import UserProfile from './../../models/UserProfile.js';
import logger from '../../utils/logger.js';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2023-10-16' });

const initiateSubscriptionPayment = async (userId, subscriptionData, log) => {
    log.info('Initiating subscription payment', { userId, subscriptionData });

    try {
        // Check for existing active subscription
        const existingSubscription = await Subscription.findOne({ userId, status: 'active' });
        if (existingSubscription) {
            log.warn('User already has an active subscription', { userId, subscriptionId: existingSubscription._id });
            throw new Error('User already has an active subscription.');
        }

        // Create Stripe customer if not exists
        let customer = await stripe.customers.list({ email: subscriptionData.email, limit: 1 });
        if (!customer.data.length) {
            customer = await stripe.customers.create({
                email: subscriptionData.email,
                name: subscriptionData.name
            });
        } else {
            customer = customer.data[0];
        }

        // Create Stripe subscription
        const stripeSubscription = await stripe.subscriptions.create({
            customer: customer.id,
            items: [{ price: subscriptionData.stripePriceId }],
            payment_behavior: 'default_incomplete',
            payment_settings: {
                payment_method_types: ['card', 'apple_pay', 'google_pay', 'paypal', 'sepa_debit', 'ideal', 'klarna', 'afterpay_clearpay']
            },
            expand: ['latest_invoice.payment_intent']
        });

        // Save subscription
        const subscription = new Subscription({
            userId,
            plan: subscriptionData.plan,
            status: 'active',
            startDate: new Date(),
            endDate: subscriptionData.plan === 'free' ? null : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
            features: subscriptionData.features
        });
        await subscription.save();

        // Save payment
        const payment = new Payment({
            userId,
            stripePaymentIntentId: stripeSubscription.latest_invoice.payment_intent.id,
            stripeSubscriptionId: stripeSubscription.id,
            type: 'subscription',
            subscriptionId: subscription._id,
            amount: stripeSubscription.latest_invoice.payment_intent.amount / 100,
            currency: stripeSubscription.latest_invoice.payment_intent.currency,
            paymentMethod: stripeSubscription.latest_invoice.payment_intent.payment_method_types[0],
            status: 'pending'
        });
        await payment.save();

        // Update UserProfile
        await UserProfile.findOneAndUpdate(
            { userId },
            { subscriptionId: subscription._id },
            { upsert: true }
        );

        log.info('Subscription payment initiated', { subscriptionId: subscription._id, paymentId: payment._id });
        return {
            clientSecret: stripeSubscription.latest_invoice.payment_intent.client_secret,
            paymentId: payment._id,
            subscriptionId: subscription._id
        };
    } catch (error) {
        log.error('Error initiating subscription payment', { error: error.message });
        throw new Error(error.message || 'Failed to initiate subscription payment.');
    }
};

const initiateMerchandisePayment = async (userId, orderData, log) => {
    log.info('Initiating merchandise payment', { userId, orderData });

    try {
        // Validate total amount
        const calculatedTotal = orderData.items.reduce((sum, item) => sum + item.quantity * item.price, 0);
        if (calculatedTotal !== orderData.totalAmount) {
            log.warn('Total amount mismatch', { userId, calculatedTotal, providedTotal: orderData.totalAmount });
            throw new Error('Total amount does not match item prices.');
        }

        // Create order
        const order = new Order({
            userId,
            items: orderData.items,
            totalAmount: orderData.totalAmount,
            currency: orderData.currency || 'usd'
        });
        await order.save();

        // Create Stripe PaymentIntent
        const paymentIntent = await stripe.paymentIntents.create({
            amount: Math.round(orderData.totalAmount * 100), // Convert to cents
            currency: orderData.currency || 'usd',
            payment_method_types: ['card', 'apple_pay', 'google_pay', 'paypal', 'sepa_debit', 'ideal', 'klarna', 'afterpay_clearpay'],
            metadata: { orderId: order._id.toString() }
        });

        // Save payment
        const payment = new Payment({
            userId,
            stripePaymentIntentId: paymentIntent.id,
            type: 'merchandise',
            orderId: order._id,
            amount: paymentIntent.amount / 100,
            currency: paymentIntent.currency,
            paymentMethod: paymentIntent.payment_method_types[0],
            status: 'pending'
        });
        await payment.save();

        log.info('Merchandise payment initiated', { orderId: order._id, paymentId: payment._id });
        return {
            clientSecret: paymentIntent.client_secret,
            paymentId: payment._id,
            orderId: order._id
        };
    } catch (error) {
        log.error('Error initiating merchandise payment', { error: error.message });
        throw new Error(error.message || 'Failed to initiate merchandise payment.');
    }
};

const handleWebhook = async (payload, signature, log) => {
    log.info('Handling Stripe webhook', { event: payload.type });

    try {
        const event = stripe.webhooks.constructEvent(
            payload,
            signature,
            process.env.STRIPE_WEBHOOK_SECRET
        );

        if (event.type === 'payment_intent.succeeded') {
            const paymentIntent = event.data.object;
            const payment = await Payment.findOneAndUpdate(
                { stripePaymentIntentId: paymentIntent.id },
                { status: 'succeeded' },
                { new: true }
            );
            if (!payment) {
                log.warn('Payment not found for PaymentIntent', { paymentIntentId: paymentIntent.id });
                throw new Error('Payment not found.');
            }
            if (payment.type === 'merchandise') {
                await Order.findByIdAndUpdate(payment.orderId, { status: 'completed' });
            }
            log.info('Payment succeeded', { paymentId: payment._id });
        } else if (event.type === 'payment_intent.payment_failed') {
            const paymentIntent = event.data.object;
            await Payment.findOneAndUpdate(
                { stripePaymentIntentId: paymentIntent.id },
                { status: 'failed' },
                { new: true }
            );
            log.info('Payment failed', { paymentIntentId: paymentIntent.id });
        } else if (event.type === 'invoice.payment_succeeded') {
            const invoice = event.data.object;
            const payment = await Payment.findOneAndUpdate(
                { stripeSubscriptionId: invoice.subscription },
                { status: 'succeeded' },
                { new: true }
            );
            if (!payment) {
                log.warn('Payment not found for subscription invoice', { subscriptionId: invoice.subscription });
                throw new Error('Payment not found.');
            }
            log.info('Subscription invoice payment succeeded', { paymentId: payment._id });
        }

        return { status: 'success' };
    } catch (error) {
        log.error('Error handling webhook', { error: error.message });
        throw new Error(error.message || 'Failed to handle webhook.');
    }
};

const getTransaction = async (userId, paymentId, log) => {
    log.info('Fetching transaction', { userId, paymentId });

    try {
        const payment = await Payment.findOne({ _id: paymentId, userId })
            .populate('subscriptionId')
            .populate('orderId');
        if (!payment) {
            log.warn('Transaction not found', { userId, paymentId });
            throw new Error('Transaction not found.');
        }
        return payment;
    } catch (error) {
        log.error('Error fetching transaction', { error: error.message });
        throw new Error(error.message || 'Failed to fetch transaction.');
    }
};

export default {
    initiateSubscriptionPayment,
    initiateMerchandisePayment,
    handleWebhook,
    getTransaction
};