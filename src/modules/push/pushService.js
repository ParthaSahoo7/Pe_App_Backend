import Follow from '../../models/UserFollowArtist.js';
import Device from '../../models/PushDevice.js';
import Delivery from '../../models/PushDelivery.js';
import Preferences from '../../models/ExperiencePreferences.js';
import ScheduledBroadcast from '../../models/ScheduledBroadcast.js';
import Notification from '../../models/Notification.js';
import User from '../../models/UserAuth.js';
import UserSubscription from '../../models/UserSubscription.js';
import PlaybackProgress from '../../models/PlaybackProgress.js';
import {
  VALID_SEGMENTS,
  VALID_PLATFORMS,
  sanitizeHttpUrl,
  resolveChannelAndCategory,
  buildExpoPushMessage,
  extractExpoFailure,
  isPermanentPushErrorCode,
} from './pushHelpers.js';
import { emitToUsers } from '../../realtime/socketServer.js';

const preference = (category) => {
  if (category === 'orders') return 'orderNotifications';
  if (category === 'broadcast') return null;
  return 'releaseNotifications';
};

/**
 * Resolve matching user IDs and active push devices for an audience segment and platform filter.
 * Returns { targetUserIds: ObjectId[] | null, devicesQuery: Object } where null targetUserIds means unrestricted active users.
 */
export async function resolveAudience({
  segment = 'all',
  artistIds,
  platform = 'all',
  testEmail = '',
  fallbackUserId = null,
} = {}) {
  const safeSegment = VALID_SEGMENTS.includes(segment) ? segment : 'all';
  const safePlatform = VALID_PLATFORMS.includes(platform) ? platform : 'all';
  const deviceQuery = { expiresAt: { $gt: new Date() } };
  if (safePlatform !== 'all') {
    deviceQuery.platform = safePlatform;
  }

  let targetUserIds = null;

  if (safeSegment === 'test_user') {
    const email = typeof testEmail === 'string' ? testEmail.trim().toLowerCase() : '';
    if (email) {
      const user = await User.findOne({ email, isDeleted: { $ne: true } }).select('_id').lean();
      targetUserIds = user ? [user._id] : [];
    } else if (fallbackUserId) {
      targetUserIds = [fallbackUserId];
    } else {
      targetUserIds = [];
    }
  } else if (safeSegment === 'artist_followers' && Array.isArray(artistIds) && artistIds.length > 0) {
    targetUserIds = await Follow.distinct('userId', {
      artistId: { $in: artistIds },
      isActive: true,
    });
  } else if (safeSegment === 'subscribers') {
    targetUserIds = await UserSubscription.distinct('userId', {
      status: { $in: ['active', 'grace'] },
    });
  } else if (safeSegment === 'free_users') {
    const activeSubIds = await UserSubscription.distinct('userId', {
      status: { $in: ['active', 'grace'] },
    });
    const freeUsers = await User.find({
      isDeleted: { $ne: true },
      isDeactivated: { $ne: true },
      ...(activeSubIds.length ? { _id: { $nin: activeSubIds } } : {}),
    })
      .select('_id')
      .limit(5000)
      .lean();
    targetUserIds = freeUsers.map((u) => u._id);
  } else if (safeSegment === 'recently_active') {
    const cutoff = new Date(Date.now() - 14 * 86400000);
    targetUserIds = await PlaybackProgress.distinct('userId', { updatedAt: { $gte: cutoff } });
  } else if (safeSegment === 'dormant') {
    const cutoff = new Date(Date.now() - 14 * 86400000);
    const activeIds = await PlaybackProgress.distinct('userId', { updatedAt: { $gte: cutoff } });
    const dormantUsers = await User.find({
      isDeleted: { $ne: true },
      isDeactivated: { $ne: true },
      createdAt: { $lte: cutoff },
      ...(activeIds.length ? { _id: { $nin: activeIds } } : {}),
    })
      .select('_id')
      .limit(5000)
      .lean();
    targetUserIds = dormantUsers.map((u) => u._id);
  }

  if (Array.isArray(targetUserIds)) {
    deviceQuery.userId = { $in: targetUserIds };
  }

  return { targetUserIds, deviceQuery, segment: safeSegment, platform: safePlatform };
}

export async function estimateReach(options = {}) {
  const { targetUserIds, deviceQuery } = await resolveAudience(options);
  const [deviceCount, distinctDeviceUsers] = await Promise.all([
    Device.countDocuments(deviceQuery),
    Device.distinct('userId', deviceQuery),
  ]);
  const userCount = Array.isArray(targetUserIds)
    ? targetUserIds.length
    : await User.countDocuments({ isDeleted: { $ne: true }, isDeactivated: { $ne: true } });

  return {
    deviceCount,
    registeredUsers: distinctDeviceUsers.length,
    userCount,
  };
}

