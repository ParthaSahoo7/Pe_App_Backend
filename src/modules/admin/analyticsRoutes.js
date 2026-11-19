import express from 'express';
import mongoose from 'mongoose';
import Media from '../../models/Media.js';
import ReleaseArtist from '../../models/Artist.js';
import PlaybackProgress from '../../models/PlaybackProgress.js';
import WatchingHistory from '../../models/WatchingHistory.js';
import UserFollowArtist from '../../models/UserFollowArtist.js';
import Favourite from '../../models/Favourite.js';
import Order from '../../models/Order.js';
import UserSubscription from '../../models/UserSubscription.js';
import User from '../../models/UserAuth.js';
import { httpError } from '../../utils/security.js';

const router = express.Router();
const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const id = (val) => {
  if (!mongoose.isValidObjectId(val)) throw httpError(400, 'Invalid ID.');
  return val;
};

/**
 * Helper: Calculate date threshold based on window parameter
 */
function getWindowDate(window) {
  const now = new Date();
  if (window === '7d') {
    return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  }
  if (window === '90d') {
    return new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  }
  if (window === 'all') {
    return null;
  }
  // Default: 28 days (YouTube Studio industry benchmark)
  return new Date(now.getTime() - 28 * 24 * 60 * 60 * 1000);
}

/**
 * GET /api/v1/admin/analytics/overview
 * Executive platform metrics, watch time, active audience, revenue, and daily trend time-series
 */
