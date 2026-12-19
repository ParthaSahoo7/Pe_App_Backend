import mongoose from 'mongoose';
import UserSubscription from '../../models/UserSubscription.js';
import Notification from '../../models/Notification.js';
import transporter from '../../utils/emailTransporter.js';
import { getSenderAddress } from '../../utils/emailServices.js';
import { queuePush } from '../push/pushService.js';
import { httpError } from '../../utils/security.js';

function mapChurnRow(sub, bucket, now) {
  const endMs = sub.endDate ? new Date(sub.endDate).getTime() : 0;
  const daysDelta = endMs ? Math.round((endMs - now.getTime()) / (24 * 60 * 60 * 1000)) : 0;
  return {
    _id: String(sub._id),
    bucket,
    userId: sub.userId?._id ? String(sub.userId._id) : String(sub.userId || ''),
    username: sub.userId?.username || 'Listener',
    email: sub.userId?.email || '',
    planName: sub.subscriptionId?.name || 'Membership',
    price: Number(sub.subscriptionId?.price || 0),
    provider: sub.provider || 'apple',
    billingCycle: sub.billingCycle || 'monthly',
    status: sub.status,
    autoRenew: Boolean(sub.autoRenew),
    startDate: sub.startDate,
    endDate: sub.endDate,
    daysDelta,
    cancelledAt: sub.cancelledAt || null,
  };
}

export async function getSubscriptionChurnRadar({ lookbackDays = 30 } = {}) {
  const now = new Date();
  const cleanDays = Math.max(1, Math.min(90, Number(lookbackDays) || 30));
  const cutoff = new Date(now.getTime() - cleanDays * 24 * 60 * 60 * 1000);

  const [graceRows, cancellingRows, expiredRows] = await Promise.all([
    UserSubscription.find({ status: 'grace' })
      .populate('userId', 'username email firstName isDeleted')
      .populate('subscriptionId', 'name price')
      .sort({ endDate: 1 })
      .limit(50)
      .lean(),
    UserSubscription.find({
      status: 'active',
      autoRenew: false,
      endDate: { $gte: now },
    })
      .populate('userId', 'username email firstName isDeleted')
      .populate('subscriptionId', 'name price')
      .sort({ endDate: 1 })
      .limit(50)
      .lean(),
    UserSubscription.find({
      status: { $in: ['expired', 'cancelled'] },
      endDate: { $gte: cutoff, $lte: now },
    })
      .populate('userId', 'username email firstName isDeleted')
      .populate('subscriptionId', 'name price')
      .sort({ endDate: -1 })
      .limit(50)
      .lean(),
  ]);

  const grace = graceRows.filter((r) => !r.userId?.isDeleted).map((r) => mapChurnRow(r, 'grace', now));
  const cancellingSoon = cancellingRows
    .filter((r) => !r.userId?.isDeleted)
    .map((r) => mapChurnRow(r, 'cancelling', now));
  const recentlyExpired = expiredRows
    .filter((r) => !r.userId?.isDeleted)
    .map((r) => mapChurnRow(r, 'expired', now));

  const atRiskMonthlyRevenue = Number(
    [...grace, ...cancellingSoon, ...recentlyExpired]
      .reduce((sum, r) => sum + Number(r.price || 0), 0)
      .toFixed(2)
  );

  return {
    lookbackDays: cleanDays,
    summary: {
      graceCount: grace.length,
      cancellingCount: cancellingSoon.length,
      recentlyExpiredCount: recentlyExpired.length,
      totalAtRisk: grace.length + cancellingSoon.length + recentlyExpired.length,
      atRiskRevenueDollars: atRiskMonthlyRevenue,
    },
    grace,
    cancellingSoon,
    recentlyExpired,
  };
}

export async function sendWinBackReminder({
  userSubscriptionId,
  customMessage = '',
  promoHint = '',
}) {
  if (!mongoose.isValidObjectId(userSubscriptionId)) {
    throw httpError(400, 'Invalid subscription ID.');
  }

  const sub = await UserSubscription.findById(userSubscriptionId)
    .populate('userId', 'username firstName email isDeleted')
    .populate('subscriptionId', 'name price')
    .lean();
  if (!sub || !sub.userId || sub.userId.isDeleted) {
    throw httpError(404, 'Subscriber record not found.');
  }

  const planName = sub.subscriptionId?.name || 'Music Collision Membership';
  const name = sub.userId.firstName || sub.userId.username || 'Listener';
  const isGrace = sub.status === 'grace';

  const title = isGrace
    ? `Action Needed: Update ${planName} Payment`
    : `We Miss You — Rejoin ${planName}`;

  const defaultBody = isGrace
    ? `Hi ${name}, your ${planName} subscription is in a billing grace period. Please update your payment method in the App Store or Google Play to keep your benefits without interruption.`
    : `Hi ${name}, your ${planName} benefits have ended or are set to expire soon. Renew anytime on the Membership tab to keep enjoying ad-free streaming, live radio, and offline downloads.${
        promoHint ? ` ${promoHint}` : ''
      }`;

  const finalBody = String(customMessage || '').trim() || defaultBody;

  await Notification.create({
    userId: sub.userId._id,
    title,
    message: finalBody.slice(0, 500),
    type: 'subscription',
    link: '/(tabs)/profile/subscriptionManagement',
    metadata: { planName, status: sub.status },
  }).catch(() => {});

  let pushQueued = 0;
  if (process.env.PUSH_ENABLED === 'true') {
    const pushRes = await queuePush({
      userIds: [sub.userId._id],
      eventKey: `winback:${sub._id}:${new Date().toISOString().slice(0, 10)}`,
      category: 'broadcast',
      subtitle: isGrace ? 'Billing Grace Alert' : 'Membership',
      title,
      body: finalBody.slice(0, 180),
      ctaLabel: 'Open Membership',
      data: { type: 'subscription' },
    }).catch(() => null);
    pushQueued = pushRes?.queuedCount || 0;
  }

  let emailSent = false;
  if (sub.userId.email && transporter?.sendMail) {
    await transporter
      .sendMail({
        from: getSenderAddress(),
        to: sub.userId.email,
        subject: title,
        text: `${finalBody}\n\nManage or renew directly in the Music Collision Radio app under Profile → Membership.`,
      })
      .then(() => {
        emailSent = true;
      })
      .catch(() => {});
  }

  return {
    subscriptionId: String(sub._id),
    email: sub.userId.email || '',
    emailSent,
    pushQueued,
  };
}
