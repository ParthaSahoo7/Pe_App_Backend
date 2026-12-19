import mongoose from 'mongoose';
import Order from '../../models/Order.js';
import Media from '../../models/Media.js';
import Album from '../../models/Album.js';
import UserAuth from '../../models/UserAuth.js';
import WebhookEvent from '../../models/WebhookEvent.js';
import Artist from '../../models/Artist.js';
import UserFollowArtist from '../../models/UserFollowArtist.js';
import { getStripe } from '../../config/stripe.js';
import { releaseInventory } from '../store/storeServices.js';
import { reconcilePurchases } from '../subscription/storeBilling.js';
import { runDeletedAccountPurgeOnce } from '../auth/deletedAccountPurgeJob.js';
import { sendDailyExecutiveDigestOnce } from './opsAlertService.js';
import { queuePush, distributeInAppBroadcast } from '../push/pushService.js';
import { logger } from '../../config/logger.js';
import { httpError } from '../../utils/security.js';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const FIVE_MINUTES_MS = 5 * 60 * 1000;
const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

const jobState = {
  expire_orders: { label: 'Expire Stale Unpaid Orders', intervalLabel: 'Every 15 min', running: false, lastRunAt: null, lastStatus: 'idle', lastSummary: '' },
  reconcile_purchases: { label: 'Sync Apple & Google Subscriptions', intervalLabel: 'Every 12 hrs', running: false, lastRunAt: null, lastStatus: 'idle', lastSummary: '' },
  purge_deleted: { label: '30-Day Deleted Account PII Purge', intervalLabel: 'Daily', running: false, lastRunAt: null, lastStatus: 'idle', lastSummary: '' },
  release_drops: { label: 'Scheduled Content Drops & Notifications', intervalLabel: 'Every 5 min', running: false, lastRunAt: null, lastStatus: 'idle', lastSummary: '' },
  daily_digest: { label: 'Daily Executive Ops Digest', intervalLabel: 'Hourly check', running: false, lastRunAt: null, lastStatus: 'idle', lastSummary: '' },
};

let schedulersStarted = false;

async function runTrackedJob(jobKey, fn) {
  const entry = jobState[jobKey];
  if (!entry) throw httpError(400, `Unknown job: ${jobKey}`);
  if (entry.running) {
    return { skipped: true, reason: 'Job is already running.', job: entry };
  }

  entry.running = true;
  try {
    const result = await fn();
    entry.lastRunAt = new Date().toISOString();
    entry.lastStatus = 'ok';
    entry.lastSummary = result.summary || 'Completed';
    return { skipped: false, ...result, job: { ...entry } };
  } catch (err) {
    entry.lastRunAt = new Date().toISOString();
    entry.lastStatus = 'error';
    entry.lastSummary = err?.message || 'Job failed';
    throw err;
  } finally {
    entry.running = false;
  }
}

export async function expireStaleOrdersOnce() {
  return runTrackedJob('expire_orders', async () => {
    const now = new Date();
    const candidates = await Order.find({
      status: 'pending',
      inventoryReleased: false,
      reservationExpiresAt: { $lte: now },
    }).limit(200);

    let expired = 0;
    let skippedPaid = 0;
    let failed = 0;
    const stripeConfigured = Boolean(String(process.env.STRIPE_SECRET_KEY || '').trim());

    for (const order of candidates) {
      try {
        if (stripeConfigured && order.stripePaymentIntentId) {
          const stripe = getStripe();
          const intent = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId);
          if (intent.status === 'succeeded' || intent.status === 'processing') {
            skippedPaid += 1;
            continue;
          }
          if (intent.status !== 'canceled') {
            await stripe.paymentIntents.cancel(intent.id).catch(() => {});
          }
        }
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(() => releaseInventory(order._id, 'cancelled', session));
          expired += 1;
        } finally {
          await session.endSession();
        }
      } catch {
        failed += 1;
      }
    }

    return {
      processed: candidates.length,
      expired,
      skippedPaid,
      failed,
      summary: `Checked ${candidates.length} due order(s): ${expired} expired, ${skippedPaid} awaiting payment, ${failed} failed`,
    };
  });
}

export async function reconcileStorePurchasesOnce() {
  return runTrackedJob('reconcile_purchases', async () => {
    try {
      await reconcilePurchases();
      return { ok: true, summary: 'All tracked Apple & Google subscriptions verified cleanly.' };
    } catch (err) {
      return {
        ok: false,
        warning: err?.message || 'Some purchases need verification retry.',
        summary: err?.message || 'Partial reconciliation completed',
      };
    }
  });
}