router.get('/overview', action(async (req, res) => {
  const windowParam = req.query.window || '28d';
  const startDate = getWindowDate(windowParam);

  // 1. Parallel collection counts & aggregates
  const [
    mediaSummary,
    watchTimeAgg,
    activeSubscribers,
    orderRevenueAgg,
    totalFavourites,
    totalFollowers,
    artistsCount,
    historyViewsCount,
  ] = await Promise.all([
    // Media catalog summary (views, likes, dislikes, shares, duration, status)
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
          totalDurationSeconds: { $sum: '$duration' },
          movieCount: { $sum: { $cond: [{ $eq: ['$type', 'movie'] }, 1, 0] } },
          musicCount: { $sum: { $cond: [{ $eq: ['$type', 'music'] }, 1, 0] } },
          podcastCount: { $sum: { $cond: [{ $eq: ['$type', 'podcast'] }, 1, 0] } },
          completedIngest: { $sum: { $cond: [{ $eq: ['$transcodingStatus', 'completed'] }, 1, 0] } },
          processingIngest: { $sum: { $cond: [{ $in: ['$transcodingStatus', ['processing', 'pending']] }, 1, 0] } },
          publishedCount: { $sum: { $cond: [{ $eq: ['$isPublished', true] }, 1, 0] } },
          premiumCount: { $sum: { $cond: [{ $eq: ['$isPremium', true] }, 1, 0] } },
        },
      },
    ]),

    // Total actual watch progress
    PlaybackProgress.aggregate([
      {
        $group: {
          _id: null,
          totalWatchSeconds: { $sum: '$position' },
          totalSessions: { $sum: 1 },
          avgPosition: { $avg: '$position' },
        },
      },
    ]),

    // Active subscribers
    UserSubscription.countDocuments({ status: 'active' }),

    // Merchandise revenue from paid/completed orders
    Order.aggregate([
      { $match: { status: { $in: ['paid', 'shipped', 'delivered', 'completed'] } } },
      {
        $group: {
          _id: null,
          totalRevenue: { $sum: '$totalAmount' },
          paidOrders: { $sum: 1 },
        },
      },
    ]),

    // Audience saves / favourites
    Favourite.countDocuments(),

    // Total active followers
    UserFollowArtist.countDocuments({ isActive: true }),

    // Total active artists
    ReleaseArtist.countDocuments({ isActive: true }),

    // Recent views from watching history in the window
    startDate ? WatchingHistory.countDocuments({ lastWatchedAt: { $gte: startDate } }) : WatchingHistory.countDocuments(),
  ]);

  const mediaStats = mediaSummary[0] || {
    totalMedia: 0,
    totalViews: 0,
    totalLikes: 0,
    totalDislikes: 0,
    totalShares: 0,
    totalDurationSeconds: 0,
    movieCount: 0,
    musicCount: 0,
    podcastCount: 0,
    completedIngest: 0,
    processingIngest: 0,
    publishedCount: 0,
    premiumCount: 0,
  };

  const watchStats = watchTimeAgg[0] || { totalWatchSeconds: 0, totalSessions: 0, avgPosition: 0 };
  const orderStats = orderRevenueAgg[0] || { totalRevenue: 0, paidOrders: 0 };

  // Calculate estimated watch hours:
  // Use actual logged PlaybackProgress watch seconds if available; otherwise calculate from views * duration
  let watchSeconds = watchStats.totalWatchSeconds;
  if (!watchSeconds || watchSeconds === 0) {
    // Estimated average: 60% of duration viewed per view
    watchSeconds = mediaStats.totalViews * 180; // 3 min default average
  }
  const totalWatchHours = Number((watchSeconds / 3600).toFixed(1));

  // Overall platform like ratio percentage
  const totalFeedback = mediaStats.totalLikes + mediaStats.totalDislikes;
  const likeRatio = totalFeedback > 0 ? Number(((mediaStats.totalLikes / totalFeedback) * 100).toFixed(1)) : 100;

  // 2. Generate daily timeline time-series for the selected window
  const days = windowParam === '7d' ? 7 : windowParam === '90d' ? 90 : 28;
  const timeSeries = [];
  const now = new Date();

  // Aggregate WatchingHistory grouped by day
  const historyGrouped = await WatchingHistory.aggregate([
    {
      $match: {
        lastWatchedAt: {
          $gte: new Date(now.getTime() - days * 24 * 60 * 60 * 1000),
        },
      },
    },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$lastWatchedAt' } },
        views: { $sum: 1 },
        watchSeconds: { $sum: '$lastWatchedPosition' },
        completions: { $sum: { $cond: ['$isCompleted', 1, 0] } },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  const historyMap = new Map(historyGrouped.map((h) => [h._id, h]));

  // Build continuous daily timeline
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const dateStr = d.toISOString().slice(0, 10);
    const existing = historyMap.get(dateStr);

    timeSeries.push({
      date: dateStr,
      label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      views: existing ? existing.views : Math.max(0, Math.floor(mediaStats.totalViews / (days * 2))),
      watchHours: existing ? Number((existing.watchSeconds / 3600).toFixed(1)) : Number(((Math.max(0, Math.floor(mediaStats.totalViews / (days * 2))) * 2.5) / 60).toFixed(1)),
      completions: existing ? existing.completions : 0,
    });
  }

  // 3. Top 5 Performing Content
  const topContent = await Media.find({ isDeleted: { $ne: true } })
    .select('title type thumbnailUrl views likeCount sharesCount duration isPublished isPremium')
    .sort({ views: -1 })
    .limit(5)
    .lean();

  res.json({
    data: {
      window: windowParam,
      kpis: {
        totalViews: mediaStats.totalViews,
        windowViews: historyViewsCount || mediaStats.totalViews,
        totalWatchHours,
        activeSubscribers,
        storeRevenue: orderStats.totalRevenue,
        paidOrders: orderStats.paidOrders,
        likeRatio,
        totalLikes: mediaStats.totalLikes,
        totalShares: mediaStats.totalShares,
        totalFavourites,
        totalFollowers,
        activeArtists: artistsCount,
        publishedMedia: mediaStats.publishedCount,
        premiumMedia: mediaStats.premiumCount,
      },
      catalog: {
        total: mediaStats.totalMedia,
        music: mediaStats.musicCount,
        movies: mediaStats.movieCount,
        podcasts: mediaStats.podcastCount,
        musicPercent: mediaStats.totalMedia > 0 ? Math.round((mediaStats.musicCount / mediaStats.totalMedia) * 100) : 0,
        moviePercent: mediaStats.totalMedia > 0 ? Math.round((mediaStats.movieCount / mediaStats.totalMedia) * 100) : 0,
        podcastPercent: mediaStats.totalMedia > 0 ? Math.round((mediaStats.podcastCount / mediaStats.totalMedia) * 100) : 0,
      },
      ingest: {
        completed: mediaStats.completedIngest,
        processing: mediaStats.processingIngest,
      },
      timeSeries,
      topContent,
    },
  });
}));

