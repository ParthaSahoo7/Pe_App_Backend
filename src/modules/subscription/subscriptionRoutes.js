import express from 'express';
import { check } from 'express-validator';
import subscriptionControllers from './subscriptionControllers.js';
import authorizeUser from '../../middlewares/authorizeUser.js';

const router = express.Router();
const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

router.get('/', subscriptionControllers.getAllSubscriptions);

router.get('/me', authorizeUser, action(subscriptionControllers.getMySubscription));
router.get('/me/transactions', authorizeUser, action(subscriptionControllers.getMyTransactions));
router.post('/me/cancel', authorizeUser, action(subscriptionControllers.cancelMySubscription));
router.post(
  '/me/change-plan',
  authorizeUser,
  [check('subscriptionId', 'Valid Subscription ID is required').isMongoId()],
  action(subscriptionControllers.changeMyPlan)
);

router.get(
  '/:subscriptionId',
  [check('subscriptionId', 'Valid Subscription ID is required').isMongoId()],
  authorizeUser,
  subscriptionControllers.getSubscriptionById
);

router.get(
  '/user/:userId',
  [check('userId', 'Valid User ID is required').isMongoId()],
  authorizeUser,
  subscriptionControllers.getAllSubscriptions
);

export default router;
