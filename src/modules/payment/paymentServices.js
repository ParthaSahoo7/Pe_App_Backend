import mongoose from 'mongoose';
import { getStripe } from '../../config/stripe.js';
import Payment from '../../models/Payment.js';
import Order from '../../models/Order.js';
import UserAuth from '../../models/UserAuth.js';
import WebhookEvent from '../../models/WebhookEvent.js';
import { releaseInventory } from '../store/storeServices.js';
import { buildInvoiceNumber } from '../../domain/invoice.js';
import { httpError } from '../../utils/security.js';
import {
  sendOrderConfirmationEmail,
  sendOrderRefundEmail,
} from '../../utils/emailServices.js';

export async function notifyOrderConfirmedEmail(orderDoc) {
  if (!orderDoc?.user) return;
  try {
    const userId = orderDoc.user?._id || orderDoc.user;
    const customer = await UserAuth.findById(userId).select('email username firstName').lean();
    if (!customer?.email) return;
    const invoiceNumber = orderDoc.invoiceNumber || buildInvoiceNumber(orderDoc);
    await sendOrderConfirmationEmail(customer.email, {
      customerName: customer.firstName || customer.username || 'Listener',
      orderId: String(orderDoc._id),
      invoiceNumber,
      items: orderDoc.items || [],
      subtotalCents: orderDoc.subtotalCents,
      shippingCents: orderDoc.shippingCents,
      taxCents: orderDoc.taxCents,
      discountCents: orderDoc.discountCents,
      totalAmount: orderDoc.totalAmount,
      currency: orderDoc.currency || 'usd',
      shippingAddress: orderDoc.addressSnapshot,
      billingAddress: orderDoc.billingAddressSnapshot,
      billingSameAsShipping: orderDoc.billingSameAsShipping,
      placedAt: orderDoc.paidAt || orderDoc.createdAt || new Date(),
    });
  } catch (err) {
    console.warn('[paymentServices] Order confirmation email failed:', err?.message || err);
  }
}

async function notifyOrderRefundedEmail(orderDoc, { amountCents, reason } = {}) {
  if (!orderDoc?.user) return;
  try {
    const customer = await UserAuth.findById(orderDoc.user).select('email username firstName').lean();
    if (!customer?.email) return;
    await sendOrderRefundEmail(customer.email, {
      customerName: customer.firstName || customer.username || 'Listener',
      orderId: String(orderDoc._id),
      refundAmountCents: amountCents,
      refundAmountDollars: orderDoc.totalAmount,
      currency: orderDoc.currency || 'usd',
      reason: reason || orderDoc.refundReason || 'Full refund confirmed',
      refundedAt: orderDoc.refundedAt || new Date(),
    });
  } catch (err) {
    console.warn('[paymentServices] Order refund email failed:', err?.message || err);
  }
}

const initiateSubscriptionPayment = async () => {
  throw httpError(410, 'Use Apple or Google subscriptions.', 'NATIVE_BILLING_REQUIRED');
};

export async function orderIntent(order) {
  const stripe = getStripe();
  return stripe.paymentIntents.create(
    {
      amount: Math.round(order.totalAmount * 100),
      currency: order.currency,
      payment_method_types: ['card'],
      metadata: { orderId: String(order._id), userId: String(order.user) },
    },
    { idempotencyKey: `order:${order._id}` }
  );
}

async function markPaymentAndOrderPaid(payment, session) {
  const stripe = getStripe();
  const order = await Order.findById(payment.orderId).session(session);
  if (!order || order.inventoryReleased) {
    throw httpError(409, 'Paid order requires reconciliation.');
  }
  if (order.taxCalculationId && !order.taxTransactionId) {
    const tax = await stripe.tax.transactions.createFromCalculation(
      { calculation: order.taxCalculationId, reference: String(order._id) },
      { idempotencyKey: `order-tax:${order._id}` }
    );
    await Order.updateOne({ _id: order._id }, { $set: { taxTransactionId: tax.id } }, { session });
  }
  payment.status = 'succeeded';
  await payment.save({ session });
  const paidAt = new Date();
  const invoiceNumber = buildInvoiceNumber({ ...order.toObject(), paidAt });
  const updated = await Order.findOneAndUpdate(
    { _id: payment.orderId, status: 'pending', inventoryReleased: false },
    {
      $set: {
        status: 'paid',
        paidAt,
        invoiceNumber: order.invoiceNumber || invoiceNumber,
        invoiceIssuedAt: order.invoiceIssuedAt || paidAt,
      },
      $push: {
        trackingEvents: {
          status: 'paid',
          title: 'Payment Confirmed',
          description: `Payment confirmed (${order.invoiceNumber || invoiceNumber}) and queued for fulfillment.`,
          source: 'system',
          timestamp: paidAt,
        },
      },
    },
    { session, new: true }
  );
  return { order: updated || order, transitionedToPaid: Boolean(updated) };
}