export async function distributeInAppBroadcast({
  title,
  subtitle = '',
  body,
  imageUrl = '',
  ctaLabel = '',
  category = 'broadcast',
  data = {},
  eventKey = '',
  targetUserIds = null,
}) {
  try {
    let recipientIds = targetUserIds;
    if (!Array.isArray(recipientIds)) {
      const activeUsers = await User.find({ isDeleted: { $ne: true }, isDeactivated: { $ne: true } })
        .select('_id')
        .limit(3000)
        .lean();
      recipientIds = activeUsers.map((u) => u._id);
    }

    if (recipientIds.length === 0) return 0;

    const cleanImage = sanitizeHttpUrl(imageUrl || data?.imageUrl || '');
    const link = data?.path || (data?.type === 'media' && data?.id ? `/media/${data.id}` : '') || '';
    const notifType = category === 'orders' ? 'order' : category === 'releases' ? 'release' : 'promotion';

    const notifs = recipientIds.map((uid) => ({
      userId: uid,
      title: title.trim(),
      message: body.trim(),
      type: notifType,
      link,
      imageUrl: cleanImage,
      metadata: {
        ...(subtitle?.trim() ? { subtitle: subtitle.trim() } : {}),
        ...(ctaLabel?.trim() ? { ctaLabel: ctaLabel.trim() } : {}),
        ...(eventKey ? { eventKey } : {}),
        category,
      },
    }));

    await Notification.insertMany(notifs, { ordered: false }).catch(() => {});
    emitToUsers(recipientIds, 'notification:new', {
      title: title.trim(),
      message: body.trim(),
      type: notifType,
      category,
      eventKey,
      createdAt: new Date().toISOString(),
    });
    return notifs.length;
  } catch {
    return 0;
  }
}

export async function queuePush({
  eventKey,
  category,
  title,
  subtitle = '',
  body,
  imageUrl = '',
  ctaLabel = '',
  data,
  userId,
  userIds,
  artistIds,
  platform = 'all',
  channelId = '',
  categoryId = '',
}) {
  if (process.env.PUSH_ENABLED !== 'true') return { queued: 0 };

  const deviceFilter = { expiresAt: { $gt: new Date() } };
  if (userId) deviceFilter.userId = userId;
  else if (Array.isArray(userIds)) deviceFilter.userId = { $in: userIds };
  if (platform && platform !== 'all') deviceFilter.platform = platform;

  const cleanImage = sanitizeHttpUrl(imageUrl || data?.imageUrl || '');
  const resolved = resolveChannelAndCategory(category, data, channelId);
  let queued = 0;

  for await (const device of Device.find(deviceFilter).cursor()) {
    if (
      !Array.isArray(userIds) &&
      artistIds?.length &&
      !(await Follow.exists({ userId: device.userId, artistId: { $in: artistIds }, isActive: true }))
    ) {
      continue;
    }
    const prefKey = preference(category);
    if (prefKey && !(await Preferences.exists({ userId: device.userId, [prefKey]: true }))) continue;

    const result = await Delivery.updateOne(
      { eventKey, token: device.token },
      {
        $setOnInsert: {
          userId: device.userId,
          category,
          title,
          subtitle: subtitle?.trim() || '',
          body,
          imageUrl: cleanImage,
          ctaLabel: ctaLabel?.trim() || '',
          channelId: resolved.channelId,
          categoryId: categoryId || resolved.categoryId,
          data,
          ...(artistIds ? { audienceArtistIds: artistIds } : {}),
          status: 'queued',
          attempts: 0,
          nextAttempt: new Date(),
          expiresAt: new Date(Date.now() + 86400000 * 7),
        },
      },
      { upsert: true }
    );
    queued += result.upsertedCount;
  }
  if (queued > 0) {
    void import('./pushScheduler.js')
      .then(({ triggerPushScheduler }) => triggerPushScheduler())
      .catch(() => {});
  }
  return { queued };
}

export async function processDueScheduledBroadcasts() {
  if (process.env.PUSH_ENABLED !== 'true') return 0;
  let dispatched = 0;
  for (let i = 0; i < 20; i++) {
    const campaign = await ScheduledBroadcast.findOneAndUpdate(
      { status: 'scheduled', scheduledAt: { $lte: new Date() } },
      { $set: { status: 'dispatched', dispatchedAt: new Date() } },
      { sort: { scheduledAt: 1 }, new: true }
    );
    if (!campaign) break;

    const { targetUserIds, platform } = await resolveAudience({
      segment: campaign.segment || (campaign.artistIds?.length ? 'artist_followers' : 'all'),
      artistIds: campaign.artistIds,
      platform: campaign.platform || 'all',
      testEmail: campaign.testEmail || '',
      fallbackUserId: campaign.createdBy,
    });

    const result = await queuePush({
      eventKey: campaign.eventKey,
      category: campaign.category,
      title: campaign.title,
      subtitle: campaign.subtitle || '',
      body: campaign.body,
      imageUrl: campaign.imageUrl || '',
      ctaLabel: campaign.ctaLabel || '',
      data: campaign.data || { type: 'broadcast' },
      userIds: targetUserIds || undefined,
      artistIds: campaign.artistIds,
      platform,
      channelId: campaign.channelId,
      categoryId: campaign.categoryId,
    });

    await ScheduledBroadcast.updateOne(
      { _id: campaign._id },
      { $set: { queuedCount: result.queued, targetedCount: result.queued } }
    );

    await distributeInAppBroadcast({
      title: campaign.title,
      subtitle: campaign.subtitle || '',
      body: campaign.body,
      imageUrl: campaign.imageUrl || '',
      ctaLabel: campaign.ctaLabel || '',
      category: campaign.category,
      data: campaign.data,
      eventKey: campaign.eventKey,
      targetUserIds,
    });
    dispatched++;
  }
  return dispatched;
}

