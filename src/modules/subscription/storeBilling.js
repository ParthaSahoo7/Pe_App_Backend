import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { GoogleAuth, OAuth2Client } from 'google-auth-library';
import { AppStoreServerAPIClient, SignedDataVerifier, Environment } from '@apple/app-store-server-library';
import User from '../../models/UserAuth.js';
import Plan from '../../models/Subscription.js';
import Purchase from '../../models/StorePurchase.js';
import UserSubscription from '../../models/UserSubscription.js';
import SubscriptionTransaction from '../../models/SubscriptionTransaction.js';
import Notification from '../../models/Notification.js';
import { getEntitlements } from './entitlementService.js';
import {
  classifyPlanTransition,
  resolveBillingCycleFromPlan,
  resolvePlanAmount,
} from '../../domain/subscriptionHelpers.js';
import { httpError } from '../../utils/security.js';
import { sendSubscriptionLifecycleEmail } from '../../utils/emailServices.js';

export function resolveApplePrivateKey(env = process.env) {
 const raw = String(env.APPLE_PRIVATE_KEY || env.APPLE_PRIVATE_KEY_PATH || '').trim();
 if (!raw) return '';
 if (raw.includes('-----BEGIN')) {
  return raw.replace(/\\n/g, '\n');
 }
 if (raw.startsWith('LS0tLS1CRUdJTi')) {
  return Buffer.from(raw, 'base64').toString('utf8');
 }
 return readFileSync(raw, 'utf8');
}

function apple() {
 const appleKey = resolveApplePrivateKey(process.env);
 const required = ['APPLE_KEY_ID', 'APPLE_ISSUER_ID', 'APPLE_BUNDLE_ID', 'APPLE_ROOT_CA_PATHS'];
 if (!appleKey || required.some(k => !process.env[k])) throw httpError(503, 'Apple subscriptions are not configured.');
 const env = process.env.APPLE_ENVIRONMENT === 'Sandbox' ? Environment.SANDBOX : Environment.PRODUCTION;
 if (env === Environment.PRODUCTION && !process.env.APPLE_APP_ID) throw httpError(503, 'Apple app ID is not configured.');
 const verifier = new SignedDataVerifier(process.env.APPLE_ROOT_CA_PATHS.split(',').map(p => readFileSync(p.trim())), true, env,
   process.env.APPLE_BUNDLE_ID, process.env.APPLE_APP_ID ? Number(process.env.APPLE_APP_ID) : undefined);
 const client = new AppStoreServerAPIClient(appleKey, process.env.APPLE_KEY_ID,
   process.env.APPLE_ISSUER_ID, process.env.APPLE_BUNDLE_ID, env);
 return { verifier, client };
}
export async function billingAccount(userId) {
 const user = await User.findById(userId);
 if (!user.billingAccountId) {
  await User.updateOne({ _id: userId, $or: [{ billingAccountId: { $exists: false } }, { billingAccountId: null }] }, { $set: { billingAccountId: randomUUID() } });
 }
 return (await User.findById(userId)).billingAccountId;
}
async function verifyApple(transactionId) {
 const { client, verifier } = apple();
 const info = await client.getTransactionInfo(transactionId);
 const requested = await verifier.verifyAndDecodeTransaction(info.signedTransactionInfo);
 const statuses = await client.getAllSubscriptionStatuses(transactionId);
 const candidates = [];
 for (const group of statuses.data || []) for (const last of group.lastTransactions || []) {
  const tx = await verifier.verifyAndDecodeTransaction(last.signedTransactionInfo);
  if (tx.originalTransactionId !== requested.originalTransactionId) continue;
  const renewal = last.signedRenewalInfo ? await verifier.verifyAndDecodeRenewalInfo(last.signedRenewalInfo) : {};
  candidates.push({ tx, renewal, status: last.status });
 }
 const record = candidates.sort((a,b) => (b.tx.expiresDate || 0) - (a.tx.expiresDate || 0))[0];
 if (!record) throw httpError(400, 'No subscription found.');
 const { tx, renewal, status } = record;
 const end = status === 4 ? renewal.gracePeriodExpiresDate : tx.expiresDate;
 return { provider: 'apple', originalId: tx.originalTransactionId, productId: tx.productId,
  accountId: tx.appAccountToken, endDate: new Date(end || 0), startDate: new Date(tx.purchaseDate),
  status: tx.revocationDate || status === 5 ? 'revoked' : status === 4 ? 'grace' : status === 1 ? 'active' : 'expired',
  autoRenew: renewal.autoRenewStatus === 1 };
}
const ANDROID_PUBLISHER_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';