const createPayment = async ({ userId, orderId }) => {
  const order = await Order.findOne({ _id: orderId, user: userId });
  if (!order) throw httpError(404, 'Order not found.');
  if (
    order.status !== 'pending' ||
    order.inventoryReleased ||
    order.reservationExpiresAt <= new Date()
  ) {
    throw httpError(409, 'Order is no longer payable.');
  }
  const intent = await orderIntent(order);
  await Order.updateOne({ _id: order._id }, { $set: { stripePaymentIntentId: intent.id } });
  const payment = await Payment.findOneAndUpdate(
    { stripePaymentIntentId: intent.id },
    {
      $setOnInsert: {
        userId,
        orderId,
        type: 'merchandise',
        amount: order.totalAmount,
        currency: order.currency,
        paymentMethod: 'card',
        status: 'pending',
      },
    },
    { upsert: true, new: true, runValidators: true }
  );
  return { payment, clientSecret: intent.client_secret };
};

const initiateMerchandisePayment = async (userId, data) => {
  const { payment, clientSecret } = await createPayment({ userId, orderId: data.orderId });
  const publishableKey = (process.env.STRIPE_PUBLISHABLE_KEY || '').trim();
  return {
    paymentId: payment._id,
    orderId: data.orderId,
    clientSecret,
    ...(publishableKey.startsWith('pk_') ? { publishableKey } : {}),
  };
};

const confirmMerchandisePayment = async (userId, orderId) => {
  const order = await Order.findOne({ _id: orderId, user: userId });
  if (!order) throw httpError(404, 'Order not found.');
  if (order.status !== 'pending') {
    return order;
  }
  if (!order.stripePaymentIntentId) {
    throw httpError(409, 'Payment has not been initiated for this order.');
  }

  const stripe = getStripe();
  const intent = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId);
  if (intent?.status !== 'succeeded') {
    throw httpError(409, `Payment is not completed (status: ${intent?.status || 'unknown'}).`);
  }
  const expectedAmount = Math.round(order.totalAmount * 100);
  if (intent.amount_received !== expectedAmount || intent.currency !== order.currency) {
    throw httpError(409, 'Payment amount mismatch.');
  }

  const session = await mongoose.startSession();
  let updatedOrder = order;
  let justPaid = false;
  try {
    await session.withTransaction(async () => {
      let payment = await Payment.findOne({ stripePaymentIntentId: intent.id }).session(session);
      if (!payment) {
        [payment] = await Payment.create(
          [
            {
              userId,
              orderId: order._id,
              stripePaymentIntentId: intent.id,
              type: 'merchandise',
              amount: order.totalAmount,
              currency: order.currency,
              paymentMethod: 'automatic',
              status: 'pending',
            },
          ],
          { session }
        );
      }
      if (payment.refundStatus !== 'succeeded') {
        const res = await markPaymentAndOrderPaid(payment, session);
        updatedOrder = res.order;
        justPaid = res.transitionedToPaid;
      }
    });
  } finally {
    await session.endSession();
  }
  if (justPaid) {
    void notifyOrderConfirmedEmail(updatedOrder);
  }
  return updatedOrder;
};

