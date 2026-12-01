import express from 'express';
import mongoose from 'mongoose';
import Media from '../../models/Media.js';
import ReleaseArtist from '../../models/Artist.js';
import PlaybackProgress from '../../models/PlaybackProgress.js';
import WatchingHistory from '../../models/WatchingHistory.js';
import AnalyticsEvent from '../../models/AnalyticsEvent.js';
import UserFollowArtist from '../../models/UserFollowArtist.js';
import Favourite from '../../models/Favourite.js';
import WatchLater from '../../models/WatchLater.js';
import Download from '../../models/Download.js';
import Playlist from '../../models/Playlist.js';
import Order from '../../models/Order.js';
import Product from '../../models/Products.js';
import RadioStation from '../../models/RadioStation.js';
import RadioListener from '../../models/RadioListener.js';
import Payment from '../../models/Payment.js';
import Coupon from '../../models/Coupon.js';
import UserSubscription from '../../models/UserSubscription.js';
import Subscription from '../../models/Subscription.js';
import User from '../../models/UserAuth.js';
import PushDevice from '../../models/PushDevice.js';
import PushDelivery from '../../models/PushDelivery.js';
import { httpError } from '../../utils/security.js';
import {
  buildContinuousDates,
  calcLikeRatio,
  calcPercentDelta,
  escapeRegex,
  parseAnalyticsWindow,
  sanitizeCsvCell,
} from './analyticsHelpers.js';

const router = express.Router();
const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const id = (val) => {
  if (!mongoose.isValidObjectId(val)) throw httpError(400, 'Invalid ID.');
  return new mongoose.Types.ObjectId(val);
};

const PAID_ORDER_STATUSES = ['paid', 'shipped', 'delivered', 'completed'];

async function aggregateEventPeriod(startDate, endDate) {
  const match = {};
  if (startDate || endDate) {
    match.createdAt = {};
    if (startDate) match.createdAt.$gte = startDate;
    if (endDate) match.createdAt.$lt = endDate;
  }

  const [byType, uniqueUsers] = await Promise.all([
    AnalyticsEvent.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$eventType',
          count: { $sum: 1 },
          seconds: { $sum: '$seconds' },
        },
      },
    ]),
    AnalyticsEvent.distinct('userId', {
      ...match,
      userId: { $ne: null },
      eventType: { $in: ['play_start', 'view_qualified', 'watch_time', 'play_complete'] },
    }),
  ]);

  const map = new Map(byType.map((row) => [row._id, row]));
  return {
    playStarts: map.get('play_start')?.count || 0,
    qualifiedViews: map.get('view_qualified')?.count || 0,
    watchSeconds: map.get('watch_time')?.seconds || 0,
    completions: map.get('play_complete')?.count || 0,
    downloads: map.get('download')?.count || 0,
    shares: map.get('share')?.count || 0,
    favourites: map.get('favourite')?.count || 0,
    likes: map.get('like')?.count || 0,
    dislikes: map.get('dislike')?.count || 0,
    uniqueListeners: uniqueUsers.length,
  };
}

/**
 * GET /api/v1/admin/analytics/overview
 */