function normalizeServiceAccountCredentials(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (!parsed.client_email || !parsed.private_key) return null;
  return {
    ...parsed,
    private_key: String(parsed.private_key).replace(/\\n/g, '\n'),
  };
}

export function resolveGoogleAuthOptions(env = process.env) {
  const raw = String(env.GOOGLE_SERVICE_ACCOUNT_JSON || env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  const base = { scopes: [ANDROID_PUBLISHER_SCOPE] };
  if (!raw) return base;

  if (raw.startsWith('{')) {
    const parsed = normalizeServiceAccountCredentials(JSON.parse(raw));
    if (parsed) return { ...base, credentials: parsed };
  }

  if (/^[A-Za-z0-9+/=]+$/.test(raw) && raw.length >= 64) {
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf8').replace(/^\uFEFF/, '').trim();
      if (decoded.startsWith('{')) {
        const parsed = normalizeServiceAccountCredentials(JSON.parse(decoded));
        if (parsed) return { ...base, credentials: parsed };
      }
    } catch {
      // Treat as a file path if base64/JSON decoding does not produce credentials.
    }
  }

  return { ...base, keyFilename: raw };
}

async function googleRequest(path, options = {}) {
 if (!process.env.GOOGLE_PLAY_PACKAGE_NAME) throw httpError(503, 'Google subscriptions are not configured.');
 const authOptions = resolveGoogleAuthOptions(process.env);
 if (!authOptions.credentials && !authOptions.keyFilename) {
   throw httpError(503, 'Google Play credentials are not configured.');
 }
 const googleAuth = new GoogleAuth(authOptions);
 const client = await googleAuth.getClient();
 return (await client.request({ url: `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(process.env.GOOGLE_PLAY_PACKAGE_NAME)}/${path}`, ...options })).data;
}
async function verifyGoogle(token) {
 const data = await googleRequest(`purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`);
 const line = [...(data.lineItems || [])].sort((a,b) => Date.parse(b.expiryTime) - Date.parse(a.expiryTime))[0];
 if (!line) throw httpError(400, 'No subscription found.');
 const state = data.subscriptionState;
 return { provider: 'google', originalId: token, purchaseToken: token, productId: line.productId,
  accountId: data.externalAccountIdentifiers?.obfuscatedExternalAccountId,
  endDate: new Date(line.expiryTime), startDate: new Date(data.startTime || Date.now()),
  status: state === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' ? 'grace' : ['SUBSCRIPTION_STATE_ACTIVE','SUBSCRIPTION_STATE_CANCELED'].includes(state) ? 'active' : 'expired',
  autoRenew: line.autoRenewingPlan?.autoRenewEnabled === true, acknowledge: data.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING',
 };
}
export async function verifyPurchase(userId, { provider, transactionId, purchaseToken }) {
 if (!['apple','google'].includes(provider)) throw httpError(400, 'Invalid store.');
 if (provider === 'apple' && !/^\d{1,100}$/.test(transactionId || '')) throw httpError(400, 'Invalid transaction.');
 if (provider === 'google' && (typeof purchaseToken !== 'string' || purchaseToken.length < 10 || purchaseToken.length > 4096)) throw httpError(400, 'Invalid purchase token.');
 const verified = provider === 'apple' ? await verifyApple(transactionId) : await verifyGoogle(purchaseToken);
 const accountId = await billingAccount(userId);
 const existing = await Purchase.findOne({ provider, originalId: verified.originalId });
 if ((existing && String(existing.userId) !== String(userId)) || (!existing && verified.accountId !== accountId)) throw httpError(403, 'This purchase belongs to another account.');
 const skuField = provider === 'apple' ? 'appleProductId' : 'googleProductId';
 const annualSkuField = provider === 'apple' ? 'appleAnnualProductId' : 'googleAnnualProductId';
 const plan = await Plan.findOne({ $or: [{ [skuField]: verified.productId }, { [annualSkuField]: verified.productId }], isActive: true });
 if (!plan) throw httpError(400, 'This product is not configured.');
 const billingCycle = resolveBillingCycleFromPlan(plan, verified.productId);
 const amount = resolvePlanAmount(plan, billingCycle);
 const previousSub = await UserSubscription.findOne({ userId, provider, providerTransactionId: verified.originalId })
  .populate('subscriptionId')
  .lean();
 const eventType = classifyPlanTransition({
  previousSub,
  nextPlan: plan,
  nextBillingCycle: billingCycle,
  nextStatus: verified.status,
  nextAutoRenew: verified.autoRenew,
  nextEndDate: verified.endDate,
 });

 let savedSub;
 const session = await mongoose.startSession();
 try { await session.withTransaction(async () => {
  const owner = await Purchase.findOne({ provider, originalId: verified.originalId }).session(session);
  if (owner && String(owner.userId) !== String(userId)) throw httpError(403, 'Purchase already claimed.');
  await Purchase.updateOne({ provider, originalId: verified.originalId }, { $set: { userId, productId: verified.productId, checkedAt: new Date(), ...(purchaseToken ? { purchaseToken } : {}) } }, { upsert: true, session });
  savedSub = await UserSubscription.findOneAndUpdate({ userId, provider, providerTransactionId: verified.originalId }, { $set: {
   subscriptionId: plan._id,
   ...(previousSub?.subscriptionId && String(previousSub.subscriptionId._id || previousSub.subscriptionId) !== String(plan._id)
     ? { previousSubscriptionId: previousSub.subscriptionId._id || previousSub.subscriptionId }
     : {}),
   productId: verified.productId,
   billingCycle,
   startDate: verified.startDate,
   endDate: verified.endDate,
   status: verified.status,
   paymentStatus: ['active','grace'].includes(verified.status) ? 'completed' : 'failed',
   autoRenew: verified.autoRenew,
   cancelledAt: !verified.autoRenew ? (previousSub?.cancelledAt || new Date()) : null,
  } }, { upsert: true, new: true, runValidators: true, session });
 }); } finally { await session.endSession(); }
 if (eventType && savedSub) {
  const periodStamp = verified.endDate ? new Date(verified.endDate).toISOString().slice(0, 10) : 'none';
  const dedupeKey = `${provider}:${verified.originalId}:${eventType}:${plan._id}:${periodStamp}`;
  const isChargeEvent = ['purchased', 'renewed', 'upgraded'].includes(eventType);
  await SubscriptionTransaction.updateOne(
   { dedupeKey },
   {
    $setOnInsert: {
     userId,
     userSubscriptionId: savedSub._id,
     subscriptionId: plan._id,
     previousSubscriptionId: previousSub?.subscriptionId?._id || previousSub?.subscriptionId || null,
     planName: plan.name,
     previousPlanName: previousSub?.subscriptionId?.name || '',
     billingCycle,
     eventType,
     provider,
     providerTransactionId: verified.originalId,
     productId: verified.productId,
     amount: isChargeEvent ? amount : 0,
     currency: plan.currency || 'USD',
     status: ['active', 'grace'].includes(verified.status) ? 'completed' : 'failed',
     periodStart: verified.startDate,
     periodEnd: verified.endDate,
    },
   },
   { upsert: true }
  ).catch(() => {});

  if (['purchased', 'upgraded', 'downgraded', 'cancelled', 'grace', 'revoked'].includes(eventType)) {
   const titles = {
    purchased: `${plan.name} Membership Active`,
    upgraded: `Upgraded to ${plan.name}`,
    downgraded: `Plan Changed to ${plan.name}`,
    cancelled: 'Subscription Auto-Renew Off',
    grace: 'Subscription Payment Issue',
    revoked: 'Subscription Revoked',
   };
   const messages = {
    purchased: `Welcome to ${plan.name} (${billingCycle}). Enjoy your membership benefits.`,
    upgraded: `Your membership has been upgraded to ${plan.name}.`,
    downgraded: `Your membership plan has been switched to ${plan.name}.`,
    cancelled: `Your ${plan.name} membership will remain active until ${new Date(verified.endDate).toLocaleDateString()}.`,
    grace: `We could not process your ${plan.name} renewal. Update your payment method to keep access.`,
    revoked: `Your ${plan.name} membership was revoked or refunded by the store.`,
   };
   await Notification.create({
    userId,
    title: titles[eventType] || 'Membership Update',
    message: messages[eventType] || `Your ${plan.name} membership was updated.`,
    type: 'subscription',
    link: '/(tabs)/profile/subscriptionManagement',
    metadata: { eventType, planName: plan.name, billingCycle },
   }).catch(() => {});

   const subscriber = await User.findById(userId).select('email username firstName').lean().catch(() => null);
   if (subscriber?.email) {
    void sendSubscriptionLifecycleEmail(subscriber.email, {
     userName: subscriber.firstName || subscriber.username || 'Listener',
     planName: plan.name,
     eventType,
     billingCycle,
     source: provider,
     expiresAt: verified.endDate,
     note: messages[eventType],
    });
   }
  }
 }
 if (provider === 'google' && verified.acknowledge && ['active','grace'].includes(verified.status)) {
  await googleRequest(`purchases/subscriptions/${encodeURIComponent(verified.productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`, { method: 'POST', data: {} });
 }
 return getEntitlements(userId);
}
export async function appleNotification(signedPayload) {
 const { verifier } = apple();
 const event = await verifier.verifyAndDecodeNotification(signedPayload);
 if (!event.data?.signedTransactionInfo) return;
 const tx = await verifier.verifyAndDecodeTransaction(event.data.signedTransactionInfo);
 const purchase = await Purchase.findOne({ provider: 'apple', originalId: tx.originalTransactionId });
 if (purchase) await verifyPurchase(purchase.userId, { provider: 'apple', transactionId: tx.transactionId });
}
export async function googleNotification(req) {
 if (!process.env.GOOGLE_PUBSUB_AUDIENCE || !process.env.GOOGLE_PUBSUB_SERVICE_ACCOUNT) throw httpError(503, 'Notifications are not configured.');
 const token = req.headers.authorization?.replace(/^Bearer /, '');
 const ticket = await new OAuth2Client().verifyIdToken({ idToken: token, audience: process.env.GOOGLE_PUBSUB_AUDIENCE });
 const claims = ticket.getPayload();
 if (!claims?.email_verified || claims.email !== process.env.GOOGLE_PUBSUB_SERVICE_ACCOUNT) throw httpError(403, 'Invalid notification identity.');
 const data = JSON.parse(Buffer.from(req.body.message.data, 'base64').toString());
 if (data.packageName !== process.env.GOOGLE_PLAY_PACKAGE_NAME) throw httpError(403, 'Invalid package.');
 const purchaseToken = data.subscriptionNotification?.purchaseToken;
 if (!purchaseToken) return;
 const purchase = await Purchase.findOne({ provider: 'google', originalId: purchaseToken });
 if (purchase) await verifyPurchase(purchase.userId, { provider: 'google', purchaseToken });
}
export async function reconcilePurchases() {
 let failed=0;
 for await (const purchase of Purchase.find().select('+purchaseToken').cursor()) {
  try {
  await verifyPurchase(purchase.userId, purchase.provider === 'apple' ? { provider: 'apple', transactionId: purchase.originalId } : { provider: 'google', purchaseToken: purchase.purchaseToken });
  } catch { failed++; console.error(`Purchase reconciliation failed for ${purchase._id}`); }
 }
 if(failed) throw new Error(`${failed} purchases require reconciliation retry.`);
}
