import Subscription from '../../models/Subscription.js';
import UserSubscription from '../../models/UserSubscription.js';
import SubscriptionTransaction from '../../models/SubscriptionTransaction.js';
import { DEFAULT_MEMBERSHIP_PLANS } from '../../domain/membershipCatalog.js';
import { getEntitlements } from './entitlementService.js';
import { formatUserSubscriptionSummary } from '../../domain/subscriptionHelpers.js';
import { httpError } from '../../utils/security.js';

export async function ensureDefaultSubscriptions() {
  const results = [];
  for (const plan of DEFAULT_MEMBERSHIP_PLANS) {
    const doc = await Subscription.findOneAndUpdate(
      { name: plan.name },
      {
        $setOnInsert: {
          planLevel: plan.planLevel,
          price: plan.price,
          annualPrice: plan.annualPrice,
          currency: plan.currency,
          durationMonths: plan.durationMonths,
          isActive: plan.isActive,
          tagline: plan.tagline,
          description: plan.description,
          features: plan.features,
          capabilities: plan.capabilities,
        },
      },
      { upsert: true, new: true }
    );
    results.push(doc);
  }
  return results;
}

const getAllSubscriptions = async (log) => {
  log.info('Fetching all subscriptions from the database');
  try {
    let subscriptions = await Subscription.find({ isActive: true }).sort({ planLevel: 1, price: 1 }).lean();
    if (subscriptions.length === 0) {
      await ensureDefaultSubscriptions();
      subscriptions = await Subscription.find({ isActive: true }).sort({ planLevel: 1, price: 1 }).lean();
    }
    log.info(`Fetched ${subscriptions.length} subscriptions successfully`);
    return subscriptions;
  } catch (error) {
    log.error(`Error fetching subscriptions: ${error.message}`);
    throw { status: 500, message: 'Failed to fetch subscriptions. Please try again.' };
  }
};

const getSubscriptionById = async (subscriptionId, log) => {
  log.info(`Fetching subscription with ID: ${subscriptionId}`);
  try {
    const subscription = await Subscription.findById(subscriptionId).lean();
    if (!subscription) {
      log.warn(`Subscription not found for ID: ${subscriptionId}`);
      throw { status: 404, message: 'Subscription not found.' };
    }
    log.info(`Subscription fetched successfully for ID: ${subscriptionId}`);
    return subscription;
  } catch (error) {
    log.error(`Error fetching subscription by ID: ${error.message}`);
    throw { status: error.status || 500, message: error.message || 'Failed to fetch subscription. Please try again.' };
  }
};

async function findPrimaryUserSubscription(userId) {
  const all = await UserSubscription.find({ userId })
    .populate('subscriptionId')
    .sort({ updatedAt: -1, createdAt: -1 })
    .limit(20)
    .lean();

  if (!all.length) return null;

  const now = Date.now();
  const activeRecords = all.filter(
    (r) =>
      ['active', 'grace'].includes(r.status) &&
      (!r.endDate || new Date(r.endDate).getTime() > now)
  );

  if (activeRecords.length > 0) {
    return activeRecords.sort(
      (a, b) => Number(b.subscriptionId?.planLevel ?? 0) - Number(a.subscriptionId?.planLevel ?? 0)
    )[0];
  }

  return all[0];
}

export async function getMySubscriptionSummary(userId) {
  const [entitlement, primarySub] = await Promise.all([
    getEntitlements(userId),
    findPrimaryUserSubscription(userId),
  ]);
  return formatUserSubscriptionSummary(primarySub, entitlement);
}

export async function getMySubscriptionTransactions(userId, { page = 1, limit = 20 } = {}) {
  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));

  const [transactions, total] = await Promise.all([
    SubscriptionTransaction.find({ userId })
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    SubscriptionTransaction.countDocuments({ userId }),
  ]);

  return {
    transactions,
    total,
    page: safePage,
    hasMore: total > safePage * safeLimit,
  };
}