router.get('/overview', action(async (req, res) => {
  const { windowKey, days, currentStart, previousStart, previousEnd } = parseAnalyticsWindow(req.query.window);
  const currentCreatedMatch = currentStart ? { createdAt: { $gte: currentStart } } : {};
  const prevCreatedMatch = previousStart ? { createdAt: { $gte: previousStart, $lt: previousEnd } } : null;

  const [
    mediaSummary,
    genreAgg,
    watchProgressAgg,
    activeSubscriptionsAgg,
    orderRevenueLifetime,
    orderRevenueWindow,
    orderRevenuePrev,
    subPaymentsWindow,
    totalFavourites,
    totalFollowers,
    artistsCount,
    totalDownloads,
    totalUsers,
    newUsersWindow,
    newUsersPrev,
    currentEvents,
    previousEvents,
    historyWindowCount,
    eventSeriesAgg,
    historySeriesAgg,
    userSeriesAgg,
    orderSeriesAgg,
    topContentRaw,
    viewsByTypeAgg,
    recentActivityRaw,
  ] = await Promise.all([
    Media.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $group: {
          _id: null,
          totalMedia: { $sum: 1 },
          totalViews: { $sum: '$views' },
          totalLikes: { $sum: '$likeCount' },
          totalDislikes: { $sum: '$dislikeCount' },
          totalShares: { $sum: '$sharesCount' },
          movieCount: { $sum: { $cond: [{ $eq: ['$type', 'movie'] }, 1, 0] } },
          musicCount: { $sum: { $cond: [{ $eq: ['$type', 'music'] }, 1, 0] } },
          podcastCount: { $sum: { $cond: [{ $eq: ['$type', 'podcast'] }, 1, 0] } },
          completedIngest: { $sum: { $cond: [{ $eq: ['$transcodingStatus', 'completed'] }, 1, 0] } },
          processingIngest: { $sum: { $cond: [{ $in: ['$transcodingStatus', ['processing', 'pending']] }, 1, 0] } },
          failedIngest: { $sum: { $cond: [{ $eq: ['$transcodingStatus', 'failed'] }, 1, 0] } },
          pendingReview: { $sum: { $cond: [{ $eq: ['$reviewStatus', 'pending'] }, 1, 0] } },
          draftCount: { $sum: { $cond: [{ $eq: ['$reviewStatus', 'draft'] }, 1, 0] } },
          publishedCount: { $sum: { $cond: [{ $eq: ['$isPublished', true] }, 1, 0] } },
          premiumCount: { $sum: { $cond: [{ $eq: ['$isPremium', true] }, 1, 0] } },
          syncedLyricsCount: {
            $sum: {
              $cond: [
                { $gt: [{ $size: { $ifNull: ['$lyrics.lines', []] } }, 0] },
                1,
                0,
              ],
            },
          },
          textLyricsCount: {
            $sum: {
              $cond: [
                { $gt: [{ $strLenCP: { $ifNull: ['$lyrics.text', ''] } }, 0] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),

    Media.aggregate([
      { $match: { isDeleted: { $ne: true }, genres: { $exists: true, $ne: [] } } },
      { $unwind: '$genres' },
      {
        $group: {
          _id: { $toLower: '$genres' },
          name: { $first: '$genres' },
          count: { $sum: 1 },
          views: { $sum: '$views' },
        },
      },
      { $sort: { views: -1, count: -1 } },
      { $limit: 8 },
    ]),

    PlaybackProgress.aggregate([
      {
        $group: {
          _id: null,
          totalWatchSeconds: { $sum: '$position' },
          totalSessions: { $sum: 1 },
          uniqueUsers: { $addToSet: '$userId' },
        },
      },
    ]),

    UserSubscription.aggregate([
      { $match: { status: 'active' } },
      {
        $lookup: {
          from: Subscription.collection.name,
          localField: 'subscriptionId',
          foreignField: '_id',
          as: 'plan',
        },
      },
      { $unwind: { path: '$plan', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: null,
          count: { $sum: 1 },
          mrr: {
            $sum: {
              $divide: [
                { $ifNull: ['$plan.price', 0] },
                { $max: [{ $ifNull: ['$plan.durationMonths', 1] }, 1] },
              ],
            },
          },
        },
      },
    ]),

    Order.aggregate([
      { $match: { status: { $in: PAID_ORDER_STATUSES } } },
      { $group: { _id: null, revenue: { $sum: '$totalAmount' }, orders: { $sum: 1 } } },
    ]),

    Order.aggregate([
      { $match: { status: { $in: PAID_ORDER_STATUSES }, ...currentCreatedMatch } },
      { $group: { _id: null, revenue: { $sum: '$totalAmount' }, orders: { $sum: 1 } } },
    ]),

    prevCreatedMatch
      ? Order.aggregate([
          { $match: { status: { $in: PAID_ORDER_STATUSES }, ...prevCreatedMatch } },
          { $group: { _id: null, revenue: { $sum: '$totalAmount' }, orders: { $sum: 1 } } },
        ])
      : Promise.resolve([]),

    Payment.aggregate([
      { $match: { type: 'subscription', status: 'succeeded', refundStatus: { $ne: 'succeeded' }, ...currentCreatedMatch } },
      { $group: { _id: null, revenue: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),

    Favourite.countDocuments(),
    UserFollowArtist.countDocuments({ isActive: true }),
    ReleaseArtist.countDocuments({ isActive: true }),
    Download.countDocuments({ isActive: true }),
    User.countDocuments({ isDeleted: { $ne: true } }),
    User.countDocuments({ isDeleted: { $ne: true }, ...currentCreatedMatch }),
    prevCreatedMatch ? User.countDocuments({ isDeleted: { $ne: true }, ...prevCreatedMatch }) : Promise.resolve(0),
    aggregateEventPeriod(currentStart, null),
    prevCreatedMatch ? aggregateEventPeriod(previousStart, previousEnd) : Promise.resolve(null),
    currentStart ? WatchingHistory.countDocuments({ lastWatchedAt: { $gte: currentStart } }) : WatchingHistory.countDocuments(),

    // Time-series from real AnalyticsEvent
    AnalyticsEvent.aggregate([
      { $match: { createdAt: { $gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          streams: { $sum: { $cond: [{ $eq: ['$eventType', 'play_start'] }, 1, 0] } },
          qualifiedViews: { $sum: { $cond: [{ $eq: ['$eventType', 'view_qualified'] }, 1, 0] } },
          watchSeconds: { $sum: { $cond: [{ $eq: ['$eventType', 'watch_time'] }, '$seconds', 0] } },
          completions: { $sum: { $cond: [{ $eq: ['$eventType', 'play_complete'] }, 1, 0] } },
          listeners: { $addToSet: '$userId' },
        },
      },
    ]),

    // Fallback historical timeline from WatchingHistory
    WatchingHistory.aggregate([
      { $match: { lastWatchedAt: { $gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$lastWatchedAt' } },
          views: { $sum: 1 },
          watchSeconds: { $sum: '$lastWatchedPosition' },
          completions: { $sum: { $cond: ['$isCompleted', 1, 0] } },
        },
      },
    ]),

    User.aggregate([
      {
        $match: {
          isDeleted: { $ne: true },
          createdAt: { $gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          count: { $sum: 1 },
        },
      },
    ]),

    Order.aggregate([
      {
        $match: {
          status: { $in: PAID_ORDER_STATUSES },
          createdAt: { $gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          revenue: { $sum: '$totalAmount' },
          orders: { $sum: 1 },
        },
      },
    ]),

    Media.find({ isDeleted: { $ne: true } })
      .populate('artist', 'name')
      .populate('uploadedBy', 'username')
      .select('title type thumbnailUrl views likeCount dislikeCount sharesCount duration isPublished isPremium artist artistName uploadedBy')
      .sort({ views: -1, likeCount: -1 })
      .limit(5)
      .lean(),

    Media.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $group: {
          _id: '$type',
          count: { $sum: 1 },
          views: { $sum: '$views' },
          likes: { $sum: '$likeCount' },
          shares: { $sum: '$sharesCount' },
        },
      },
    ]),

    AnalyticsEvent.find()
      .sort({ createdAt: -1 })
      .limit(12)
      .populate('mediaId', 'title type thumbnailUrl')
      .populate('userId', 'username')
      .lean(),
  ]);

  const mediaStats = mediaSummary[0] || {
    totalMedia: 0,
    totalViews: 0,
    totalLikes: 0,
    totalDislikes: 0,
    totalShares: 0,
    movieCount: 0,
    musicCount: 0,
    podcastCount: 0,
    completedIngest: 0,
    processingIngest: 0,
    failedIngest: 0,
    pendingReview: 0,
    draftCount: 0,
    publishedCount: 0,
    premiumCount: 0,
    syncedLyricsCount: 0,
    textLyricsCount: 0,
  };

  const progressStats = watchProgressAgg[0] || { totalWatchSeconds: 0, totalSessions: 0, uniqueUsers: [] };
  const subStats = activeSubscriptionsAgg[0] || { count: 0, mrr: 0 };
  const lifetimeOrders = orderRevenueLifetime[0] || { revenue: 0, orders: 0 };
  const winOrders = orderRevenueWindow[0] || { revenue: 0, orders: 0 };
  const prevOrders = orderRevenuePrev[0] || { revenue: 0, orders: 0 };
  const subPaidWin = subPaymentsWindow[0] || { revenue: 0, count: 0 };

  const hasEventWatchTime = currentEvents.watchSeconds > 0;
  const watchSeconds = hasEventWatchTime
    ? currentEvents.watchSeconds
    : windowKey === 'all'
      ? progressStats.totalWatchSeconds
      : 0;

  const totalWatchSecAll = hasEventWatchTime ? currentEvents.watchSeconds : progressStats.totalWatchSeconds;
  const totalWatchHours = Number((totalWatchSecAll / 3600).toFixed(1));
  const windowWatchHours = Number((watchSeconds / 3600).toFixed(1));
  const windowViews = currentEvents.qualifiedViews || (windowKey === 'all' ? mediaStats.totalViews : historyWindowCount);
  const windowStreams = currentEvents.playStarts || windowViews;
  const uniqueListeners = currentEvents.uniqueListeners || progressStats.uniqueUsers.length;
  const avgSessionSeconds = windowStreams > 0 && watchSeconds > 0 ? Math.round(watchSeconds / windowStreams) : 0;

  const eventMap = new Map(eventSeriesAgg.map((e) => [e._id, e]));
  const historyMap = new Map(historySeriesAgg.map((h) => [h._id, h]));
  const userMap = new Map(userSeriesAgg.map((u) => [u._id, u.count]));
  const orderMap = new Map(orderSeriesAgg.map((o) => [o._id, o]));

  const timeSeries = buildContinuousDates(days).map(({ date, label }) => {
    const ev = eventMap.get(date);
    const hist = historyMap.get(date);
    const ord = orderMap.get(date);
    const streams = ev ? ev.streams || ev.qualifiedViews : hist ? hist.views : 0;
    const views = ev ? ev.qualifiedViews : hist ? hist.views : 0;
    const dayWatchSec = ev && ev.watchSeconds > 0 ? ev.watchSeconds : hist ? hist.watchSeconds : 0;
    const completions = ev ? ev.completions : hist ? hist.completions : 0;
    const listenersCount = ev ? (ev.listeners || []).filter(Boolean).length : hist ? hist.views : 0;

    return {
      date,
      label,
      views,
      streams,
      uniqueListeners: listenersCount,
      watchHours: Number((dayWatchSec / 3600).toFixed(2)),
      watchSeconds: Math.round(dayWatchSec),
      completions,
      newUsers: userMap.get(date) || 0,
      revenue: Number((ord?.revenue || 0).toFixed(2)),
      orders: ord?.orders || 0,
    };
  });

  const audioTotal = mediaStats.musicCount + mediaStats.podcastCount;
  const topContent = topContentRaw.map((m) => ({
    ...m,
    artistLabel: m.artistName || m.artist?.name || m.uploadedBy?.username || 'Catalog Release',
    likeRatio: calcLikeRatio(m.likeCount, m.dislikeCount),
  }));

  res.json({
    data: {
      window: windowKey,
      kpis: {
        totalViews: mediaStats.totalViews,
        windowViews,
        windowStreams,
        uniqueListeners,
        totalWatchHours,
        totalWatchSeconds: Math.round(totalWatchSecAll),
        windowWatchHours,
        windowWatchSeconds: Math.round(watchSeconds),
        avgSessionSeconds,
        activeSubscribers: subStats.count,
        estimatedMrr: Number((subStats.mrr || 0).toFixed(2)),
        subscriptionRevenueWindow: Number((subPaidWin.revenue || 0).toFixed(2)),
        storeRevenue: Number((lifetimeOrders.revenue || 0).toFixed(2)),
        storeRevenueWindow: Number((winOrders.revenue || 0).toFixed(2)),
        paidOrders: lifetimeOrders.orders || 0,
        paidOrdersWindow: winOrders.orders || 0,
        likeRatio: calcLikeRatio(mediaStats.totalLikes, mediaStats.totalDislikes),
        totalLikes: mediaStats.totalLikes,
        totalDislikes: mediaStats.totalDislikes,
        totalShares: mediaStats.totalShares,
        totalFavourites,
        totalFollowers,
        totalDownloads,
        activeArtists: artistsCount,
        publishedMedia: mediaStats.publishedCount,
        premiumMedia: mediaStats.premiumCount,
        totalUsers,
        newUsersWindow,
        downloadsWindow: currentEvents.downloads,
        sharesWindow: currentEvents.shares,
        completionsWindow: currentEvents.completions,
        deltas: {
          views: previousEvents ? calcPercentDelta(currentEvents.qualifiedViews, previousEvents.qualifiedViews) : null,
          streams: previousEvents ? calcPercentDelta(currentEvents.playStarts, previousEvents.playStarts) : null,
          watchHours: previousEvents ? calcPercentDelta(currentEvents.watchSeconds, previousEvents.watchSeconds) : null,
          newUsers: prevCreatedMatch ? calcPercentDelta(newUsersWindow, newUsersPrev) : null,
          revenue: prevCreatedMatch ? calcPercentDelta(winOrders.revenue, prevOrders.revenue) : null,
        },
      },
      catalog: {
        total: mediaStats.totalMedia,
        music: mediaStats.musicCount,
        movies: mediaStats.movieCount,
        podcasts: mediaStats.podcastCount,
        musicPercent: mediaStats.totalMedia > 0 ? Math.round((mediaStats.musicCount / mediaStats.totalMedia) * 100) : 0,
        moviePercent: mediaStats.totalMedia > 0 ? Math.round((mediaStats.movieCount / mediaStats.totalMedia) * 100) : 0,
        podcastPercent: mediaStats.totalMedia > 0 ? Math.round((mediaStats.podcastCount / mediaStats.totalMedia) * 100) : 0,
        syncedLyricsCount: mediaStats.syncedLyricsCount,
        textLyricsCount: mediaStats.textLyricsCount,
        audioTotal,
        lyricsCoveragePercent: audioTotal > 0 ? Math.round((mediaStats.textLyricsCount / audioTotal) * 100) : 0,
      },
      ingest: {
        completed: mediaStats.completedIngest,
        processing: mediaStats.processingIngest,
        failed: mediaStats.failedIngest,
        pendingReview: mediaStats.pendingReview,
        drafts: mediaStats.draftCount,
      },
      topGenres: genreAgg.map((g) => ({ genre: g.name, count: g.count, views: g.views })),
      viewsByType: ['music', 'movie', 'podcast'].map((t) => {
        const row = viewsByTypeAgg.find((r) => r._id === t);
        return {
          type: t,
          count: row?.count || 0,
          views: row?.views || 0,
          likes: row?.likes || 0,
          shares: row?.shares || 0,
        };
      }),
      recentActivity: recentActivityRaw
        .filter((ev) => ev.mediaId)
        .map((ev) => ({
          _id: ev._id,
          eventType: ev.eventType,
          seconds: ev.seconds || 0,
          createdAt: ev.createdAt,
          username: ev.userId?.username || 'Listener',
          mediaId: ev.mediaId._id,
          mediaTitle: ev.mediaId.title,
          mediaType: ev.mediaId.type,
        })),
      timeSeries,
      topContent,
    },
  });
}));

async function queryMediaAnalytics({ search, type, visibility, sortBy = 'views', sortOrder = 'desc', windowParam = 'all', page = 1, limit = 25 }) {
  const { windowKey, currentStart } = parseAnalyticsWindow(windowParam);
  const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
  const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 100);

  const query = { isDeleted: { $ne: true } };
  if (type && type !== 'all') query.type = String(type).toLowerCase();
  if (visibility && visibility !== 'all') query.visibility = String(visibility).toLowerCase();
  if (search && search.trim()) {
    const rx = new RegExp(escapeRegex(search.trim()), 'i');
    query.$or = [{ title: rx }, { artistName: rx }, { description: rx }, { genres: rx }];
  }

  const sortDirection = sortOrder === 'asc' ? 1 : -1;
  const mediaList = await Media.find(query)
    .populate('artist', 'name')
    .populate('uploadedBy', 'username email role')
    .lean();

  const mediaIds = mediaList.map((m) => m._id);
  const eventMatch = { mediaId: { $in: mediaIds } };
  if (currentStart) eventMatch.createdAt = { $gte: currentStart };

  const [favouriteCounts, downloadCounts, playbackStats, eventStats] = mediaIds.length
    ? await Promise.all([
        Favourite.aggregate([
          { $match: { mediaId: { $in: mediaIds } } },
          { $group: { _id: '$mediaId', count: { $sum: 1 } } },
        ]),
        Download.aggregate([
          { $match: { mediaId: { $in: mediaIds }, isActive: true } },
          { $group: { _id: '$mediaId', count: { $sum: 1 } } },
        ]),
        PlaybackProgress.aggregate([
          { $match: { mediaId: { $in: mediaIds } } },
          {
            $group: {
              _id: '$mediaId',
              totalWatchSeconds: { $sum: '$position' },
              avgPosition: { $avg: '$position' },
              sessionCount: { $sum: 1 },
            },
          },
        ]),
        AnalyticsEvent.aggregate([
          { $match: eventMatch },
          {
            $group: {
              _id: '$mediaId',
              streams: { $sum: { $cond: [{ $eq: ['$eventType', 'play_start'] }, 1, 0] } },
              qualifiedViews: { $sum: { $cond: [{ $eq: ['$eventType', 'view_qualified'] }, 1, 0] } },
              watchSeconds: { $sum: { $cond: [{ $eq: ['$eventType', 'watch_time'] }, '$seconds', 0] } },
              completions: { $sum: { $cond: [{ $eq: ['$eventType', 'play_complete'] }, 1, 0] } },
              uniqueListeners: { $addToSet: '$userId' },
            },
          },
        ]),
      ])
    : [[], [], [], []];

  const favMap = new Map(favouriteCounts.map((f) => [String(f._id), f.count]));
  const dlMap = new Map(downloadCounts.map((d) => [String(d._id), d.count]));
  const playMap = new Map(playbackStats.map((p) => [String(p._id), p]));
  const evMap = new Map(eventStats.map((e) => [String(e._id), e]));

  const enriched = mediaList.map((item) => {
    const key = String(item._id);
    const play = playMap.get(key);
    const ev = evMap.get(key);
    const favCount = favMap.get(key) || 0;
    const downloadCount = dlMap.get(key) || 0;

    const eventWatchSec = ev?.watchSeconds || 0;
    const progressWatchSec = play?.totalWatchSeconds || 0;
    const actualWatchSec = eventWatchSec > 0 ? eventWatchSec : windowKey === 'all' ? progressWatchSec : 0;
    const watchHours = Number((actualWatchSec / 3600).toFixed(2));

    const avgViewDurationSec = play?.avgPosition ? Math.round(play.avgPosition) : null;
    const completionRate =
      ev && ev.streams > 0
        ? Math.min(100, Math.round((ev.completions / ev.streams) * 100))
        : play?.sessionCount > 0 && item.duration > 0
          ? Math.min(100, Math.round((play.avgPosition / item.duration) * 100))
          : null;

    const hasSyncedLyrics = Array.isArray(item.lyrics?.lines) && item.lyrics.lines.length > 0;
    const hasLyrics = hasSyncedLyrics || Boolean(item.lyrics?.text && item.lyrics.text.trim());

    return {
      _id: item._id,
      title: item.title,
      type: item.type,
      artistLabel: item.artistName || item.artist?.name || item.uploadedBy?.username || 'Unassigned',
      genres: item.genres || [],
      thumbnailUrl: item.thumbnailUrl,
      duration: item.duration || 0,
      views: item.views || 0,
      windowViews: ev?.qualifiedViews || 0,
      windowStreams: ev?.streams || 0,
      uniqueListeners: (ev?.uniqueListeners || []).filter(Boolean).length || play?.sessionCount || 0,
      likeCount: item.likeCount || 0,
      dislikeCount: item.dislikeCount || 0,
      likeRatio: calcLikeRatio(item.likeCount, item.dislikeCount),
      sharesCount: item.sharesCount || 0,
      favouriteCount: favCount,
      downloadCount,
      watchHours,
      watchSeconds: Math.round(actualWatchSec),
      avgViewDurationSec,
      completionRate,
      hasSyncedLyrics,
      hasLyrics,
      visibility: item.visibility || 'public',
      isPublished: Boolean(item.isPublished),
      isPremium: Boolean(item.isPremium),
      reviewStatus: item.reviewStatus || 'draft',
      transcodingStatus: item.transcodingStatus || 'completed',
      createdAt: item.createdAt,
      uploader: item.uploadedBy
        ? {
            username: item.uploadedBy.username,
            email: item.uploadedBy.email,
            role: item.uploadedBy.role,
          }
        : null,
    };
  });

  enriched.sort((a, b) => {
    if (sortBy === 'likes') return (a.likeCount - b.likeCount) * sortDirection;
    if (sortBy === 'shares') return (a.sharesCount - b.sharesCount) * sortDirection;
    if (sortBy === 'saves') return (a.favouriteCount - b.favouriteCount) * sortDirection;
    if (sortBy === 'downloads') return (a.downloadCount - b.downloadCount) * sortDirection;
    if (sortBy === 'watchHours') return (a.watchHours - b.watchHours) * sortDirection;
    if (sortBy === 'duration') return (a.duration - b.duration) * sortDirection;
    if (sortBy === 'createdAt') return (new Date(a.createdAt) - new Date(b.createdAt)) * sortDirection;
    return (a.views - b.views) * sortDirection;
  });

  const totalCount = enriched.length;
  const skip = (parsedPage - 1) * parsedLimit;
  const items = enriched.slice(skip, skip + parsedLimit);

  const summary = enriched.reduce(
    (acc, item) => {
      acc.totalViews += item.views;
      acc.totalLikes += item.likeCount;
      acc.totalShares += item.sharesCount;
      acc.totalSaves += item.favouriteCount;
      acc.totalDownloads += item.downloadCount;
      acc.totalWatchHours += item.watchHours;
      acc.totalWatchSeconds += item.watchSeconds || 0;
      return acc;
    },
    { totalViews: 0, totalLikes: 0, totalShares: 0, totalSaves: 0, totalDownloads: 0, totalWatchHours: 0, totalWatchSeconds: 0 }
  );
  summary.totalWatchHours = Number(summary.totalWatchHours.toFixed(1));

  return {
    window: windowKey,
    allItems: enriched,
    items,
    pagination: {
      total: totalCount,
      page: parsedPage,
      limit: parsedLimit,
      pages: Math.ceil(totalCount / parsedLimit) || 1,
    },
    summary,
  };
}

/**
 * GET /api/v1/admin/analytics/media
 */
router.get('/media', action(async (req, res) => {
  const result = await queryMediaAnalytics({
    search: req.query.search,
    type: req.query.type,
    visibility: req.query.visibility,
    sortBy: req.query.sortBy,
    sortOrder: req.query.sortOrder,
    windowParam: req.query.window,
    page: req.query.page,
    limit: req.query.limit,
  });
  const { allItems: _omit, ...payload } = result;
  res.json({ data: payload });
}));

async function queryArtistsAnalytics({ search, sortBy = 'views', sortOrder = 'desc', windowParam = 'all', page = 1, limit = 25 }) {
  const { windowKey, currentStart } = parseAnalyticsWindow(windowParam);
  const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
  const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 100);

  const matchQuery = { isActive: true };
  if (search && search.trim()) {
    matchQuery.name = new RegExp(escapeRegex(search.trim()), 'i');
  }

  const artists = await ReleaseArtist.find(matchQuery)
    .select('name bio profilePicture genres ownerId isActive media socialLinks createdAt')
    .lean();

  const artistIds = artists.map((a) => a._id);
  const ownerIds = artists.map((a) => a.ownerId).filter(Boolean);

  const [followerCounts, newFollowersWindow, allArtistMedia, artistProducts] = artistIds.length
    ? await Promise.all([
        UserFollowArtist.aggregate([
          { $match: { artistId: { $in: artistIds }, isActive: true } },
          { $group: { _id: '$artistId', count: { $sum: 1 } } },
        ]),
        currentStart
          ? UserFollowArtist.aggregate([
              { $match: { artistId: { $in: artistIds }, isActive: true, followedAt: { $gte: currentStart } } },
              { $group: { _id: '$artistId', count: { $sum: 1 } } },
            ])
          : Promise.resolve([]),
        Media.find({
          isDeleted: { $ne: true },
          $or: [
            { artist: { $in: artistIds } },
            ...(ownerIds.length ? [{ uploadedBy: { $in: ownerIds } }] : []),
          ],
        })
          .select('title type thumbnailUrl views likeCount dislikeCount sharesCount duration artist uploadedBy isPublished visibility createdAt')
          .sort({ views: -1 })
          .lean(),
        Product.find({ artist: { $in: artistIds } })
          .select('_id artist name price isActive stock')
          .lean(),
      ])
    : [[], [], [], []];

  const followerMap = new Map(followerCounts.map((f) => [String(f._id), f.count]));
  const newFollowerMap = new Map(newFollowersWindow.map((f) => [String(f._id), f.count]));

  const mediaIds = allArtistMedia.map((m) => m._id);
  const productIds = artistProducts.map((p) => p._id);

  const [favAgg, wlAgg, dlAgg, progressAgg, eventAgg, merchAgg] = await Promise.all([
    mediaIds.length
      ? Favourite.aggregate([
          { $match: { mediaId: { $in: mediaIds } } },
          { $group: { _id: '$mediaId', count: { $sum: 1 } } },
        ])
      : [],
    mediaIds.length
      ? WatchLater.aggregate([
          { $match: { mediaId: { $in: mediaIds } } },
          { $group: { _id: '$mediaId', count: { $sum: 1 } } },
        ])
      : [],
    mediaIds.length
      ? Download.aggregate([
          { $match: { mediaId: { $in: mediaIds }, isActive: true } },
          { $group: { _id: '$mediaId', count: { $sum: 1 } } },
        ])
      : [],
    mediaIds.length
      ? PlaybackProgress.aggregate([
          { $match: { mediaId: { $in: mediaIds } } },
          { $group: { _id: '$mediaId', watchSeconds: { $sum: '$position' }, sessions: { $sum: 1 } } },
        ])
      : [],
    mediaIds.length
      ? AnalyticsEvent.aggregate([
          {
            $match: {
              mediaId: { $in: mediaIds },
              ...(currentStart ? { createdAt: { $gte: currentStart } } : {}),
            },
          },
          {
            $group: {
              _id: '$mediaId',
              watchSeconds: { $sum: { $cond: [{ $eq: ['$eventType', 'watch_time'] }, '$seconds', 0] } },
              streams: { $sum: { $cond: [{ $eq: ['$eventType', 'play_start'] }, 1, 0] } },
              qualifiedViews: { $sum: { $cond: [{ $eq: ['$eventType', 'view_qualified'] }, 1, 0] } },
              completions: { $sum: { $cond: [{ $eq: ['$eventType', 'play_complete'] }, 1, 0] } },
              uniqueListeners: { $addToSet: '$userId' },
            },
          },
        ])
      : [],
    productIds.length
      ? Order.aggregate([
          {
            $match: {
              status: { $in: PAID_ORDER_STATUSES },
              ...(currentStart ? { createdAt: { $gte: currentStart } } : {}),
            },
          },
          { $unwind: '$items' },
          { $match: { 'items.product': { $in: productIds } } },
          {
            $group: {
              _id: '$items.product',
              unitsSold: { $sum: '$items.quantity' },
              revenueCents: { $sum: { $multiply: [{ $ifNull: ['$items.unitPriceCents', 0] }, '$items.quantity'] } },
              orderIds: { $addToSet: '$_id' },
            },
          },
        ])
      : [],
  ]);

  const favMap = new Map(favAgg.map((x) => [String(x._id), x.count]));
  const wlMap = new Map(wlAgg.map((x) => [String(x._id), x.count]));
  const dlMap = new Map(dlAgg.map((x) => [String(x._id), x.count]));
  const progMap = new Map(progressAgg.map((x) => [String(x._id), x]));
  const evMap = new Map(eventAgg.map((x) => [String(x._id), x]));
  const merchMap = new Map(merchAgg.map((x) => [String(x._id), x]));

  const ownerToArtistId = new Map(
    artists.filter((a) => a.ownerId).map((a) => [String(a.ownerId), String(a._id)])
  );
  const mediaByArtist = new Map();
  for (const m of allArtistMedia) {
    const artistKey = m.artist ? String(m.artist) : ownerToArtistId.get(String(m.uploadedBy));
    if (!artistKey) continue;
    if (!mediaByArtist.has(artistKey)) mediaByArtist.set(artistKey, []);
    mediaByArtist.get(artistKey).push(m);
  }

  const productsByArtist = new Map();
  for (const p of artistProducts) {
    const aKey = String(p.artist);
    if (!productsByArtist.has(aKey)) productsByArtist.set(aKey, []);
    productsByArtist.get(aKey).push(p);
  }

  const enriched = artists.map((artist) => {
    const key = String(artist._id);
    const artistMedia = mediaByArtist.get(key) || [];
    const artistMerch = productsByArtist.get(key) || [];
    const followers = followerMap.get(key) || 0;
    const recentFollowers = newFollowerMap.get(key) || 0;

    let totalViews = 0;
    let totalLikes = 0;
    let totalDislikes = 0;
    let totalShares = 0;
    let totalSaves = 0;
    let totalWatchLater = 0;
    let totalDownloads = 0;
    let watchSec = 0;
    let windowStreams = 0;
    let windowViews = 0;
    let completionsCount = 0;
    const uniqueListenerSet = new Set();
    const breakdownByType = {
      music: { count: 0, views: 0 },
      movie: { count: 0, views: 0 },
      podcast: { count: 0, views: 0 },
    };

    for (const m of artistMedia) {
      const mKey = String(m._id);
      const t = ['music', 'movie', 'podcast'].includes(m.type) ? m.type : 'music';
      breakdownByType[t].count += 1;
      breakdownByType[t].views += m.views || 0;

      totalViews += m.views || 0;
      totalLikes += m.likeCount || 0;
      totalDislikes += m.dislikeCount || 0;
      totalShares += m.sharesCount || 0;
      totalSaves += favMap.get(mKey) || 0;
      totalWatchLater += wlMap.get(mKey) || 0;
      totalDownloads += dlMap.get(mKey) || 0;
      const ev = evMap.get(mKey);
      const prog = progMap.get(mKey);
      windowStreams += ev?.streams || 0;
      windowViews += ev?.qualifiedViews || 0;
      completionsCount += ev?.completions || 0;
      watchSec += ev?.watchSeconds > 0 ? ev.watchSeconds : windowKey === 'all' ? prog?.watchSeconds || 0 : 0;
      if (Array.isArray(ev?.uniqueListeners)) {
        for (const uid of ev.uniqueListeners) {
          if (uid) uniqueListenerSet.add(String(uid));
        }
      }
    }

    let merchUnitsSold = 0;
    let merchRevenueCents = 0;
    const merchOrderIds = new Set();
    for (const prod of artistMerch) {
      const mStats = merchMap.get(String(prod._id));
      if (!mStats) continue;
      merchUnitsSold += mStats.unitsSold || 0;
      merchRevenueCents += mStats.revenueCents || 0;
      for (const oid of mStats.orderIds || []) merchOrderIds.add(String(oid));
    }
    const merchRevenue = Number((merchRevenueCents / 100).toFixed(2));
    const watchHours = Number((watchSec / 3600).toFixed(2));
    const completionRate =
      windowStreams > 0 ? Math.min(100, Math.round((completionsCount / windowStreams) * 100)) : null;
    const engagementScore = Math.round(totalViews + totalLikes * 3 + totalShares * 5 + totalSaves * 4 + followers * 10);

    return {
      _id: artist._id,
      name: artist.name,
      bio: artist.bio,
      profilePicture: artist.profilePicture,
      genres: artist.genres || [],
      isActive: artist.isActive,
      createdAt: artist.createdAt,
      followersCount: followers,
      recentFollowers,
      uniqueListeners: uniqueListenerSet.size,
      catalogCount: artistMedia.length,
      breakdownByType,
      totalViews,
      windowViews,
      windowStreams,
      completionsCount,
      completionRate,
      totalLikes,
      totalDislikes,
      likeRatio: calcLikeRatio(totalLikes, totalDislikes),
      totalShares,
      totalSaves,
      totalWatchLater,
      totalDownloads,
      watchHours,
      watchSeconds: Math.round(watchSec),
      merchProductCount: artistMerch.length,
      merchUnitsSold,
      merchOrdersCount: merchOrderIds.size,
      merchRevenue,
      engagementScore,
      topMedia: artistMedia.slice(0, 5).map((m) => ({
        _id: m._id,
        title: m.title,
        type: m.type,
        thumbnailUrl: m.thumbnailUrl,
        views: m.views || 0,
        likeCount: m.likeCount || 0,
        sharesCount: m.sharesCount || 0,
      })),
    };
  });

  const dir = sortOrder === 'asc' ? 1 : -1;
  enriched.sort((a, b) => {
    if (sortBy === 'followers') return (a.followersCount - b.followersCount) * dir;
    if (sortBy === 'catalog') return (a.catalogCount - b.catalogCount) * dir;
    if (sortBy === 'engagement') return (a.engagementScore - b.engagementScore) * dir;
    if (sortBy === 'watchHours') return (a.watchHours - b.watchHours) * dir;
    if (sortBy === 'merchRevenue') return (a.merchRevenue - b.merchRevenue) * dir;
    if (sortBy === 'downloads') return (a.totalDownloads - b.totalDownloads) * dir;
    if (sortBy === 'name') return a.name.localeCompare(b.name) * dir;
    return (a.totalViews - b.totalViews) * dir;
  });

  const totalCount = enriched.length;
  const skip = (parsedPage - 1) * parsedLimit;
  const paginated = enriched.slice(skip, skip + parsedLimit);

  const summary = enriched.reduce(
    (acc, a) => {
      acc.totalFollowers += a.followersCount;
      acc.totalRecentFollowers += a.recentFollowers;
      acc.totalCatalogItems += a.catalogCount;
      acc.totalViews += a.totalViews;
      acc.totalWindowStreams += a.windowStreams;
      acc.totalLikes += a.totalLikes;
      acc.totalShares += a.totalShares;
      acc.totalSaves += a.totalSaves;
      acc.totalDownloads += a.totalDownloads;
      acc.totalWatchSeconds += a.watchSeconds;
      acc.totalMerchRevenue += a.merchRevenue;
      acc.totalMerchUnits += a.merchUnitsSold;
      return acc;
    },
    {
      totalArtists: totalCount,
      totalFollowers: 0,
      totalRecentFollowers: 0,
      totalCatalogItems: 0,
      totalViews: 0,
      totalWindowStreams: 0,
      totalLikes: 0,
      totalShares: 0,
      totalSaves: 0,
      totalDownloads: 0,
      totalWatchSeconds: 0,
      totalMerchRevenue: 0,
      totalMerchUnits: 0,
    }
  );
  summary.totalWatchHours = Number((summary.totalWatchSeconds / 3600).toFixed(2));
  summary.totalMerchRevenue = Number(summary.totalMerchRevenue.toFixed(2));

  return {
    window: windowKey,
    allArtists: enriched,
    artists: paginated,
    pagination: {
      total: totalCount,
      page: parsedPage,
      limit: parsedLimit,
      pages: Math.ceil(totalCount / parsedLimit) || 1,
    },
    summary,
  };
}

/**
 * GET /api/v1/admin/analytics/artists
 */
router.get('/artists', action(async (req, res) => {
  const result = await queryArtistsAnalytics({
    search: req.query.search,
    sortBy: req.query.sortBy,
    sortOrder: req.query.sortOrder,
    windowParam: req.query.window,
    page: req.query.page,
    limit: req.query.limit,
  });
  const { allArtists: _omit, ...payload } = result;
  res.json({ data: payload });
}));

/**
 * GET /api/v1/admin/analytics/artists/:id
 */
router.get('/artists/:id', action(async (req, res) => {
  const artistId = id(req.params.id);
  const { windowKey, days, currentStart } = parseAnalyticsWindow(req.query.window || '28d');
  const artist = await ReleaseArtist.findById(artistId)
    .populate('ownerId', 'username firstName lastName email')
    .lean();
  if (!artist) throw httpError(404, 'Artist not found.');

  const ownerObj = artist.ownerId && typeof artist.ownerId === 'object' ? artist.ownerId : null;
  const ownerObjectId = ownerObj?._id || artist.ownerId || null;

  const mediaMatch = {
    isDeleted: { $ne: true },
    $or: [{ artist: artistId }, ...(ownerObjectId ? [{ uploadedBy: ownerObjectId }] : [])],
  };

  const trendDays = Math.min(days || 30, 30);
  const trendStart = new Date(Date.now() - trendDays * 24 * 60 * 60 * 1000);

  const [followersCount, newFollowersWindow, mediaItems, artistProducts, followerTrendAgg] = await Promise.all([
    UserFollowArtist.countDocuments({ artistId, isActive: true }),
    currentStart
      ? UserFollowArtist.countDocuments({ artistId, isActive: true, followedAt: { $gte: currentStart } })
      : UserFollowArtist.countDocuments({ artistId, isActive: true }),
    Media.find(mediaMatch)
      .select('title type thumbnailUrl views likeCount dislikeCount sharesCount duration isPublished visibility downloadEnabled isPremium genres createdAt')
      .sort({ views: -1 })
      .lean(),
    Product.find({ artist: artistId })
      .select('name category price stock images isActive createdAt')
      .sort({ createdAt: -1 })
      .lean(),
    UserFollowArtist.aggregate([
      { $match: { artistId, isActive: true, followedAt: { $gte: trendStart } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$followedAt' } },
          count: { $sum: 1 },
        },
      },
    ]),
  ]);

  const mediaIds = mediaItems.map((m) => m._id);
  const productIds = artistProducts.map((p) => p._id);

  const [
    favAgg,
    wlAgg,
    dlAgg,
    evPerMediaWindow,
    progressDocs,
    trendAgg,
    merchOrderAgg,
  ] = await Promise.all([
    mediaIds.length
      ? Favourite.aggregate([
          { $match: { mediaId: { $in: mediaIds } } },
          { $group: { _id: '$mediaId', count: { $sum: 1 } } },
        ])
      : [],
    mediaIds.length
      ? WatchLater.aggregate([
          { $match: { mediaId: { $in: mediaIds } } },
          { $group: { _id: '$mediaId', count: { $sum: 1 } } },
        ])
      : [],
    mediaIds.length
      ? Download.aggregate([
          { $match: { mediaId: { $in: mediaIds }, isActive: true } },
          { $group: { _id: '$mediaId', count: { $sum: 1 } } },
        ])
      : [],
    mediaIds.length
      ? AnalyticsEvent.aggregate([
          {
            $match: {
              mediaId: { $in: mediaIds },
              ...(currentStart ? { createdAt: { $gte: currentStart } } : {}),
            },
          },
          {
            $group: {
              _id: '$mediaId',
              streams: { $sum: { $cond: [{ $eq: ['$eventType', 'play_start'] }, 1, 0] } },
              qualifiedViews: { $sum: { $cond: [{ $eq: ['$eventType', 'view_qualified'] }, 1, 0] } },
              completions: { $sum: { $cond: [{ $eq: ['$eventType', 'play_complete'] }, 1, 0] } },
              watchSeconds: { $sum: { $cond: [{ $eq: ['$eventType', 'watch_time'] }, '$seconds', 0] } },
              downloads: { $sum: { $cond: [{ $eq: ['$eventType', 'download'] }, 1, 0] } },
              uniqueListeners: { $addToSet: '$userId' },
            },
          },
        ])
      : [],
    mediaIds.length
      ? PlaybackProgress.find({ mediaId: { $in: mediaIds } }).select('mediaId position duration').lean()
      : [],
    mediaIds.length
      ? AnalyticsEvent.aggregate([
          { $match: { mediaId: { $in: mediaIds }, createdAt: { $gte: trendStart } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
              streams: { $sum: { $cond: [{ $eq: ['$eventType', 'play_start'] }, 1, 0] } },
              views: { $sum: { $cond: [{ $eq: ['$eventType', 'view_qualified'] }, 1, 0] } },
              watchSeconds: { $sum: { $cond: [{ $eq: ['$eventType', 'watch_time'] }, '$seconds', 0] } },
              downloads: { $sum: { $cond: [{ $eq: ['$eventType', 'download'] }, 1, 0] } },
              likes: { $sum: { $cond: [{ $eq: ['$eventType', 'like'] }, 1, 0] } },
              shares: { $sum: { $cond: [{ $eq: ['$eventType', 'share'] }, 1, 0] } },
            },
          },
        ])
      : [],
    productIds.length
      ? Order.aggregate([
          {
            $match: {
              status: { $in: PAID_ORDER_STATUSES },
              ...(currentStart ? { createdAt: { $gte: currentStart } } : {}),
            },
          },
          { $unwind: '$items' },
          { $match: { 'items.product': { $in: productIds } } },
          {
            $group: {
              _id: '$items.product',
              unitsSold: { $sum: '$items.quantity' },
              revenueCents: { $sum: { $multiply: [{ $ifNull: ['$items.unitPriceCents', 0] }, '$items.quantity'] } },
              orderIds: { $addToSet: '$_id' },
            },
          },
        ])
      : [],
  ]);

  const favMap = new Map(favAgg.map((x) => [String(x._id), x.count]));
  const wlMap = new Map(wlAgg.map((x) => [String(x._id), x.count]));
  const dlMap = new Map(dlAgg.map((x) => [String(x._id), x.count]));
  const evMap = new Map(evPerMediaWindow.map((x) => [String(x._id), x]));
  const merchMap = new Map(merchOrderAgg.map((x) => [String(x._id), x]));

  const mediaDurationMap = new Map(mediaItems.map((m) => [String(m._id), m.duration || 0]));
  const progWatchByMedia = new Map();
  let q1 = 0;
  let q2 = 0;
  let q3 = 0;
  let q4 = 0;
  let retentionSamples = 0;

  for (const p of progressDocs) {
    const mKey = String(p.mediaId);
    progWatchByMedia.set(mKey, (progWatchByMedia.get(mKey) || 0) + (p.position || 0));
    const dur = Number(p.duration) || mediaDurationMap.get(mKey) || 0;
    if (dur > 0) {
      retentionSamples += 1;
      const pct = (p.position / dur) * 100;
      if (pct < 25) q1 += 1;
      else if (pct < 50) q2 += 1;
      else if (pct < 75) q3 += 1;
      else q4 += 1;
    }
  }

  const retentionCurve =
    retentionSamples > 0
      ? [
          { label: '0-25% (Intro)', percent: Math.round((q1 / retentionSamples) * 100), count: q1 },
          { label: '25-50% (Body)', percent: Math.round((q2 / retentionSamples) * 100), count: q2 },
          { label: '50-75% (Core)', percent: Math.round((q3 / retentionSamples) * 100), count: q3 },
          { label: '75-100% (Completed)', percent: Math.round((q4 / retentionSamples) * 100), count: q4 },
        ]
      : [];

  const uniqueListenerSet = new Set();
  const breakdownByType = {
    music: { count: 0, views: 0, streams: 0, likes: 0, shares: 0, watchSeconds: 0, watchHours: 0 },
    movie: { count: 0, views: 0, streams: 0, likes: 0, shares: 0, watchSeconds: 0, watchHours: 0 },
    podcast: { count: 0, views: 0, streams: 0, likes: 0, shares: 0, watchSeconds: 0, watchHours: 0 },
  };

  let totalViews = 0;
  let windowViews = 0;
  let windowStreams = 0;
  let completionsCount = 0;
  let totalLikes = 0;
  let totalDislikes = 0;
  let totalShares = 0;
  let totalSaves = 0;
  let totalWatchLater = 0;
  let totalDownloads = 0;
  let totalWatchSeconds = 0;

  const detailedCatalog = mediaItems.map((m) => {
    const mKey = String(m._id);
    const ev = evMap.get(mKey);
    const progSec = progWatchByMedia.get(mKey) || 0;
    const wSec = Math.round(ev?.watchSeconds > 0 ? ev.watchSeconds : windowKey === 'all' ? progSec : 0);
    const wHours = Number((wSec / 3600).toFixed(2));
    const streams = ev?.streams || 0;
    const qViews = ev?.qualifiedViews || 0;
    const comps = ev?.completions || 0;
    const saves = favMap.get(mKey) || 0;
    const wl = wlMap.get(mKey) || 0;
    const dls = dlMap.get(mKey) || 0;
    const uListeners = Array.isArray(ev?.uniqueListeners) ? ev.uniqueListeners.filter(Boolean).length : 0;

    if (Array.isArray(ev?.uniqueListeners)) {
      for (const uid of ev.uniqueListeners) {
        if (uid) uniqueListenerSet.add(String(uid));
      }
    }

    const t = ['music', 'movie', 'podcast'].includes(m.type) ? m.type : 'music';
    breakdownByType[t].count += 1;
    breakdownByType[t].views += m.views || 0;
    breakdownByType[t].streams += streams;
    breakdownByType[t].likes += m.likeCount || 0;
    breakdownByType[t].shares += m.sharesCount || 0;
    breakdownByType[t].watchSeconds += wSec;

    totalViews += m.views || 0;
    windowViews += qViews;
    windowStreams += streams;
    completionsCount += comps;
    totalLikes += m.likeCount || 0;
    totalDislikes += m.dislikeCount || 0;
    totalShares += m.sharesCount || 0;
    totalSaves += saves;
    totalWatchLater += wl;
    totalDownloads += dls;
    totalWatchSeconds += wSec;

    return {
      ...m,
      windowStreams: streams,
      windowViews: qViews,
      uniqueListeners: uListeners,
      watchSeconds: wSec,
      watchHours: wHours,
      completions: comps,
      completionRate: streams > 0 ? Math.min(100, Math.round((comps / streams) * 100)) : null,
      likeRatio: calcLikeRatio(m.likeCount || 0, m.dislikeCount || 0),
      favouriteCount: saves,
      watchLaterCount: wl,
      downloadCount: dls,
    };
  });

  for (const key of Object.keys(breakdownByType)) {
    breakdownByType[key].watchHours = Number((breakdownByType[key].watchSeconds / 3600).toFixed(2));
  }

  let merchUnitsSold = 0;
  let merchRevenueCents = 0;
  const merchOrderIds = new Set();
  const detailedMerch = artistProducts.map((prod) => {
    const ms = merchMap.get(String(prod._id));
    const units = ms?.unitsSold || 0;
    const revCents = ms?.revenueCents || 0;
    const ordersCount = ms?.orderIds?.length || 0;
    merchUnitsSold += units;
    merchRevenueCents += revCents;
    for (const oid of ms?.orderIds || []) merchOrderIds.add(String(oid));
    return {
      _id: prod._id,
      name: prod.name,
      category: prod.category,
      price: prod.price,
      stock: prod.stock,
      isActive: prod.isActive,
      image: prod.images?.[0] || '',
      unitsSold: units,
      ordersCount,
      revenue: Number((revCents / 100).toFixed(2)),
    };
  });

  const trendMap = new Map(trendAgg.map((t) => [t._id, t]));
  const followerTrendMap = new Map(followerTrendAgg.map((f) => [f._id, f.count]));
  const dailyTrend = buildContinuousDates(trendDays).map(({ date, label }) => ({
    date,
    label,
    streams: trendMap.get(date)?.streams || 0,
    views: trendMap.get(date)?.views || 0,
    watchSeconds: Math.round(trendMap.get(date)?.watchSeconds || 0),
    watchHours: Number(((trendMap.get(date)?.watchSeconds || 0) / 3600).toFixed(2)),
    downloads: trendMap.get(date)?.downloads || 0,
    likes: trendMap.get(date)?.likes || 0,
    shares: trendMap.get(date)?.shares || 0,
    newFollowers: followerTrendMap.get(date) || 0,
  }));

  const merchRevenue = Number((merchRevenueCents / 100).toFixed(2));
  const avgWatchSecondsPerStream =
    windowStreams > 0 ? Math.round(totalWatchSeconds / windowStreams) : 0;
  const completionRate =
    windowStreams > 0 ? Math.min(100, Math.round((completionsCount / windowStreams) * 100)) : null;

  const ownerFullName = [ownerObj?.firstName, ownerObj?.lastName].filter(Boolean).join(' ').trim();

  res.json({
    data: {
      window: windowKey,
      artist: {
        _id: artist._id,
        name: artist.name,
        bio: artist.bio,
        profilePicture: artist.profilePicture,
        genres: artist.genres || [],
        isActive: artist.isActive,
        createdAt: artist.createdAt,
        socialLinks: artist.socialLinks || {},
        tourDatesCount: Array.isArray(artist.tourDates) ? artist.tourDates.length : 0,
        communityPostsCount: Array.isArray(artist.communityPosts) ? artist.communityPosts.length : 0,
        ownerAccount: ownerObj
          ? {
              username: ownerObj.username,
              email: ownerObj.email,
              name: ownerFullName || ownerObj.username,
            }
          : null,
        followersCount,
        newFollowersWindow,
        uniqueListeners: uniqueListenerSet.size,
        catalogCount: detailedCatalog.length,
        totalViews,
        windowViews,
        windowStreams,
        completionsCount,
        completionRate,
        avgWatchSecondsPerStream,
        totalLikes,
        totalDislikes,
        likeRatio: calcLikeRatio(totalLikes, totalDislikes),
        totalShares,
        totalSaves,
        totalWatchLater,
        totalDownloads,
        watchHours: Number((totalWatchSeconds / 3600).toFixed(2)),
        watchSeconds: Math.round(totalWatchSeconds),
        merchProductCount: detailedMerch.length,
        merchUnitsSold,
        merchOrdersCount: merchOrderIds.size,
        merchRevenue,
      },
      breakdownByType,
      retentionCurve,
      catalog: detailedCatalog,
      merchandise: detailedMerch,
      dailyTrend,
    },
  });
}));

/**
 * GET /api/v1/admin/analytics/media/:id
 */
router.get('/media/:id', action(async (req, res) => {
  const mediaId = id(req.params.id);
  const media = await Media.findById(mediaId)
    .populate('artist', 'name')
    .populate('uploadedBy', 'username email role')
    .lean();
  if (!media) throw httpError(404, 'Media asset not found.');

  const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const [favCount, dlCount, progressData, historySummary, eventSummary, dailyEvents] = await Promise.all([
    Favourite.countDocuments({ mediaId }),
    Download.countDocuments({ mediaId, isActive: true }),
    PlaybackProgress.find({ mediaId }).select('position duration userId').lean(),
    WatchingHistory.aggregate([
      { $match: { mediaId } },
      {
        $group: {
          _id: null,
          totalHistory: { $sum: 1 },
          completions: { $sum: { $cond: ['$isCompleted', 1, 0] } },
        },
      },
    ]),
    AnalyticsEvent.aggregate([
      { $match: { mediaId } },
      {
        $group: {
          _id: null,
          streams: { $sum: { $cond: [{ $eq: ['$eventType', 'play_start'] }, 1, 0] } },
          qualifiedViews: { $sum: { $cond: [{ $eq: ['$eventType', 'view_qualified'] }, 1, 0] } },
          completions: { $sum: { $cond: [{ $eq: ['$eventType', 'play_complete'] }, 1, 0] } },
          watchSeconds: { $sum: { $cond: [{ $eq: ['$eventType', 'watch_time'] }, '$seconds', 0] } },
          uniqueListeners: { $addToSet: '$userId' },
        },
      },
    ]),
    AnalyticsEvent.aggregate([
      { $match: { mediaId, createdAt: { $gte: fourteenDaysAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          streams: { $sum: { $cond: [{ $eq: ['$eventType', 'play_start'] }, 1, 0] } },
          views: { $sum: { $cond: [{ $eq: ['$eventType', 'view_qualified'] }, 1, 0] } },
        },
      },
    ]),
  ]);

  const duration = media.duration || 0;
  let q1 = 0;
  let q2 = 0;
  let q3 = 0;
  let q4 = 0;

  if (duration > 0) {
    progressData.forEach((p) => {
      const pct = (p.position / duration) * 100;
      if (pct < 25) q1++;
      else if (pct < 50) q2++;
      else if (pct < 75) q3++;
      else q4++;
    });
  }

  const totalSamples = progressData.length;
  const retentionCurve =
    totalSamples > 0 && duration > 0
      ? [
          { label: '0-25% (Intro)', percent: Math.round((q1 / totalSamples) * 100), count: q1 },
          { label: '25-50% (Body)', percent: Math.round((q2 / totalSamples) * 100), count: q2 },
          { label: '50-75% (Core)', percent: Math.round((q3 / totalSamples) * 100), count: q3 },
          { label: '75-100% (Completed)', percent: Math.round((q4 / totalSamples) * 100), count: q4 },
        ]
      : [];

  const ev = eventSummary[0] || { streams: 0, qualifiedViews: 0, completions: 0, watchSeconds: 0, uniqueListeners: [] };
  const hist = historySummary[0] || { totalHistory: 0, completions: 0 };
  const progressSeconds = progressData.reduce((s, p) => s + (p.position || 0), 0);
  const totalWatchSeconds = ev.watchSeconds > 0 ? ev.watchSeconds : progressSeconds;

  const trendMap = new Map(dailyEvents.map((d) => [d._id, d]));
  const dailyTrend = buildContinuousDates(14).map(({ date, label }) => ({
    date,
    label,
    streams: trendMap.get(date)?.streams || 0,
    views: trendMap.get(date)?.views || 0,
  }));

  const uniqueCount = (ev.uniqueListeners || []).filter(Boolean).length || progressData.length;

  res.json({
    data: {
      media: {
        _id: media._id,
        title: media.title,
        type: media.type,
        artistLabel: media.artistName || media.artist?.name || media.uploadedBy?.username || 'Unassigned',
        genres: media.genres || [],
        thumbnailUrl: media.thumbnailUrl,
        duration: media.duration || 0,
        views: media.views || 0,
        streams: ev.streams || 0,
        uniqueListeners: uniqueCount,
        likeCount: media.likeCount || 0,
        dislikeCount: media.dislikeCount || 0,
        likeRatio: calcLikeRatio(media.likeCount, media.dislikeCount),
        sharesCount: media.sharesCount || 0,
        favouriteCount: favCount,
        downloadCount: dlCount,
        watchHours: Number((totalWatchSeconds / 3600).toFixed(2)),
        watchSeconds: Math.round(totalWatchSeconds),
        hasLyrics: Boolean(media.lyrics?.text || media.lyrics?.lines?.length),
        hasSyncedLyrics: Boolean(media.lyrics?.lines?.length),
        isPublished: media.isPublished,
        isPremium: media.isPremium,
        visibility: media.visibility,
        transcodingStatus: media.transcodingStatus,
        createdAt: media.createdAt,
        uploader: media.uploadedBy,
      },
      retentionCurve,
      dailyTrend,
      sessionCount: totalSamples,
      historyCount: hist.totalHistory,
      completionCount: Math.max(ev.completions, hist.completions),
    },
  });
}));

/**
 * GET /api/v1/admin/analytics/audience
 * Users, Verification, Subscription Plan Tiers, Providers, Playlists, Offline & Push Reach
 */
router.get('/audience', action(async (req, res) => {
  const { windowKey, days, currentStart } = parseAnalyticsWindow(req.query.window);
  const currentCreatedMatch = currentStart ? { createdAt: { $gte: currentStart } } : {};
  const sevenDaysFromNow = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const trendStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const [
    userSummaryAgg,
    newUsersWindow,
    planBreakdownAgg,
    providerBreakdownAgg,
    expiringSoon,
    churnedWindow,
    listenerIdsProgress,
    listenerIdsEvents,
    saverIdsFav,
    buyerIdsOrder,
    activeSubscriberUserIds,
    playlistAgg,
    downloadAgg,
    pushDevices,
    pushDeliveryAgg,
    dailySignupsAgg,
    dailyActiveListenersAgg,
  ] = await Promise.all([
    User.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          verified: { $sum: { $cond: ['$isEmailVerified', 1, 0] } },
          banned: { $sum: { $cond: ['$isBan', 1, 0] } },
          deactivated: { $sum: { $cond: ['$isDeactivated', 1, 0] } },
          artists: { $sum: { $cond: [{ $eq: ['$role', 'artist'] }, 1, 0] } },
          admins: { $sum: { $cond: [{ $eq: ['$role', 'admin'] }, 1, 0] } },
        },
      },
    ]),
    User.countDocuments({ isDeleted: { $ne: true }, ...currentCreatedMatch }),
    UserSubscription.aggregate([
      { $match: { status: 'active' } },
      {
        $lookup: {
          from: Subscription.collection.name,
          localField: 'subscriptionId',
          foreignField: '_id',
          as: 'plan',
        },
      },
      { $unwind: { path: '$plan', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: '$subscriptionId',
          name: { $first: { $ifNull: ['$plan.name', 'Unknown Plan'] } },
          price: { $first: { $ifNull: ['$plan.price', 0] } },
          durationMonths: { $first: { $ifNull: ['$plan.durationMonths', 1] } },
          activeCount: { $sum: 1 },
          autoRenewCount: { $sum: { $cond: ['$autoRenew', 1, 0] } },
        },
      },
      { $sort: { activeCount: -1 } },
    ]),
    UserSubscription.aggregate([
      { $match: { status: 'active' } },
      { $group: { _id: '$provider', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    UserSubscription.countDocuments({ status: 'active', endDate: { $ne: null, $lte: sevenDaysFromNow, $gte: new Date() } }),
    UserSubscription.countDocuments({
      status: { $in: ['expired', 'cancelled', 'revoked'] },
      ...(currentStart ? { updatedAt: { $gte: currentStart } } : {}),
    }),
    PlaybackProgress.distinct('userId'),
    AnalyticsEvent.distinct('userId', { userId: { $ne: null } }),
    Favourite.distinct('userId'),
    Order.distinct('user', { status: { $in: PAID_ORDER_STATUSES } }),
    UserSubscription.distinct('userId', { status: 'active' }),
    Playlist.aggregate([
      { $match: { isActive: true } },
      {
        $group: {
          _id: null,
          totalPlaylists: { $sum: 1 },
          publicPlaylists: { $sum: { $cond: [{ $eq: ['$visibility', 'public'] }, 1, 0] } },
          totalEntries: { $sum: { $size: { $ifNull: ['$mediaItems', []] } } },
        },
      },
    ]),
    Download.aggregate([
      { $match: { isActive: true } },
      {
        $group: {
          _id: '$resolution',
          count: { $sum: 1 },
          totalBytes: { $sum: '$fileSize' },
        },
      },
      { $sort: { count: -1 } },
    ]),
    PushDevice.countDocuments(),
    PushDelivery.aggregate([
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
        },
      },
    ]),
    User.aggregate([
      { $match: { isDeleted: { $ne: true }, createdAt: { $gte: trendStart } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
    ]),
    AnalyticsEvent.aggregate([
      { $match: { userId: { $ne: null }, createdAt: { $gte: trendStart } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, users: { $addToSet: '$userId' } } },
    ]),
  ]);

  const u = userSummaryAgg[0] || { total: 0, verified: 0, banned: 0, deactivated: 0, artists: 0, admins: 0 };
  const activeListenersSet = new Set([
    ...listenerIdsProgress.map(String),
    ...listenerIdsEvents.map(String),
  ]);
  const payingUsersSet = new Set([
    ...activeSubscriberUserIds.map(String),
    ...buyerIdsOrder.map(String),
  ]);
  const activeSubCount = activeSubscriberUserIds.length;
  const freeUsersCount = Math.max(0, u.total - activeSubCount);

  const planBreakdown = planBreakdownAgg.map((p) => ({
    planId: p._id,
    name: p.name,
    price: p.price,
    durationMonths: p.durationMonths,
    activeCount: p.activeCount,
    autoRenewCount: p.autoRenewCount,
    mrr: Number(((p.activeCount * (p.price || 0)) / Math.max(1, p.durationMonths || 1)).toFixed(2)),
  }));

  const pl = playlistAgg[0] || { totalPlaylists: 0, publicPlaylists: 0, totalEntries: 0 };
  const dlTotalCount = downloadAgg.reduce((s, d) => s + d.count, 0);
  const dlTotalBytes = downloadAgg.reduce((s, d) => s + (d.totalBytes || 0), 0);
  const pushMap = new Map(pushDeliveryAgg.map((p) => [p._id, p.count]));
  const signupDayMap = new Map(dailySignupsAgg.map((d) => [d._id, d.count]));
  const activeDayMap = new Map(dailyActiveListenersAgg.map((d) => [d._id, (d.users || []).filter(Boolean).length]));
  const dailyAudience = buildContinuousDates(days).map(({ date, label }) => ({
    date,
    label,
    newUsers: signupDayMap.get(date) || 0,
    activeListeners: activeDayMap.get(date) || 0,
  }));

  res.json({
    data: {
      window: windowKey,
      users: {
        total: u.total,
        verified: u.verified,
        verificationRate: u.total > 0 ? Number(((u.verified / u.total) * 100).toFixed(1)) : null,
        banned: u.banned,
        deactivated: u.deactivated,
        freeUsers: freeUsersCount,
        paidSubscribers: activeSubCount,
        artists: u.artists,
        newInWindow: newUsersWindow,
      },
      funnel: [
        { stage: 'Registered Users', count: u.total },
        { stage: 'Verified Accounts', count: u.verified },
        { stage: 'Active Listeners', count: activeListenersSet.size },
        { stage: 'Saved / Favourited', count: saverIdsFav.length },
        { stage: 'Paying Users', count: payingUsersSet.size },
      ],
      subscriptions: {
        activeCount: planBreakdown.reduce((s, p) => s + p.activeCount, 0),
        totalMrr: Number(planBreakdown.reduce((s, p) => s + p.mrr, 0).toFixed(2)),
        expiringSoon7d: expiringSoon,
        churnedWindow,
        plans: planBreakdown,
        providers: providerBreakdownAgg.map((p) => ({ provider: p._id || 'unknown', count: p.count })),
      },
      engagement: {
        totalPlaylists: pl.totalPlaylists,
        publicPlaylists: pl.publicPlaylists,
        avgTracksPerPlaylist: pl.totalPlaylists > 0 ? Number((pl.totalEntries / pl.totalPlaylists).toFixed(1)) : 0,
        activeDownloads: dlTotalCount,
        downloadStorageMb: Number((dlTotalBytes / (1024 * 1024)).toFixed(1)),
        downloadsByResolution: downloadAgg.map((d) => ({ resolution: d._id || 'Standard', count: d.count })),
        pushDevices,
        pushSent: pushMap.get('sent') || pushMap.get('delivered') || 0,
        pushFailed: pushMap.get('failed') || 0,
      },
      dailyAudience,
    },
  });
}));

/**
 * GET /api/v1/admin/analytics/commerce
 * Genuine Store Orders, Subscriptions MRR/Payments, Coupons, Refunds & Top Merch Products
 */
router.get('/commerce', action(async (req, res) => {
  const { windowKey, days, currentStart } = parseAnalyticsWindow(req.query.window);
  const currentCreatedMatch = currentStart ? { createdAt: { $gte: currentStart } } : {};

  const [
    orderStatusesAgg,
    paidOrdersWindowAgg,
    paidOrdersLifetimeAgg,
    subPaymentsAgg,
    activeMrrAgg,
    couponsList,
    couponOrdersAgg,
    topProductsAgg,
    dailyOrderRevAgg,
    dailySubRevAgg,
  ] = await Promise.all([
    Order.aggregate([
      { $match: currentCreatedMatch },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          amount: { $sum: '$totalAmount' },
        },
      },
    ]),
    Order.aggregate([
      { $match: { status: { $in: PAID_ORDER_STATUSES }, ...currentCreatedMatch } },
      {
        $group: {
          _id: null,
          revenue: { $sum: '$totalAmount' },
          orders: { $sum: 1 },
          discountCents: { $sum: { $ifNull: ['$discountCents', 0] } },
          shippingCents: { $sum: { $ifNull: ['$shippingCents', 0] } },
          taxCents: { $sum: { $ifNull: ['$taxCents', 0] } },
        },
      },
    ]),
    Order.aggregate([
      { $match: { status: { $in: PAID_ORDER_STATUSES } } },
      { $group: { _id: null, revenue: { $sum: '$totalAmount' }, orders: { $sum: 1 } } },
    ]),
    Payment.aggregate([
      { $match: { type: 'subscription', status: 'succeeded', refundStatus: { $ne: 'succeeded' }, ...currentCreatedMatch } },
      { $group: { _id: null, revenue: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),
    UserSubscription.aggregate([
      { $match: { status: 'active' } },
      {
        $lookup: {
          from: Subscription.collection.name,
          localField: 'subscriptionId',
          foreignField: '_id',
          as: 'plan',
        },
      },
      { $unwind: { path: '$plan', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: null,
          activeSubscribers: { $sum: 1 },
          mrr: {
            $sum: {
              $divide: [
                { $ifNull: ['$plan.price', 0] },
                { $max: [{ $ifNull: ['$plan.durationMonths', 1] }, 1] },
              ],
            },
          },
        },
      },
    ]),
    Coupon.find()
      .select('code discountType discountValue usedCount usageLimit isActive expiresAt')
      .sort({ usedCount: -1 })
      .limit(25)
      .lean(),
    Order.aggregate([
      { $match: { status: { $in: PAID_ORDER_STATUSES }, couponCode: { $nin: [null, ''] }, ...currentCreatedMatch } },
      {
        $group: {
          _id: { $toUpper: '$couponCode' },
          ordersCount: { $sum: 1 },
          discountDollars: { $sum: { $divide: [{ $ifNull: ['$discountCents', 0] }, 100] } },
          grossRevenue: { $sum: '$totalAmount' },
        },
      },
      { $sort: { ordersCount: -1 } },
    ]),
    Order.aggregate([
      { $match: { status: { $in: PAID_ORDER_STATUSES }, ...currentCreatedMatch } },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.product',
          title: { $first: '$items.title' },
          unitsSold: { $sum: '$items.quantity' },
          revenueDollars: {
            $sum: {
              $divide: [
                { $multiply: [{ $ifNull: ['$items.unitPriceCents', 0] }, '$items.quantity'] },
                100,
              ],
            },
          },
        },
      },
      { $sort: { revenueDollars: -1, unitsSold: -1 } },
      { $limit: 10 },
    ]),
    Order.aggregate([
      {
        $match: {
          status: { $in: PAID_ORDER_STATUSES },
          createdAt: { $gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          revenue: { $sum: '$totalAmount' },
          orders: { $sum: 1 },
        },
      },
    ]),
    Payment.aggregate([
      {
        $match: {
          type: 'subscription',
          status: 'succeeded',
          refundStatus: { $ne: 'succeeded' },
          createdAt: { $gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          revenue: { $sum: '$amount' },
        },
      },
    ]),
  ]);

  const winMerch = paidOrdersWindowAgg[0] || { revenue: 0, orders: 0, discountCents: 0, shippingCents: 0, taxCents: 0 };
  const lifeMerch = paidOrdersLifetimeAgg[0] || { revenue: 0, orders: 0 };
  const subPaid = subPaymentsAgg[0] || { revenue: 0, count: 0 };
  const mrrStats = activeMrrAgg[0] || { activeSubscribers: 0, mrr: 0 };

  const statusMap = new Map(orderStatusesAgg.map((s) => [s._id, s]));
  const totalWindowAllStatuses = orderStatusesAgg.reduce((s, r) => s + r.count, 0);
  const refundedCount = statusMap.get('refunded')?.count || 0;
  const cancelledCount = statusMap.get('cancelled')?.count || 0;

  // Revenue mix uses real collected subscription payments when available, else estimated active MRR vs store window revenue
  const subMetricForMix = subPaid.revenue > 0 ? subPaid.revenue : mrrStats.mrr;
  const merchMetricForMix = winMerch.revenue;
  const totalMix = subMetricForMix + merchMetricForMix;

  const couponOrderMap = new Map(couponOrdersAgg.map((c) => [c._id, c]));
  const coupons = couponsList.map((c) => {
    const winStats = couponOrderMap.get(String(c.code || '').toUpperCase());
    return {
      _id: c._id,
      code: c.code,
      discountType: c.discountType,
      discountValue: c.discountValue,
      usedCount: c.usedCount || 0,
      usageLimit: c.usageLimit || 0,
      isActive: Boolean(c.isActive),
      windowOrders: winStats?.ordersCount || 0,
      windowDiscountDollars: Number((winStats?.discountDollars || 0).toFixed(2)),
    };
  });

  const ordRevMap = new Map(dailyOrderRevAgg.map((d) => [d._id, d]));
  const subRevMap = new Map(dailySubRevAgg.map((d) => [d._id, d.revenue]));
  const dailyRevenue = buildContinuousDates(days).map(({ date, label }) => {
    const merch = Number((ordRevMap.get(date)?.revenue || 0).toFixed(2));
    const subscription = Number((subRevMap.get(date) || 0).toFixed(2));
    return {
      date,
      label,
      merch,
      subscription,
      total: Number((merch + subscription).toFixed(2)),
      orders: ordRevMap.get(date)?.orders || 0,
    };
  });

  res.json({
    data: {
      window: windowKey,
      summary: {
        merchRevenueWindow: Number((winMerch.revenue || 0).toFixed(2)),
        merchRevenueLifetime: Number((lifeMerch.revenue || 0).toFixed(2)),
        paidOrdersWindow: winMerch.orders || 0,
        paidOrdersLifetime: lifeMerch.orders || 0,
        aovWindow: winMerch.orders > 0 ? Number((winMerch.revenue / winMerch.orders).toFixed(2)) : null,
        totalDiscountDollars: Number(((winMerch.discountCents || 0) / 100).toFixed(2)),
        totalCouponRedemptions: couponsList.reduce((s, c) => s + (c.usedCount || 0), 0),
        activeSubscribers: mrrStats.activeSubscribers || 0,
        estimatedMrr: Number((mrrStats.mrr || 0).toFixed(2)),
        collectedSubscriptionRevenue: Number((subPaid.revenue || 0).toFixed(2)),
        refundedOrders: refundedCount,
        cancelledOrders: cancelledCount,
        refundRatePercent:
          totalWindowAllStatuses > 0 ? Number(((refundedCount / totalWindowAllStatuses) * 100).toFixed(1)) : null,
      },
      revenueMix: {
        hasData: totalMix > 0,
        subscriptionBasis: subPaid.revenue > 0 ? 'collected' : 'mrr',
        subscriptionAmount: Number(subMetricForMix.toFixed(2)),
        merchAmount: Number(merchMetricForMix.toFixed(2)),
        subscriptionPercent: totalMix > 0 ? Number(((subMetricForMix / totalMix) * 100).toFixed(1)) : 0,
        merchPercent: totalMix > 0 ? Number(((merchMetricForMix / totalMix) * 100).toFixed(1)) : 0,
      },
      orderStatuses: ['pending', 'paid', 'shipped', 'delivered', 'cancelled', 'refunded'].map((st) => ({
        status: st,
        count: statusMap.get(st)?.count || 0,
        amount: Number((statusMap.get(st)?.amount || 0).toFixed(2)),
      })),
      coupons,
      topProducts: topProductsAgg.map((p) => ({
        productId: p._id,
        title: p.title || 'Store Product',
        unitsSold: p.unitsSold,
        revenue: Number((p.revenueDollars || 0).toFixed(2)),
      })),
      dailyRevenue,
    },
  });
}));

/**
 * GET /api/v1/admin/analytics/radio?window=...
 */
router.get('/radio', action(async (req, res) => {
  const { windowKey, days, currentStart } = parseAnalyticsWindow(req.query.window || '28d');
  const now = new Date();
  const trendDays = Math.min(days || 30, 30);
  const trendStart = new Date(Date.now() - trendDays * 24 * 60 * 60 * 1000);

  const [stations, liveCountsAgg, windowRadioAgg, uniqueRadioUsers, dailyRadioAgg] = await Promise.all([
    RadioStation.find().sort({ order: 1, createdAt: 1 }).lean(),
    RadioListener.aggregate([
      { $match: { expiresAt: { $gt: now } } },
      { $group: { _id: '$stationId', count: { $sum: 1 } } },
    ]),
    AnalyticsEvent.aggregate([
      {
        $match: {
          stationId: { $ne: null },
          eventType: { $in: ['radio_tune', 'radio_heartbeat'] },
          ...(currentStart ? { createdAt: { $gte: currentStart } } : {}),
        },
      },
      {
        $group: {
          _id: '$stationId',
          tunesWindow: { $sum: { $cond: [{ $eq: ['$eventType', 'radio_tune'] }, 1, 0] } },
          listeningSeconds: { $sum: { $cond: [{ $eq: ['$eventType', 'radio_heartbeat'] }, '$seconds', 0] } },
          uniqueListeners: { $addToSet: '$userId' },
        },
      },
    ]),
    AnalyticsEvent.distinct('userId', {
      stationId: { $ne: null },
      userId: { $ne: null },
      eventType: { $in: ['radio_tune', 'radio_heartbeat'] },
      ...(currentStart ? { createdAt: { $gte: currentStart } } : {}),
    }),
    AnalyticsEvent.aggregate([
      {
        $match: {
          stationId: { $ne: null },
          eventType: { $in: ['radio_tune', 'radio_heartbeat'] },
          createdAt: { $gte: trendStart },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          tunes: { $sum: { $cond: [{ $eq: ['$eventType', 'radio_tune'] }, 1, 0] } },
          listeningSeconds: { $sum: { $cond: [{ $eq: ['$eventType', 'radio_heartbeat'] }, '$seconds', 0] } },
        },
      },
    ]),
  ]);

  const liveMap = new Map(liveCountsAgg.map((r) => [String(r._id), r.count || 0]));
  const windowMap = new Map(windowRadioAgg.map((r) => [String(r._id), r]));

  const totalLiveNow = stations.reduce((s, st) => s + (liveMap.get(String(st._id)) || 0), 0);
  const totalTunesWindow = stations.reduce(
    (s, st) => s + (windowMap.get(String(st._id))?.tunesWindow || 0),
    0
  );
  const totalTunesAllTime = stations.reduce((s, st) => s + (st.tuneCount || 0), 0);
  const totalListeningSeconds = stations.reduce(
    (s, st) => s + (windowMap.get(String(st._id))?.listeningSeconds || 0),
    0
  );

  const shareBaseTunes = totalTunesWindow > 0 ? totalTunesWindow : totalTunesAllTime;

  const stationRows = stations
    .map((st) => {
      const idStr = String(st._id);
      const liveNow = liveMap.get(idStr) || 0;
      const winStats = windowMap.get(idStr);
      const tunesWindow = winStats?.tunesWindow || 0;
      const listeningSec = Math.round(winStats?.listeningSeconds || 0);
      const uniqueCount = Array.isArray(winStats?.uniqueListeners)
        ? winStats.uniqueListeners.filter(Boolean).length
        : 0;
      const tunesForShare = totalTunesWindow > 0 ? tunesWindow : st.tuneCount || 0;
      const resolvedMode =
        st.playbackMode === 'stream' && st.streamUrl
          ? 'stream'
          : st.playbackMode === 'catalog'
          ? 'catalog'
          : st.streamUrl
          ? 'stream'
          : 'catalog';

      return {
        _id: st._id,
        name: st.name,
        frequency: st.frequency,
        genre: st.genre,
        badge: st.badge,
        color: st.color,
        coverImage: st.coverImage,
        isActive: st.isActive,
        isPremium: Boolean(st.isPremium),
        resolvedMode,
        isLiveStream: resolvedMode === 'stream',
        displayedListeners: st.listeners || '',
        trackCount: Array.isArray(st.curatedMediaIds) ? st.curatedMediaIds.length : 0,
        liveListenersNow: liveNow,
        tunesWindow,
        totalTunesAllTime: st.tuneCount || 0,
        uniqueListeners: uniqueCount,
        listeningSeconds: listeningSec,
        listeningHours: Number((listeningSec / 3600).toFixed(2)),
        shareOfLivePercent:
          totalLiveNow > 0 ? Number(((liveNow / totalLiveNow) * 100).toFixed(1)) : 0,
        shareOfTunesPercent:
          shareBaseTunes > 0 ? Number(((tunesForShare / shareBaseTunes) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => {
      if (b.liveListenersNow !== a.liveListenersNow) return b.liveListenersNow - a.liveListenersNow;
      if (b.tunesWindow !== a.tunesWindow) return b.tunesWindow - a.tunesWindow;
      return b.totalTunesAllTime - a.totalTunesAllTime;
    });

  const mostPopularStation =
    [...stationRows].sort((a, b) => {
      if (b.tunesWindow !== a.tunesWindow) return b.tunesWindow - a.tunesWindow;
      if (b.listeningSeconds !== a.listeningSeconds) return b.listeningSeconds - a.listeningSeconds;
      return b.totalTunesAllTime - a.totalTunesAllTime;
    })[0] || null;

  const topLiveStation =
    stationRows.find((s) => s.liveListenersNow > 0) || null;

  const dailyMap = new Map(dailyRadioAgg.map((d) => [d._id, d]));
  const dailyTrend = buildContinuousDates(trendDays).map(({ date, label }) => ({
    date,
    label,
    tunes: dailyMap.get(date)?.tunes || 0,
    listeningMinutes: Math.round((dailyMap.get(date)?.listeningSeconds || 0) / 60),
    listeningSeconds: Math.round(dailyMap.get(date)?.listeningSeconds || 0),
  }));

  res.json({
    data: {
      window: windowKey,
      summary: {
        totalStations: stations.length,
        activeStations: stations.filter((s) => s.isActive).length,
        liveListenersNow: totalLiveNow,
        totalTunesWindow,
        totalTunesAllTime,
        uniqueListenersWindow: uniqueRadioUsers.length,
        listeningSecondsWindow: Math.round(totalListeningSeconds),
        listeningHoursWindow: Number((totalListeningSeconds / 3600).toFixed(2)),
        topLiveStation,
        mostPopularStation,
      },
      stations: stationRows,
      dailyTrend,
    },
  });
}));

/**
 * GET /api/v1/admin/analytics/export?scope=media|artists&window=...
 */
router.get('/export', action(async (req, res) => {
  const scope = req.query.scope === 'artists' ? 'artists' : 'media';
  const windowParam = req.query.window || '28d';

  let headers = [];
  let rows = [];

  if (scope === 'artists') {
    const result = await queryArtistsAnalytics({
      search: req.query.search,
      sortBy: req.query.sortBy,
      sortOrder: req.query.sortOrder,
      windowParam,
      page: 1,
      limit: 5000,
    });
    headers = [
      'Artist ID',
      'Name',
      'Followers',
      'Recent Followers',
      'Unique Listeners',
      'Catalog Size',
      'Total Views',
      'Window Streams',
      'Completion %',
      'Watch Hours',
      'Likes',
      'Dislikes',
      'Like Ratio %',
      'Shares',
      'Saves',
      'Watchlist',
      'Downloads',
      'Merch Products',
      'Merch Units',
      'Merch Revenue',
      'Engagement Score',
    ];
    rows = result.allArtists.map((a) => [
      a._id,
      a.name,
      a.followersCount,
      a.recentFollowers,
      a.uniqueListeners || 0,
      a.catalogCount,
      a.totalViews,
      a.windowStreams,
      a.completionRate === null ? 'N/A' : `${a.completionRate}%`,
      a.watchHours,
      a.totalLikes,
      a.totalDislikes || 0,
      a.likeRatio === null ? 'N/A' : `${a.likeRatio}%`,
      a.totalShares,
      a.totalSaves,
      a.totalWatchLater || 0,
      a.totalDownloads,
      a.merchProductCount || 0,
      a.merchUnitsSold || 0,
      a.merchRevenue || 0,
      a.engagementScore,
    ]);
  } else {
    const result = await queryMediaAnalytics({
      search: req.query.search,
      type: req.query.type,
      visibility: req.query.visibility,
      sortBy: req.query.sortBy,
      sortOrder: req.query.sortOrder,
      windowParam,
      page: 1,
      limit: 5000,
    });
    headers = [
      'Media ID',
      'Title',
      'Type',
      'Artist / Uploader',
      'Views',
      'Window Streams',
      'Unique Listeners',
      'Watch Hours',
      'Completion %',
      'Likes',
      'Dislikes',
      'Like Ratio %',
      'Shares',
      'Saves',
      'Downloads',
      'Synced Lyrics',
      'Duration (s)',
      'Status',
    ];
    rows = result.allItems.map((m) => [
      m._id,
      m.title,
      m.type,
      m.artistLabel,
      m.views,
      m.windowStreams,
      m.uniqueListeners,
      m.watchHours,
      m.completionRate === null ? 'N/A' : `${m.completionRate}%`,
      m.likeCount,
      m.dislikeCount,
      m.likeRatio === null ? 'N/A' : `${m.likeRatio}%`,
      m.sharesCount,
      m.favouriteCount,
      m.downloadCount,
      m.hasSyncedLyrics ? 'Yes' : 'No',
      m.duration,
      m.isPublished ? 'Live' : 'Draft',
    ]);
  }

  const csvBody = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((r) => r.map(sanitizeCsvCell).join(',')),
  ].join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${scope}_analytics_${windowParam}.csv"`);
  res.send(csvBody);
}));

export default router;
