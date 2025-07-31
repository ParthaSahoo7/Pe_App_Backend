import { validationResult } from 'express-validator';
import paymentService from './paymentServices.js';
import { successResponse, errorResponse } from '../../utils/responseTemplate.js';
import { createRequestLogger } from '../../utils/requestLogger.js';

const initiateSubscriptionPayment = async (req, res) => {
    const log = createRequestLogger(req);
    log.info('Initiating subscription payment', { body: req.body });
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        log.error('Validation errors', { errors: errors.array() });
        return res.status(400).json(errorResponse({ message: 'Validation failed', errors: errors.array() }, 400));
    }

    try {
        const { userId } = req.user;
        const result = await paymentService.initiateSubscriptionPayment(userId, req.body, log);
        log.info('Subscription payment initiated successfully', { paymentId: result.paymentId, subscriptionId: result.subscriptionId });
        return res.status(200).json(successResponse(result, 'Subscription payment initiated successfully', 200));
    } catch (error) {
        log.error('Error initiating subscription payment', { error: error.message });
        return res.status(500).json(errorResponse({ message: error.message }, 500));
    }
};

const initiateMerchandisePayment = async (req, res) => {
    const log = createRequestLogger(req);
    log.info('Initiating merchandise payment', { body: req.body });
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        log.error('Validation errors', { errors: errors.array() });
        return res.status(400).json(errorResponse({ message: 'Validation failed', errors: errors.array() }, 400));
    }

    try {
        const { userId } = req.user;
        const result = await paymentService.initiateMerchandisePayment(userId, req.body, log);
        log.info('Merchandise payment initiated successfully', { paymentId: result.paymentId, orderId: result.orderId });
        return res.status(200).json(successResponse(result, 'Merchandise payment initiated successfully', 200));
    } catch (error) {
        log.error('Error initiating merchandise payment', { error: error.message });
        return res.status(500).json(errorResponse({ message: error.message }, 500));
    }
};

const handleWebhook = async (req, res) => {
    const log = createRequestLogger(req);
    log.info('Handling Stripe webhook', { event: req.body.type });
    const signature = req.headers['stripe-signature'];

    try {
        const result = await paymentService.handleWebhook(req.body, signature, log);
        log.info('Webhook handled successfully', { event: req.body.type });
        return res.status(200).json(successResponse(result, 'Webhook handled successfully', 200));
    } catch (error) {
        log.error('Error handling webhook', { error: error.message });
        return res.status(400).json(errorResponse({ message: error.message }, 400));
    }
};

const getTransaction = async (req, res) => {
    const log = createRequestLogger(req);
    log.info('Fetching transaction', { paymentId: req.params.paymentId });
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        log.error('Validation errors', { errors: errors.array() });
        return res.status(400).json(errorResponse({ message: 'Validation failed', errors: errors.array() }, 400));
    }

    try {
        const { userId } = req.user;
        const { paymentId } = req.params;
        const transaction = await paymentService.getTransaction(userId, paymentId, log);
        if (!transaction) {
            log.warn('Transaction not found', { userId, paymentId });
            return res.status(404).json(errorResponse({ message: 'Transaction not found' }, 404));
        }
        log.info('Transaction fetched successfully', { paymentId: transaction._id });
        return res.status(200).json(successResponse(transaction, 'Transaction fetched successfully', 200));
    } catch (error) {
        log.error('Error fetching transaction', { error: error.message });
        return res.status(500).json(errorResponse({ message: error.message }, 500));
    }
};

export default {
    initiateSubscriptionPayment,
    initiateMerchandisePayment,
    handleWebhook,
    getTransaction
};