export async function cancelMySubscription(userId, { reason = '' } = {}) {
  const sub = await UserSubscription.findOne({
    userId,
    status: { $in: ['active', 'grace'] },
  })
    .populate('subscriptionId')
    .sort({ updatedAt: -1 });

  if (!sub) {
    throw httpError(404, 'No active paid subscription found.');
  }

  if (sub.provider === 'apple' || sub.provider === 'google') {
    const pkg = encodeURIComponent(process.env.GOOGLE_PLAY_PACKAGE_NAME || 'com.peententainment.musicapp');
    const skuParam = sub.productId ? `&sku=${encodeURIComponent(sub.productId)}` : '';
    const manageUrl =
      sub.provider === 'apple'
        ? 'https://apps.apple.com/account/subscriptions'
        : `https://play.google.com/store/account/subscriptions?package=${pkg}${skuParam}`;
    return {
      storeManaged: true,
      provider: sub.provider,
      manageUrl,
      summary: await getMySubscriptionSummary(userId),
      message:
        sub.provider === 'apple'
          ? 'Manage or cancel your subscription in Apple App Store settings. Your access continues until the end of your current billing period.'
          : 'Manage or cancel your subscription in Google Play settings. Your access continues until the end of your current billing period.',
    };
  }

  sub.autoRenew = false;
  sub.cancelledAt = sub.cancelledAt || new Date();
  if (typeof reason === 'string' && reason.trim()) {
    sub.cancelReason = reason.trim().slice(0, 300);
  }
  const hasFutureEnd = sub.endDate && new Date(sub.endDate).getTime() > Date.now();
  if (!hasFutureEnd) {
    sub.status = 'cancelled';
  }
  await sub.save();

  await SubscriptionTransaction.create({
    userId,
    userSubscriptionId: sub._id,
    subscriptionId: sub.subscriptionId?._id || sub.subscriptionId,
    planName: sub.subscriptionId?.name || 'Membership',
    billingCycle: sub.billingCycle || 'monthly',
    eventType: 'cancelled',
    provider: sub.provider || 'admin',
    providerTransactionId: sub.providerTransactionId || '',
    productId: sub.productId || '',
    amount: 0,
    currency: sub.subscriptionId?.currency || 'USD',
    status: 'cancelled',
    periodStart: sub.startDate,
    periodEnd: sub.endDate,
    note: sub.cancelReason || 'Cancelled by subscriber',
  }).catch(() => {});

  return {
    storeManaged: false,
    provider: sub.provider,
    summary: await getMySubscriptionSummary(userId),
    message: hasFutureEnd
      ? `Auto-renewal cancelled. Your membership remains active until ${new Date(sub.endDate).toLocaleDateString()}.`
      : 'Your membership has been cancelled.',
  };
}

export async function preparePlanChange(userId, { subscriptionId, billingCycle = 'monthly' } = {}) {
  const targetPlan = await Subscription.findOne({ _id: subscriptionId, isActive: true }).lean();
  if (!targetPlan) {
    throw httpError(404, 'Selected membership plan was not found or is inactive.');
  }

  const cycle = billingCycle === 'annual' ? 'annual' : 'monthly';
  const current = await getMySubscriptionSummary(userId);
  const currentLevel = Number(current.tierLevel ?? 0);
  const targetLevel = Number(targetPlan.planLevel ?? 0);

  let action = 'new';
  if (current.hasPaidSubscription) {
    if (String(current.subscriptionId) === String(targetPlan._id) && current.billingCycle === cycle) {
      action = 'current';
    } else if (targetLevel > currentLevel) {
      action = 'upgrade';
    } else if (targetLevel < currentLevel) {
      action = targetLevel === 0 ? 'cancel' : 'downgrade';
    } else {
      action = 'cycle_change';
    }
  }

  return {
    action,
    billingCycle: cycle,
    targetPlan,
    targetSku: {
      apple: cycle === 'annual' ? targetPlan.appleAnnualProductId || targetPlan.appleProductId || '' : targetPlan.appleProductId || '',
      google: cycle === 'annual' ? targetPlan.googleAnnualProductId || targetPlan.googleProductId || '' : targetPlan.googleProductId || '',
    },
    currentSubscription: current,
  };
}

export default {
  getAllSubscriptions,
  getSubscriptionById,
  getMySubscriptionSummary,
  getMySubscriptionTransactions,
  cancelMySubscription,
  preparePlanChange,
};
