import express from 'express';
import { check } from 'express-validator';
import paymentController from './paymentControllers.js';
import authorizeUser from '../../middlewares/authorizeUser.js';

const router = express.Router();

router.post(
    '/subscription',
    [
        check('plan', 'Plan must be free, premium, or premium+')
            .isIn(['free', 'premium', 'premium+']),
        check('stripePriceId', 'Stripe Price ID is required').notEmpty(),
        check('email', 'Valid email is required').isEmail(),
        check('name', 'Name is required').notEmpty()
    ],
    authorizeUser,
    paymentController.initiateSubscriptionPayment
);

router.post(
    '/merchandise',
    [
        check('items', 'Items array is required').isArray({ min: 1 }),
        check('items.*.productId', 'Product ID is required').notEmpty(),
        check('items.*.name', 'Product name is required').notEmpty(),
        check('items.*.quantity', 'Quantity must be a positive integer').isInt({ min: 1 }),
        check('items.*.price', 'Price must be a positive number').isFloat({ min: 0 }),
        check('totalAmount', 'Total amount must be a positive number').isFloat({ min: 0 }),
        check('currency', 'Currency must be valid').optional().isIn(['usd', 'eur', 'gbp', 'inr'])
    ],
    authorizeUser,
    paymentController.initiateMerchandisePayment
);

router.post(
    '/webhook',
    express.raw({ type: 'application/json' }),
    paymentController.handleWebhook
);

router.get(
    '/transaction/:paymentId',
    [check('paymentId', 'Valid payment ID is required').isMongoId()],
    authorizeUser,
    paymentController.getTransaction
);

export default router;