async function expo(path, body) {
  const response = await fetch(`https://exp.host/--/api/v2/push/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Push provider unavailable (${response.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`);
  }
  const result = await response.json();
  if (!result.data) throw new Error('Invalid push response');
  return result.data;
}

export async function deliverPushes() {
  if (process.env.PUSH_ENABLED !== 'true') return;
  await processDueScheduledBroadcasts().catch(() => {});
  await Delivery.updateMany({ status: 'processing', leaseUntil: { $lt: new Date() }, ticketId: { $exists: true } }, { $set: { status: 'receipt' } });
  await Delivery.updateMany({ status: 'processing', leaseUntil: { $lt: new Date() }, ticketId: { $exists: false } }, { $set: { status: 'queued' } });

  for (let count = 0; count < 100; count++) {
    const job = await Delivery.findOneAndUpdate(
      { status: { $in: ['queued', 'receipt'] }, nextAttempt: { $lte: new Date() }, attempts: { $lt: 5 }, expiresAt: { $gt: new Date() } },
      { $set: { status: 'processing', leaseUntil: new Date(Date.now() + 60000) }, $inc: { attempts: 1 } },
      { sort: { nextAttempt: 1 } }
    );
    if (!job) break;
    try {
      const valid = await Device.exists({ token: job.token, userId: job.userId, expiresAt: { $gt: new Date() } });
      const prefKey = preference(job.category);
      const optedIn = !prefKey || (await Preferences.exists({ userId: job.userId, [prefKey]: true }));
      const following = !job.audienceArtistIds?.length || !!(await Follow.exists({ userId: job.userId, artistId: { $in: job.audienceArtistIds }, isActive: true }));
      if (!valid || !optedIn || !following) {
        await Delivery.updateOne({ _id: job.id }, { $set: { status: 'failed' } });
        continue;
      }

      let receipt;
      if (job.status === 'receipt') {
        receipt = (await expo('getReceipts', { ids: [job.ticketId] }))[job.ticketId];
      } else {
        const message = buildExpoPushMessage(job);
        const sent = await expo('send', [message]);
        receipt = sent[0];
      }

      if (receipt?.status === 'ok') {
        await Delivery.updateOne(
          { _id: job.id },
          {
            $set: {
              status: job.status === 'receipt' ? 'delivered' : 'receipt',
              ticketId: receipt.id || job.ticketId,
              nextAttempt: new Date(Date.now() + 180000),
              ...(job.status === 'receipt' ? {} : { attempts: 0 }),
            },
            $unset: { lastErrorCode: '', lastError: '' },
          }
        );
      } else if (receipt?.details?.error === 'DeviceNotRegistered') {
        const failure = extractExpoFailure(receipt);
        console.warn('[pushService] Push device not registered:', {
          eventKey: job.eventKey,
          deliveryId: String(job._id),
          message: failure.message,
        });
        await Device.deleteOne({ token: job.token });
        await Delivery.updateOne(
          { _id: job.id },
          { $set: { status: 'failed', lastErrorCode: failure.code || 'DeviceNotRegistered', lastError: failure.message } }
        );
      } else if (job.status === 'receipt' && !receipt) {
        await Delivery.updateOne({ _id: job.id }, { $set: { status: 'receipt', nextAttempt: new Date(Date.now() + 180000) } });
      } else {
        const failure = extractExpoFailure(receipt);
        const err = new Error(failure.message || 'Push delivery rejected');
        err.errorCode = failure.code;
        err.permanent = isPermanentPushErrorCode(failure.code);
        throw err;
      }
    } catch (err) {
      const errorCode = typeof err?.errorCode === 'string' ? err.errorCode : '';
      const errorMsg = String(err?.message || 'Push delivery rejected').slice(0, 500);
      const permanentFailure = Boolean(err?.permanent) || job.attempts >= 4;
      console.warn('[pushService] Push delivery error:', {
        eventKey: job.eventKey,
        deliveryId: String(job._id),
        stage: job.status,
        attempt: job.attempts,
        errorCode,
        error: errorMsg,
      });
      await Delivery.updateOne(
        { _id: job.id },
        {
          $set: {
            status: permanentFailure ? 'failed' : job.status,
            lastErrorCode: errorCode,
            lastError: errorMsg,
            nextAttempt: new Date(Date.now() + 60000 * 2 ** job.attempts),
          },
        }
      );
    }
  }

  await Delivery.updateMany({ status: { $in: ['queued', 'receipt'] }, attempts: { $gte: 5 } }, { $set: { status: 'failed' } });
}