const handleWebhook = async (payload, signature) => {
  const stripe = getStripe();
  if (!process.env.STRIPE_WEBHOOK_SECRET) throw httpError(503, 'Webhook is not configured.');
  const event = stripe.webhooks.constructEvent(
    payload,
    signature,
    process.env.STRIPE_WEBHOOK_SECRET
  );
  if (await WebhookEvent.exists({ provider: 'stripe', eventId: event.id })) {
    return { duplicate: true };
  }
  const session = await mongoose.startSession();
  let paidOrderToEmail = null;
  let refundedOrderToEmail = null;
  let refundCentsToEmail = null;
  try {
    await session.withTransaction(async () => {
      paidOrderToEmail = null;
      refundedOrderToEmail = null;
      refundCentsToEmail = null;
      if (await WebhookEvent.exists({ provider: 'stripe', eventId: event.id }).session(session)) {
        return;
      }
      const object = event.data.object;
      const intentId = event.type.startsWith('charge.') ? object.payment_intent : object.id;
      const payment = await Payment.findOne({ stripePaymentIntentId: intentId }).session(session);
      const supported = [
        'payment_intent.succeeded',
        'payment_intent.canceled',
        'charge.refunded',
      ].includes(event.type);
      // A webhook can arrive before the intent has been persisted. Retry rather than lose it.
      if (supported && !payment) throw httpError(503, 'Payment is awaiting reconciliation.');
      if (payment?.type === 'merchandise') {
        if (event.type === 'payment_intent.succeeded') {
          if (
            object.amount_received !== Math.round(payment.amount * 100) ||
            object.currency !== payment.currency
          ) {
            throw httpError(409, 'Payment amount mismatch.');
          }
          if (payment.refundStatus !== 'succeeded') {
            const res = await markPaymentAndOrderPaid(payment, session);
            if (res.transitionedToPaid) {
              paidOrderToEmail = res.order;
            }
          }
        } else if (event.type === 'payment_intent.canceled') {
          if (payment.status !== 'succeeded') {
            payment.status = 'canceled';
            await payment.save({ session });
            await releaseInventory(payment.orderId, 'cancelled', session);
            await Order.updateOne(
              { _id: payment.orderId },
              {
                $set: { cancelledAt: new Date(), cancellationReason: 'Payment intent canceled' },
                $push: {
                  trackingEvents: {
                    status: 'cancelled',
                    title: 'Payment Canceled',
                    description: 'Payment intent was canceled and reserved stock was released.',
                    source: 'system',
                    timestamp: new Date(),
                  },
                },
              },
              { session }
            );
          }
        } else if (event.type === 'charge.refunded' && object.amount_refunded === object.amount) {
          const order = await Order.findById(payment.orderId).session(session);
          if (order?.taxTransactionId && !order.taxReversalId) {
            const reversal = await stripe.tax.transactions.createReversal(
              {
                mode: 'full',
                original_transaction: order.taxTransactionId,
                reference: `refund:${order._id}`,
              },
              { idempotencyKey: `order-tax-refund:${order._id}` }
            );
            await Order.updateOne(
              { _id: order._id },
              { $set: { taxReversalId: reversal.id } },
              { session }
            );
          }
          payment.refundStatus = 'succeeded';
          await payment.save({ session });
          await releaseInventory(payment.orderId, 'refunded', session);
          const refundedOrder = await Order.findOneAndUpdate(
            { _id: payment.orderId, status: { $ne: 'refunded' } },
            {
              $set: { status: 'refunded', refundedAt: new Date() },
              $push: {
                trackingEvents: {
                  status: 'refunded',
                  title: 'Payment Refunded',
                  description: 'Full refund confirmed.',
                  source: 'system',
                  timestamp: new Date(),
                },
              },
            },
            { session, new: true }
          );
          if (refundedOrder) {
            refundedOrderToEmail = refundedOrder;
            refundCentsToEmail = object.amount_refunded;
          }
        }
      }
      await WebhookEvent.create([{ provider: 'stripe', eventId: event.id }], { session });
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
  } finally {
    await session.endSession();
  }
  if (paidOrderToEmail) {
    void notifyOrderConfirmedEmail(paidOrderToEmail);
  }
  if (refundedOrderToEmail) {
    void notifyOrderRefundedEmail(refundedOrderToEmail, { amountCents: refundCentsToEmail });
  }
  return { processed: true };
};

const getTransaction = async (userId, paymentId) => {
  const payment = await Payment.findOne({ _id: paymentId, userId });
  if (!payment) throw httpError(404, 'Payment not found.');
  return payment;
};

const initiateRefund = async (userId, paymentId) => {
  const payment = await getTransaction(userId, paymentId);
  const order = await Order.findOne({ _id: payment.orderId, user: userId });
  if (
    payment.type !== 'merchandise' ||
    payment.status !== 'succeeded' ||
    order?.status !== 'paid'
  ) {
    throw httpError(409, 'Contact support for this refund.');
  }
  const refund = await getStripe().refunds.create(
    { payment_intent: payment.stripePaymentIntentId },
    { idempotencyKey: `refund:${payment._id}` }
  );
  await Payment.updateOne(
    { _id: payment._id, refundStatus: { $ne: 'succeeded' } },
    { $set: { refundStatus: 'requested', stripeRefundId: refund.id } }
  );
  return { refundId: refund.id, status: refund.status };
};

export default {
  initiateSubscriptionPayment,
  initiateMerchandisePayment,
  confirmMerchandisePayment,
  createPayment,
  handleWebhook,
  getTransaction,
  initiateRefund,
};