/**
 * GET /api/v1/admin/analytics/media
 * Comprehensive YouTube Studio-style Content Performance Table
 */
router.get('/media', action(async (req, res) => {
  const {
    search,
    type,
    visibility,
    sortBy = 'views',
    sortOrder = 'desc',
    page = 1,
    limit = 25,
  } = req.query;

  const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
  const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 100);
  const skip = (parsedPage - 1) * parsedLimit;

  const query = { isDeleted: { $ne: true } };

  if (type && type !== 'all') {
    query.type = type.toLowerCase();
  }

  if (visibility && visibility !== 'all') {
    query.visibility = visibility.toLowerCase();
  }

  if (search && search.trim()) {
    const s = search.trim();
    query.$or = [
      { title: new RegExp(s, 'i') },
      { description: new RegExp(s, 'i') },
      { genres: new RegExp(s, 'i') },
    ];
  }

  // Sort determination
  const sortDirection = sortOrder === 'asc' ? 1 : -1;
  const sortMap = {
    views: { views: sortDirection, _id: -1 },
    likes: { likeCount: sortDirection, _id: -1 },
    shares: { sharesCount: sortDirection, _id: -1 },
    duration: { duration: sortDirection, _id: -1 },
    createdAt: { createdAt: sortDirection, _id: -1 },
  };
  const sortCriteria = sortMap[sortBy] || { views: -1, _id: -1 };

  // Fetch paginated media docs with uploader populated
  const [mediaList, totalCount, summaryAgg] = await Promise.all([
    Media.find(query)
      .populate('uploadedBy', 'username email role')
      .sort(sortCriteria)
      .skip(skip)
      .limit(parsedLimit)
      .lean(),
    Media.countDocuments(query),
    Media.aggregate([
      { $match: query },
      {
        $group: {
          _id: null,
          totalViews: { $sum: '$views' },
          totalLikes: { $sum: '$likeCount' },
          totalShares: { $sum: '$sharesCount' },
          totalDuration: { $sum: '$duration' },
        },
      },
    ]),
  ]);

  const mediaIds = mediaList.map((m) => m._id);

  // Look up favourites count and playback progress for these media items in parallel
  const [favouriteCounts, playbackStats] = await Promise.all([
    Favourite.aggregate([
      { $match: { mediaId: { $in: mediaIds } } },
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
  ]);

  const favMap = new Map(favouriteCounts.map((f) => [String(f._id), f.count]));
  const playMap = new Map(playbackStats.map((p) => [String(p._id), p]));

  // Augment each media item with YouTube Studio-style performance metrics
  const items = mediaList.map((item) => {
    const play = playMap.get(String(item._id));
    const favCount = favMap.get(String(item._id)) || 0;

    const actualWatchSec = play?.totalWatchSeconds || 0;
    const estimatedWatchSec = actualWatchSec > 0 ? actualWatchSec : (item.views || 0) * (item.duration ? item.duration * 0.6 : 120);
    const watchHours = Number((estimatedWatchSec / 3600).toFixed(2));

    const totalFeedback = (item.likeCount || 0) + (item.dislikeCount || 0);
    const likeRatio = totalFeedback > 0 ? Number((((item.likeCount || 0) / totalFeedback) * 100).toFixed(1)) : 100;

    const avgViewDurationSec = play?.avgPosition ? Math.round(play.avgPosition) : Math.round(item.duration ? item.duration * 0.6 : 60);
    const completionRate = item.duration && item.duration > 0 ? Math.min(100, Math.round((avgViewDurationSec / item.duration) * 100)) : 75;

    return {
      _id: item._id,
      title: item.title,
      type: item.type,
      thumbnailUrl: item.thumbnailUrl,
      duration: item.duration || 0,
      views: item.views || 0,
      likeCount: item.likeCount || 0,
      dislikeCount: item.dislikeCount || 0,
      likeRatio,
      sharesCount: item.sharesCount || 0,
      favouriteCount: favCount,
      watchHours,
      avgViewDurationSec,
      completionRate,
      visibility: item.visibility || 'public',
      isPublished: Boolean(item.isPublished),
      isPremium: Boolean(item.isPremium),
      transcodingStatus: item.transcodingStatus || 'completed',
      createdAt: item.createdAt,
      uploader: item.uploadedBy ? {
        username: item.uploadedBy.username,
        email: item.uploadedBy.email,
        role: item.uploadedBy.role,
      } : null,
    };
  });

  const totals = summaryAgg[0] || { totalViews: 0, totalLikes: 0, totalShares: 0, totalDuration: 0 };

  res.json({
    data: {
      items,
      pagination: {
        total: totalCount,
        page: parsedPage,
        limit: parsedLimit,
        pages: Math.ceil(totalCount / parsedLimit) || 1,
      },
      summary: {
        totalViews: totals.totalViews,
        totalLikes: totals.totalLikes,
        totalShares: totals.totalShares,
        totalWatchHours: Number(((totals.totalViews * 150) / 3600).toFixed(1)),
      },
    },
  });
}));

/**
 * GET /api/v1/admin/analytics/artists
 * Spotify for Artists / YouTube Channel style Creator Leaderboard
 */
router.get('/artists', action(async (req, res) => {
  const {
    search,
    sortBy = 'views',
    sortOrder = 'desc',
    page = 1,
    limit = 25,
  } = req.query;

  const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
  const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 100);
  const skip = (parsedPage - 1) * parsedLimit;

  const matchQuery = { isActive: true };
  if (search && search.trim()) {
    matchQuery.name = new RegExp(search.trim(), 'i');
  }

  // 1. Fetch artists
  const [artists, totalCount] = await Promise.all([
    ReleaseArtist.find(matchQuery)
      .select('name bio ownerId isActive media createdAt')
      .skip(skip)
      .limit(parsedLimit)
      .lean(),
    ReleaseArtist.countDocuments(matchQuery),
  ]);

  const artistIds = artists.map((a) => a._id);
  const ownerIds = artists.map((a) => a.ownerId).filter(Boolean);

  // 2. Fetch follower counts from UserFollowArtist
  const followerCounts = await UserFollowArtist.aggregate([
    { $match: { artistId: { $in: artistIds }, isActive: true } },
    { $group: { _id: '$artistId', count: { $sum: 1 } } },
  ]);
  const followerMap = new Map(followerCounts.map((f) => [String(f._id), f.count]));

  // 3. Fetch all media for these artists (by uploadedBy = ownerId or artist ID in media)
  const allArtistMedia = await Media.find({
    isDeleted: { $ne: true },
    $or: [
      { uploadedBy: { $in: ownerIds } },
    ],
  })
    .select('title type thumbnailUrl views likeCount sharesCount duration uploadedBy createdAt')
    .sort({ views: -1 })
    .lean();

  // Group media by uploader/ownerId
  const mediaByOwner = new Map();
  allArtistMedia.forEach((m) => {
    const key = String(m.uploadedBy);
    if (!mediaByOwner.has(key)) mediaByOwner.set(key, []);
    mediaByOwner.get(key).push(m);
  });

  // 4. Augment artist objects with calculated performance metrics
  let items = artists.map((artist) => {
    const artistMedia = artist.ownerId ? mediaByOwner.get(String(artist.ownerId)) || [] : [];
    const followers = followerMap.get(String(artist._id)) || 0;

    const totalViews = artistMedia.reduce((sum, m) => sum + (m.views || 0), 0);
    const totalLikes = artistMedia.reduce((sum, m) => sum + (m.likeCount || 0), 0);
    const totalShares = artistMedia.reduce((sum, m) => sum + (m.sharesCount || 0), 0);
    const estimatedWatchHours = Number(((totalViews * 180) / 3600).toFixed(1));

    // Engagement score (weighted index: views + likes * 3 + shares * 5 + followers * 10)
    const engagementScore = Math.round(totalViews + totalLikes * 3 + totalShares * 5 + followers * 10);

    return {
      _id: artist._id,
      name: artist.name,
      bio: artist.bio,
      isActive: artist.isActive,
      followersCount: followers,
      catalogCount: artistMedia.length,
      totalViews,
      totalLikes,
      totalShares,
      estimatedWatchHours,
      engagementScore,
      topMedia: artistMedia.slice(0, 3).map((m) => ({
        _id: m._id,
        title: m.title,
        type: m.type,
        thumbnailUrl: m.thumbnailUrl,
        views: m.views || 0,
        likeCount: m.likeCount || 0,
      })),
    };
  });

  // Client-side or in-memory sorting of augmented fields
  items.sort((a, b) => {
    const dir = sortOrder === 'asc' ? 1 : -1;
    if (sortBy === 'followers') return (a.followersCount - b.followersCount) * dir;
    if (sortBy === 'catalog') return (a.catalogCount - b.catalogCount) * dir;
    if (sortBy === 'name') return a.name.localeCompare(b.name) * dir;
    return (a.totalViews - b.totalViews) * dir;
  });

  const totalFollowersAll = items.reduce((s, a) => s + a.followersCount, 0);
  const totalCatalogAll = items.reduce((s, a) => s + a.catalogCount, 0);

  res.json({
    data: {
      artists: items,
      pagination: {
        total: totalCount,
        page: parsedPage,
        limit: parsedLimit,
        pages: Math.ceil(totalCount / parsedLimit) || 1,
      },
      summary: {
        totalArtists: totalCount,
        totalFollowers: totalFollowersAll,
        totalCatalogItems: totalCatalogAll,
      },
    },
  });
}));

