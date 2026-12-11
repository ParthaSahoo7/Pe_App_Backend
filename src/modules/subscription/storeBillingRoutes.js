import express from 'express';
import authorizeUser from '../../middlewares/authorizeUser.js';
import { billingAccount, verifyPurchase, appleNotification, googleNotification } from './storeBilling.js';
const router = express.Router();
const action = fn => (req,res,next) => Promise.resolve(fn(req,res)).catch(next);
router.post('/store-notifications/apple', action(async (req,res) => { await appleNotification(req.body.signedPayload); res.sendStatus(200); }));
router.post('/store-notifications/google', action(async (req,res) => { await googleNotification(req); res.sendStatus(200); }));
router.get('/billing/account', authorizeUser, action(async (req,res) => res.json({ data: { accountId: await billingAccount(req.user.userId) } })));
router.post('/purchases/verify', authorizeUser, action(async (req,res) => res.json({ data: await verifyPurchase(req.user.userId, req.body) })));
export default router;