export async function triggerDeletedPurgeTracked() {
  return runTrackedJob('purge_deleted', async () => {
    const res = await runDeletedAccountPurgeOnce();
    return {
      ...res,
      summary: `Purged PII for ${res.purgedCount || 0} expired deleted account(s).`,
    };
  });
}

async function announceReleasedMedia(media) {
  const artistIds = (
    await Artist.find({ media: media._id, isActive: true }).select('_id').lean()
  ).map((x) => x._id);
  const eventKey = `release:${media._id}`;
  const subtitle = 'New Drop';
  const title = media.title || 'New release';
  const body = `${media.title || 'A new title'} is now streaming on Music Collision Radio.`;
  const imageUrl = media.thumbnailUrl || '';
  const ctaLabel = 'Listen Now';
  const data = { type: 'media', id: String(media._id) };

  if (process.env.PUSH_ENABLED === 'true') {
    await queuePush({
      artistIds,
      eventKey,
      category: 'releases',
      subtitle,
      title,
      body,
      imageUrl,
      ctaLabel,
      data,
    }).catch(() => {});
  }

  const targetUserIds = artistIds.length
    ? await UserFollowArtist.distinct('userId', { artistId: { $in: artistIds }, isActive: true })
    : null;
  await distributeInAppBroadcast({
    title,
    subtitle,
    body,
    imageUrl,
    ctaLabel,
    category: 'releases',
    data,
    eventKey,
    targetUserIds,
  }).catch(() => {});
}

export async function publishDueScheduledDropsOnce() {
  return runTrackedJob('release_drops', async () => {
    const now = new Date();
    const dueMedia = await Media.find({
      isDeleted: { $ne: true },
      isActive: { $ne: false },
      reviewStatus: 'approved',
      transcodingStatus: 'completed',
      scheduledPublishAt: { $ne: null, $lte: now },
      $or: [{ isPublished: false }, { dropAnnouncedAt: null }],
    }).limit(50);

    let publishedMedia = 0;
    for (const item of dueMedia) {
      const wasUnpublished = !item.isPublished;
      item.isPublished = true;
      if (item.visibility === 'private') item.visibility = 'public';
      if (!item.releaseDate) item.releaseDate = now;
      if (!item.dropAnnouncedAt) {
        await announceReleasedMedia(item);
        item.dropAnnouncedAt = now;
      }
      await item.save();
      if (wasUnpublished) publishedMedia += 1;
    }

    const dueAlbums = await Album.find({
      isDeleted: { $ne: true },
      isActive: { $ne: false },
      reviewStatus: 'approved',
      scheduledPublishAt: { $ne: null, $lte: now },
      isPublished: false,
    }).limit(50);

    let publishedAlbums = 0;
    for (const album of dueAlbums) {
      album.isPublished = true;
      if (album.visibility === 'private') album.visibility = 'public';
      if (!album.dropAnnouncedAt) album.dropAnnouncedAt = now;
      await album.save();
      publishedAlbums += 1;
    }

    return {
      publishedMedia,
      publishedAlbums,
      summary: `Released ${publishedMedia} scheduled title(s) and ${publishedAlbums} album(s).`,
    };
  });
}

export async function runOpsJob(jobName) {
  switch (jobName) {
    case 'expire_orders':
      return expireStaleOrdersOnce();
    case 'reconcile_purchases':
      return reconcileStorePurchasesOnce();
    case 'purge_deleted':
      return triggerDeletedPurgeTracked();
    case 'release_drops':
      return publishDueScheduledDropsOnce();
    case 'daily_digest':
      return runTrackedJob('daily_digest', () => sendDailyExecutiveDigestOnce({ force: true }));
    default:
      throw httpError(400, 'Invalid ops job specified.');
  }
}

export function formatRetentionDaysRemaining(scheduledPurgeAt, now = new Date()) {
  if (!scheduledPurgeAt) return 0;
  const diffMs = new Date(scheduledPurgeAt).getTime() - now.getTime();
  return Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
}