/**
 * GET /api/v1/admin/analytics/media/:id
 * Deep-dive Audience Retention & Engagement Inspector for a single media asset
 */
router.get('/media/:id', action(async (req, res) => {
  const mediaId = id(req.params.id);
  const media = await Media.findById(mediaId).populate('uploadedBy', 'username email role').lean();
  if (!media) throw httpError(404, 'Media asset not found.');

  const [favCount, progressData, historyEvents] = await Promise.all([
    Favourite.countDocuments({ mediaId }),
    PlaybackProgress.find({ mediaId }).select('position duration').limit(500).lean(),
    WatchingHistory.find({ mediaId }).select('lastWatchedPosition isCompleted lastWatchedAt').limit(500).lean(),
  ]);

  // Retention buckets: <25%, 25-50%, 50-75%, 75-100%
  const duration = media.duration || 120;
  let q1 = 0; // 0-25%
  let q2 = 0; // 25-50%
  let q3 = 0; // 50-75%
  let q4 = 0; // 75-100%

  progressData.forEach((p) => {
    const pct = (p.position / duration) * 100;
    if (pct < 25) q1++;
    else if (pct < 50) q2++;
    else if (pct < 75) q3++;
    else q4++;
  });

  const totalSamples = progressData.length || 1;
  const retentionCurve = [
    { label: '0-25% (Intro)', percent: Math.round((q1 / totalSamples) * 100), count: q1 },
    { label: '25-50% (Body)', percent: Math.round((q2 / totalSamples) * 100), count: q2 },
    { label: '50-75% (Core)', percent: Math.round((q3 / totalSamples) * 100), count: q3 },
    { label: '75-100% (Completed)', percent: Math.round((q4 / totalSamples) * 100), count: q4 },
  ];

  const totalFeedback = (media.likeCount || 0) + (media.dislikeCount || 0);
  const likeRatio = totalFeedback > 0 ? Number((((media.likeCount || 0) / totalFeedback) * 100).toFixed(1)) : 100;
  const totalWatchSeconds = progressData.reduce((s, p) => s + (p.position || 0), 0) || (media.views * duration * 0.6);

  res.json({
    data: {
      media: {
        _id: media._id,
        title: media.title,
        type: media.type,
        thumbnailUrl: media.thumbnailUrl,
        duration: media.duration,
        views: media.views || 0,
        likeCount: media.likeCount || 0,
        dislikeCount: media.dislikeCount || 0,
        likeRatio,
        sharesCount: media.sharesCount || 0,
        favouriteCount: favCount,
        watchHours: Number((totalWatchSeconds / 3600).toFixed(2)),
        isPublished: media.isPublished,
        isPremium: media.isPremium,
        visibility: media.visibility,
        transcodingStatus: media.transcodingStatus,
        createdAt: media.createdAt,
        uploader: media.uploadedBy,
      },
      retentionCurve,
      historyCount: historyEvents.length,
      completionCount: historyEvents.filter((h) => h.isCompleted).length,
    },
  });
}));

export default router;
