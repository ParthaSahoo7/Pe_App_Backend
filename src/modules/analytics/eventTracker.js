import AnalyticsEvent from '../../models/AnalyticsEvent.js';
import Media from '../../models/Media.js';
import WatchingHistory from '../../models/WatchingHistory.js';

const SESSION_DEDUPE_MS = 30 * 60 * 1000;

/**
 * Computes conservative incremental watch/listen seconds from consecutive playback checkpoints
 * so fast-forward seeking cannot inflate watch hours.
 */
export function computeWatchDelta(prevPosition, nextPosition, duration, elapsedSeconds = 20) {
  if (!Number.isFinite(nextPosition) || nextPosition <= 0) return 0;
  const maxPos = Number.isFinite(duration) && duration > 0 ? duration : nextPosition;
  const clampedNext = Math.min(nextPosition, maxPos);

  let rawDelta = 0;
  if (!Number.isFinite(prevPosition) || prevPosition <= 0) {
    rawDelta = clampedNext;
  } else if (clampedNext >= prevPosition) {
    rawDelta = clampedNext - prevPosition;
  } else if (clampedNext <= 35) {
    // Listener restarted the track from near the beginning.
    rawDelta = clampedNext;
  } else {
    return 0;
  }

  if (rawDelta <= 0) return 0;
  const wallCap = Number.isFinite(elapsedSeconds) && elapsedSeconds > 0
    ? Math.min(60, Math.max(15, elapsedSeconds + 5))
    : 45;
  return Math.round(Math.min(rawDelta, wallCap));
}

export function hasQualifiedView(position, duration) {
  if (!Number.isFinite(position) || position <= 0) return false;
  if (Number.isFinite(duration) && duration > 0) {
    return position >= Math.min(20, Math.max(5, duration * 0.25));
  }
  return position >= 15;
}

export function isCompletedPosition(position, duration) {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return false;
  return position >= duration * 0.9;
}

/**
 * Filters progress entries to public media items that remain in progress for Continue Watching.
 */
export function filterContinueWatchingRows(rows = [], { includeCompleted = false } = {}) {
  return rows.filter((row) => {
    const media = row?.mediaId;
    if (!media || !(media._id || media.id)) return false;
    if (includeCompleted) return true;
    const position = Number(row?.position) || 0;
    const duration = Number(row?.duration) || Number(media?.duration) || 0;
    if (duration <= 0 || position < 3) return false;
    if (isCompletedPosition(position, duration) || duration - position <= 10) return false;
    return true;
  });
}

export async function logAnalyticsEvent(payload) {
  try {
    await AnalyticsEvent.create(payload);
  } catch {
    // Telemetry must never interrupt playback or user actions.
  }
}

export async function recordPlayStart({ userId, media }) {
  if (!media?._id) return;
  await logAnalyticsEvent({
    eventType: 'play_start',
    userId,
    mediaId: media._id,
    artistId: media.artist || undefined,
    mediaType: media.type,
    source: 'stream',
  });
}

export async function recordDownloadGrant({ userId, media, quality }) {
  if (!media?._id) return;
  await logAnalyticsEvent({
    eventType: 'download',
    userId,
    mediaId: media._id,
    artistId: media.artist || undefined,
    mediaType: media.type,
    quality: quality || 'auto',
    source: 'offline',
  });
}

export async function recordProgressTelemetry({
  userId,
  media,
  prevProgress,
  position,
  duration,
  saveHistory = true,
}) {
  if (!media?._id) return;
  try {
    const mediaId = media._id;
    const elapsedSeconds = prevProgress?.updatedAt
      ? (Date.now() - new Date(prevProgress.updatedAt).getTime()) / 1000
      : 20;
    const delta = computeWatchDelta(prevProgress?.position, position, duration, elapsedSeconds);
    const completed = isCompletedPosition(position, duration);
    const qualified = hasQualifiedView(position, duration);
    const windowCutoff = new Date(Date.now() - SESSION_DEDUPE_MS);

    const ops = [];
    if (delta > 0) {
      ops.push(
        AnalyticsEvent.create({
          eventType: 'watch_time',
          userId,
          mediaId,
          artistId: media.artist || undefined,
          mediaType: media.type,
          seconds: delta,
          source: 'stream',
        })
      );
    }

    if (saveHistory) {
      ops.push(
        WatchingHistory.findOneAndUpdate(
          { userId, mediaId },
          {
            lastWatchedPosition: position,
            isCompleted: completed,
            lastWatchedAt: new Date(),
          },
          { upsert: true }
        )
      );
    }

    if (qualified) {
      ops.push(
        (async () => {
          const recentView = await AnalyticsEvent.exists({
            userId,
            mediaId,
            eventType: 'view_qualified',
            createdAt: { $gte: windowCutoff },
          });
          if (!recentView) {
            await AnalyticsEvent.create({
              eventType: 'view_qualified',
              userId,
              mediaId,
              artistId: media.artist || undefined,
              mediaType: media.type,
              source: 'stream',
            });
            await Media.findByIdAndUpdate(mediaId, { $inc: { views: 1 } });
          }
        })()
      );
    }

    if (completed) {
      ops.push(
        (async () => {
          const recentComplete = await AnalyticsEvent.exists({
            userId,
            mediaId,
            eventType: 'play_complete',
            createdAt: { $gte: windowCutoff },
          });
          if (!recentComplete) {
            await AnalyticsEvent.create({
              eventType: 'play_complete',
              userId,
              mediaId,
              artistId: media.artist || undefined,
              mediaType: media.type,
              source: 'stream',
            });
          }
        })()
      );
    }

    await Promise.allSettled(ops);
  } catch {
    // Non-blocking telemetry
  }
}