export async function getOpsOverview() {
  const now = new Date();
  const [
    staleOrdersDue,
    pendingPurgeUsers,
    pendingPurgeTotal,
    scheduledMediaList,
    scheduledAlbumList,
    recentWebhooks,
  ] = await Promise.all([
    Order.countDocuments({
      status: 'pending',
      inventoryReleased: false,
      reservationExpiresAt: { $lte: now },
    }),
    UserAuth.find({ isDeleted: true, piiPurgedAt: null })
      .select('username email deletedOriginalEmail deletedAt scheduledPurgeAt role')
      .sort({ scheduledPurgeAt: 1 })
      .limit(50)
      .lean(),
    UserAuth.countDocuments({ isDeleted: true, piiPurgedAt: null }),
    Media.find({
      isDeleted: { $ne: true },
      scheduledPublishAt: { $ne: null },
      $or: [{ isPublished: false }, { scheduledPublishAt: { $gt: now } }],
    })
      .select('title type artistName reviewStatus transcodingStatus isPublished scheduledPublishAt')
      .sort({ scheduledPublishAt: 1 })
      .limit(20)
      .lean(),
    Album.find({
      isDeleted: { $ne: true },
      scheduledPublishAt: { $ne: null },
      $or: [{ isPublished: false }, { scheduledPublishAt: { $gt: now } }],
    })
      .select('title albumType artistName reviewStatus isPublished scheduledPublishAt')
      .sort({ scheduledPublishAt: 1 })
      .limit(20)
      .lean(),
    WebhookEvent.find().sort({ processedAt: -1 }).limit(25).lean(),
  ]);

  return {
    jobs: Object.entries(jobState).map(([key, info]) => ({ key, ...info })),
    counts: {
      staleOrdersDue,
      pendingPurgeTotal,
      scheduledDropsCount: scheduledMediaList.length + scheduledAlbumList.length,
      recentWebhooksCount: recentWebhooks.length,
    },
    deletedAccountsQueue: pendingPurgeUsers.map((u) => ({
      _id: String(u._id),
      username: u.username,
      originalEmail: u.deletedOriginalEmail || u.email,
      role: u.role,
      deletedAt: u.deletedAt,
      scheduledPurgeAt: u.scheduledPurgeAt,
      daysRemaining: formatRetentionDaysRemaining(u.scheduledPurgeAt, now),
    })),
    scheduledDrops: [
      ...scheduledMediaList.map((m) => ({
        _id: String(m._id),
        entityType: 'media',
        title: m.title,
        subtitle: `${String(m.type || 'music').toUpperCase()} · ${m.artistName || 'Artist'}`,
        reviewStatus: m.reviewStatus,
        transcodingStatus: m.transcodingStatus,
        isPublished: m.isPublished,
        scheduledPublishAt: m.scheduledPublishAt,
      })),
      ...scheduledAlbumList.map((a) => ({
        _id: String(a._id),
        entityType: 'album',
        title: a.title,
        subtitle: `${String(a.albumType || 'album').toUpperCase()} · ${a.artistName || 'Artist'}`,
        reviewStatus: a.reviewStatus,
        transcodingStatus: 'completed',
        isPublished: a.isPublished,
        scheduledPublishAt: a.scheduledPublishAt,
      })),
    ].sort((a, b) => new Date(a.scheduledPublishAt) - new Date(b.scheduledPublishAt)),
    recentWebhooks,
  };
}

export function startOpsScheduler() {
  if (schedulersStarted) return;
  schedulersStarted = true;

  setTimeout(() => {
    void publishDueScheduledDropsOnce().catch((err) =>
      logger.warn(`Scheduled drop release skipped: ${err?.message || err}`)
    );
  }, 20_000).unref();
  setInterval(() => {
    void publishDueScheduledDropsOnce().catch(() => {});
  }, FIVE_MINUTES_MS).unref();

  setTimeout(() => {
    void expireStaleOrdersOnce().catch((err) =>
      logger.warn(`Order expiry sweep skipped: ${err?.message || err}`)
    );
  }, 45_000).unref();
  setInterval(() => {
    void expireStaleOrdersOnce().catch(() => {});
  }, FIFTEEN_MINUTES_MS).unref();

  setTimeout(() => {
    void reconcileStorePurchasesOnce().catch(() => {});
  }, 90_000).unref();
  setInterval(() => {
    void reconcileStorePurchasesOnce().catch(() => {});
  }, TWELVE_HOURS_MS).unref();

  setInterval(() => {
    void sendDailyExecutiveDigestOnce({ force: false }).catch(() => {});
  }, 60 * 60 * 1000).unref();
}
