import mongoose from 'mongoose';
import Album from '../../models/Album.js';
import AnalyticsEvent from '../../models/AnalyticsEvent.js';
import Download from '../../models/Download.js';
import Favourite from '../../models/Favourite.js';
import Media from '../../models/Media.js';
import Order from '../../models/Order.js';
import PlaybackProgress from '../../models/PlaybackProgress.js';
import Product from '../../models/Products.js';
import ReleaseArtist from '../../models/Artist.js';
import SavedAlbum from '../../models/SavedAlbum.js';
import UserFollowArtist from '../../models/UserFollowArtist.js';
import WatchLater from '../../models/WatchLater.js';
import WatchingHistory from '../../models/WatchingHistory.js';
import { resolveAlbumListCovers } from '../album/albumServices.js';
import { httpError } from '../../utils/security.js';
import {
  buildContinuousDates,
  calcLikeRatio,
  escapeRegex,
  parseAnalyticsWindow,
} from '../admin/analyticsHelpers.js';
import { applyAlbumTrackRetention } from '../../domain/studioProfile.js';

export const PAID_ORDER_STATUSES = ['paid', 'shipped', 'delivered', 'completed'];

/**
 * Summarize platform-wide album catalog, saves, and playback performance for Admin Overview.
 */
export async function getAlbumsAnalyticsOverview({ windowParam = '28d' } = {}) {
  const { currentStart } = parseAnalyticsWindow(windowParam);

  const [albumCounts, totalSaves, albums] = await Promise.all([
    Album.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          published: { $sum: { $cond: [{ $eq: ['$isPublished', true] }, 1, 0] } },
          pendingReview: { $sum: { $cond: [{ $eq: ['$reviewStatus', 'pending'] }, 1, 0] } },
        },
      },
    ]),
    SavedAlbum.countDocuments(),
    queryAlbumsAnalytics({
      windowParam,
      sortBy: 'views',
      sortOrder: 'desc',
      page: 1,
      limit: 5,
    }),
  ]);

  const counts = albumCounts[0] || { total: 0, published: 0, pendingReview: 0 };
  return {
    total: counts.total,
    published: counts.published,
    pendingReview: counts.pendingReview,
    totalSaves,
    totalViews: albums.summary.totalViews,
    windowStreams: albums.summary.totalWindowStreams,
    windowViews: albums.summary.totalWindowViews,
    totalWatchSeconds: albums.summary.totalWatchSeconds,
    totalWatchHours: albums.summary.totalWatchHours,
    topAlbums: albums.items,
  };
}

/**
 * Query paginated & filterable album/EP/single analytics (Admin & Studio shared).
 */
export async function queryAlbumsAnalytics({
  search = '',
  albumType = 'all',
  artistId = null,
  uploadedBy = null,
  sortBy = 'views',
  sortOrder = 'desc',
  windowParam = '28d',
  page = 1,
  limit = 20,
} = {}) {
  const { windowKey, currentStart } = parseAnalyticsWindow(windowParam);
  const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
  const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
  const sortDirection = sortOrder === 'asc' ? 1 : -1;

  const query = { isDeleted: { $ne: true } };
  if (albumType && albumType !== 'all') {
    query.albumType = String(albumType).toLowerCase();
  }
  if (artistId) {
    query.artist = artistId;
  }
  if (uploadedBy) {
    query.uploadedBy = uploadedBy;
  }
  if (search && search.trim()) {
    const rx = new RegExp(escapeRegex(search.trim()), 'i');
    query.$or = [
      { title: rx },
      { artistName: rx },
      { label: rx },
      { genres: rx },
    ];
  }

  const albumList = await Album.find(query)
    .populate('artist', 'name profilePicture')
    .sort({ releaseDate: -1, createdAt: -1 })
    .lean();

  const resolvedAlbums = await resolveAlbumListCovers(albumList);
  const albumIds = resolvedAlbums.map((a) => a._id);
  const allTrackIds = [];
  for (const alb of resolvedAlbums) {
    for (const entry of alb.tracks || []) {
      if (entry?.mediaId) allTrackIds.push(entry.mediaId);
    }
  }
  const uniqueTrackIds = [...new Set(allTrackIds.map(String))];

  const [mediaDocs, savedCounts, dlCounts, favCounts, progressStats, eventStats] =
    albumIds.length > 0
      ? await Promise.all([
          uniqueTrackIds.length
            ? Media.find({ _id: { $in: uniqueTrackIds }, isDeleted: { $ne: true } })
                .select('title thumbnailUrl views likeCount dislikeCount sharesCount duration isPublished reviewStatus')
                .lean()
            : [],
          SavedAlbum.aggregate([
            { $match: { albumId: { $in: albumIds } } },
            { $group: { _id: '$albumId', count: { $sum: 1 } } },
          ]),
          uniqueTrackIds.length
            ? Download.aggregate([
                { $match: { mediaId: { $in: uniqueTrackIds }, isActive: true } },
                { $group: { _id: '$mediaId', count: { $sum: 1 } } },
              ])
            : [],
          uniqueTrackIds.length
            ? Favourite.aggregate([
                { $match: { mediaId: { $in: uniqueTrackIds } } },
                { $group: { _id: '$mediaId', count: { $sum: 1 } } },
              ])
            : [],
          uniqueTrackIds.length
            ? PlaybackProgress.aggregate([
                { $match: { mediaId: { $in: uniqueTrackIds } } },
                { $group: { _id: '$mediaId', watchSeconds: { $sum: '$position' }, sessions: { $sum: 1 } } },
              ])
            : [],
          uniqueTrackIds.length
            ? AnalyticsEvent.aggregate([
                {
                  $match: {
                    mediaId: { $in: uniqueTrackIds.map((idStr) => new mongoose.Types.ObjectId(idStr)) },
                    ...(currentStart ? { createdAt: { $gte: currentStart } } : {}),
                  },
                },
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
              ])
            : [],
        ])
      : [[], [], [], [], [], []];

  const mediaMap = new Map(mediaDocs.map((m) => [String(m._id), m]));
  const savesMap = new Map(savedCounts.map((s) => [String(s._id), s.count]));
  const dlMap = new Map(dlCounts.map((d) => [String(d._id), d.count]));
  const favMap = new Map(favCounts.map((f) => [String(f._id), f.count]));
  const progMap = new Map(progressStats.map((p) => [String(p._id), p]));
  const evMap = new Map(eventStats.map((e) => [String(e._id), e]));

  const enriched = resolvedAlbums.map((alb) => {
    const trackEntries = alb.tracks || [];
    let totalViews = 0;
    let windowViews = 0;
    let windowStreams = 0;
    let completionsCount = 0;
    let totalLikes = 0;
    let totalDislikes = 0;
    let totalShares = alb.sharesCount || 0;
    let downloadsCount = 0;
    let favouritesCount = 0;
    let watchSec = 0;
    let fallbackThumb = '';
    const uniqueListenerSet = new Set();

    for (const entry of trackEntries) {
      const mId = String(entry.mediaId);
      const m = mediaMap.get(mId);
      if (!m) continue;
      if (!fallbackThumb && m.thumbnailUrl) fallbackThumb = m.thumbnailUrl;
      totalViews += m.views || 0;
      totalLikes += m.likeCount || 0;
      totalDislikes += m.dislikeCount || 0;
      totalShares += m.sharesCount || 0;
      downloadsCount += dlMap.get(mId) || 0;
      favouritesCount += favMap.get(mId) || 0;
      const ev = evMap.get(mId);
      const prog = progMap.get(mId);
      windowStreams += ev?.streams || 0;
      windowViews += ev?.qualifiedViews || 0;
      completionsCount += ev?.completions || 0;
      watchSec +=
        ev?.watchSeconds > 0
          ? ev.watchSeconds
          : windowKey === 'all'
          ? prog?.watchSeconds || 0
          : 0;
      for (const uid of ev?.uniqueListeners || []) {
        if (uid) uniqueListenerSet.add(String(uid));
      }
    }

    const savesCount = savesMap.get(String(alb._id)) || 0;
    const watchHours = Number((watchSec / 3600).toFixed(2));
    const completionRate =
      windowStreams > 0 ? Math.min(100, Math.round((completionsCount / windowStreams) * 100)) : null;

    return {
      _id: alb._id,
      title: alb.title,
      albumType: alb.albumType || 'album',
      coverUrl: alb.coverUrl || fallbackThumb || '',
      artistId: alb.artist?._id || alb.artist || null,
      artistLabel: alb.artistName || alb.artist?.name || 'Artist',
      genres: alb.genres || [],
      label: alb.label || '',
      releaseDate: alb.releaseDate || alb.createdAt,
      trackCount: alb.trackCount || trackEntries.length,
      totalDuration: alb.totalDuration || 0,
      isPublished: Boolean(alb.isPublished),
      isPremium: Boolean(alb.isPremium),
      downloadEnabled: alb.downloadEnabled !== false,
      reviewStatus: alb.reviewStatus || 'draft',
      visibility: alb.visibility || 'private',
      savesCount,
      totalViews,
      windowViews,
      windowStreams,
      uniqueListeners: uniqueListenerSet.size,
      watchSeconds: Math.round(watchSec),
      watchHours,
      completionsCount,
      completionRate,
      likeCount: totalLikes,
      dislikeCount: totalDislikes,
      likeRatio: calcLikeRatio(totalLikes, totalDislikes),
      sharesCount: totalShares,
      favouritesCount,
      downloadsCount,
      createdAt: alb.createdAt,
    };
  });

  enriched.sort((a, b) => {
    if (sortBy === 'streams') return (a.windowStreams - b.windowStreams) * sortDirection;
    if (sortBy === 'saves') return (a.savesCount - b.savesCount) * sortDirection;
    if (sortBy === 'watchHours') return (a.watchHours - b.watchHours) * sortDirection;
    if (sortBy === 'downloads') return (a.downloadsCount - b.downloadsCount) * sortDirection;
    if (sortBy === 'trackCount') return (a.trackCount - b.trackCount) * sortDirection;
    if (sortBy === 'releaseDate') {
      return (new Date(a.releaseDate) - new Date(b.releaseDate)) * sortDirection;
    }
    return (a.totalViews - b.totalViews) * sortDirection;
  });

  const totalCount = enriched.length;
  const skip = (parsedPage - 1) * parsedLimit;
  const items = enriched.slice(skip, skip + parsedLimit);

  const summary = enriched.reduce(
    (acc, a) => {
      acc.totalViews += a.totalViews;
      acc.totalWindowViews += a.windowViews;
      acc.totalWindowStreams += a.windowStreams;
      acc.totalSaves += a.savesCount;
      acc.totalDownloads += a.downloadsCount;
      acc.totalWatchSeconds += a.watchSeconds;
      acc.totalLikes += a.likeCount;
      acc.totalShares += a.sharesCount;
      return acc;
    },
    {
      totalAlbums: totalCount,
      totalViews: 0,
      totalWindowViews: 0,
      totalWindowStreams: 0,
      totalSaves: 0,
      totalDownloads: 0,
      totalWatchSeconds: 0,
      totalWatchHours: 0,
      totalLikes: 0,
      totalShares: 0,
    }
  );
  summary.totalWatchHours = Number((summary.totalWatchSeconds / 3600).toFixed(1));

  return {
    window: windowKey,
    allAlbums: enriched,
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
 * Single album/EP/single deep-dive analytics including 14-day pulse & track-by-track drop-off.
 */
export async function getAlbumAnalyticsDetail({
  albumId,
  windowParam = '28d',
  restrictToUserId = null,
} = {}) {
  const { windowKey, days, currentStart } = parseAnalyticsWindow(windowParam);
  const albumFilter = { _id: albumId, isDeleted: { $ne: true } };
  if (restrictToUserId) {
    const ownedArtist = await ReleaseArtist.findOne({ ownerId: restrictToUserId }).select('_id').lean();
    albumFilter.$or = [
      { uploadedBy: restrictToUserId },
      ...(ownedArtist ? [{ artist: ownedArtist._id }] : []),
    ];
  }

  const album = await Album.findOne(albumFilter)
    .populate('artist', 'name profilePicture')
    .lean();
  if (!album) throw httpError(404, 'Album not found.');

  const [resolvedAlbum] = await resolveAlbumListCovers([album]);
  const trackEntries = [...(resolvedAlbum.tracks || [])].sort(
    (a, b) => (a.discNumber || 1) - (b.discNumber || 1) || (a.trackNumber || 1) - (b.trackNumber || 1)
  );
  const trackIds = trackEntries.map((t) => t.mediaId).filter(Boolean);
  const trendDays = Math.min(days || 14, 30);
  const trendStart = new Date(Date.now() - trendDays * 24 * 60 * 60 * 1000);
  const productIds = Array.isArray(resolvedAlbum.relatedProductIds)
    ? resolvedAlbum.relatedProductIds
    : [];

  const [
    mediaDocs,
    savesCount,
    dlAgg,
    favAgg,
    progAgg,
    evAgg,
    trendAgg,
    relatedProducts,
    merchOrderAgg,
  ] = await Promise.all([
    trackIds.length
      ? Media.find({ _id: { $in: trackIds }, isDeleted: { $ne: true } })
          .select('title thumbnailUrl duration views likeCount dislikeCount sharesCount reviewStatus isPublished isPremium')
          .lean()
      : [],
    SavedAlbum.countDocuments({ albumId: resolvedAlbum._id }),
    trackIds.length
      ? Download.aggregate([
          { $match: { mediaId: { $in: trackIds }, isActive: true } },
          { $group: { _id: '$mediaId', count: { $sum: 1 } } },
        ])
      : [],
    trackIds.length
      ? Favourite.aggregate([
          { $match: { mediaId: { $in: trackIds } } },
          { $group: { _id: '$mediaId', count: { $sum: 1 } } },
        ])
      : [],
    trackIds.length
      ? PlaybackProgress.aggregate([
          { $match: { mediaId: { $in: trackIds } } },
          { $group: { _id: '$mediaId', watchSeconds: { $sum: '$position' }, sessions: { $sum: 1 } } },
        ])
      : [],
    trackIds.length
      ? AnalyticsEvent.aggregate([
          {
            $match: {
              mediaId: { $in: trackIds },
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
              uniqueListeners: { $addToSet: '$userId' },
            },
          },
        ])
      : [],
    trackIds.length
      ? AnalyticsEvent.aggregate([
          { $match: { mediaId: { $in: trackIds }, createdAt: { $gte: trendStart } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
              streams: { $sum: { $cond: [{ $eq: ['$eventType', 'play_start'] }, 1, 0] } },
              views: { $sum: { $cond: [{ $eq: ['$eventType', 'view_qualified'] }, 1, 0] } },
              watchSeconds: { $sum: { $cond: [{ $eq: ['$eventType', 'watch_time'] }, '$seconds', 0] } },
              downloads: { $sum: { $cond: [{ $eq: ['$eventType', 'download'] }, 1, 0] } },
            },
          },
        ])
      : [],
    productIds.length
      ? Product.find({ _id: { $in: productIds } })
          .select('name category price stock images isActive')
          .lean()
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
              revenueCents: {
                $sum: { $multiply: [{ $ifNull: ['$items.unitPriceCents', 0] }, '$items.quantity'] },
              },
              orderIds: { $addToSet: '$_id' },
            },
          },
        ])
      : [],
  ]);

  const mediaMap = new Map(mediaDocs.map((m) => [String(m._id), m]));
  const dlMap = new Map(dlAgg.map((x) => [String(x._id), x.count]));
  const favMap = new Map(favAgg.map((x) => [String(x._id), x.count]));
  const progMap = new Map(progAgg.map((x) => [String(x._id), x]));
  const evMap = new Map(evAgg.map((x) => [String(x._id), x]));
  const merchMap = new Map(merchOrderAgg.map((x) => [String(x._id), x]));

  const uniqueListenerSet = new Set();
  let totalViews = 0;
  let windowViews = 0;
  let windowStreams = 0;
  let completionsCount = 0;
  let totalLikes = 0;
  let totalDislikes = 0;
  let totalShares = resolvedAlbum.sharesCount || 0;
  let downloadsCount = 0;
  let favouritesCount = 0;
  let totalWatchSeconds = 0;

  const rawTrackRows = trackEntries
    .map((entry, idx) => {
      const mId = String(entry.mediaId);
      const m = mediaMap.get(mId);
      if (!m) return null;
      const ev = evMap.get(mId);
      const prog = progMap.get(mId);
      const streams = ev?.streams || 0;
      const qViews = ev?.qualifiedViews || 0;
      const completions = ev?.completions || 0;
      const wSec = Math.round(
        ev?.watchSeconds > 0 ? ev.watchSeconds : windowKey === 'all' ? prog?.watchSeconds || 0 : 0
      );
      const dls = dlMap.get(mId) || 0;
      const favs = favMap.get(mId) || 0;
      const uListeners = (ev?.uniqueListeners || []).filter(Boolean).length;

      for (const uid of ev?.uniqueListeners || []) {
        if (uid) uniqueListenerSet.add(String(uid));
      }

      totalViews += m.views || 0;
      windowViews += qViews;
      windowStreams += streams;
      completionsCount += completions;
      totalLikes += m.likeCount || 0;
      totalDislikes += m.dislikeCount || 0;
      totalShares += m.sharesCount || 0;
      downloadsCount += dls;
      favouritesCount += favs;
      totalWatchSeconds += wSec;

      return {
        _id: m._id,
        discNumber: entry.discNumber || 1,
        trackNumber: entry.trackNumber || idx + 1,
        title: m.title,
        thumbnailUrl: m.thumbnailUrl || resolvedAlbum.coverUrl || '',
        duration: m.duration || 0,
        views: m.views || 0,
        windowViews: qViews,
        windowStreams: streams,
        uniqueListeners: uListeners,
        watchSeconds: wSec,
        watchHours: Number((wSec / 3600).toFixed(2)),
        completionRate: streams > 0 ? Math.min(100, Math.round((completions / streams) * 100)) : null,
        likeCount: m.likeCount || 0,
        dislikeCount: m.dislikeCount || 0,
        likeRatio: calcLikeRatio(m.likeCount || 0, m.dislikeCount || 0),
        favouriteCount: favs,
        downloadCount: dls,
        isPublished: Boolean(m.isPublished),
      };
    })
    .filter(Boolean);

  const tracks = applyAlbumTrackRetention(rawTrackRows);

  const trendMap = new Map(trendAgg.map((t) => [t._id, t]));
  const dailyTrend = buildContinuousDates(trendDays).map(({ date, label }) => ({
    date,
    label,
    streams: trendMap.get(date)?.streams || 0,
    views: trendMap.get(date)?.views || 0,
    watchSeconds: Math.round(trendMap.get(date)?.watchSeconds || 0),
    downloads: trendMap.get(date)?.downloads || 0,
  }));

  const merchandise = relatedProducts.map((p) => {
    const ms = merchMap.get(String(p._id));
    return {
      _id: p._id,
      name: p.name,
      category: p.category,
      price: p.price,
      stock: p.stock,
      unitsSold: ms?.unitsSold || 0,
      ordersCount: ms?.orderIds?.length || 0,
      revenue: Number(((ms?.revenueCents || 0) / 100).toFixed(2)),
    };
  });

  return {
    window: windowKey,
    album: {
      _id: resolvedAlbum._id,
      title: resolvedAlbum.title,
      albumType: resolvedAlbum.albumType || 'album',
      coverUrl: resolvedAlbum.coverUrl || tracks[0]?.thumbnailUrl || '',
      artistName: resolvedAlbum.artistName || resolvedAlbum.artist?.name || 'Artist',
      artist: resolvedAlbum.artist || null,
      releaseDate: resolvedAlbum.releaseDate || resolvedAlbum.createdAt,
      label: resolvedAlbum.label || '',
      genres: resolvedAlbum.genres || [],
      trackCount: tracks.length || resolvedAlbum.trackCount || 0,
      totalDuration: resolvedAlbum.totalDuration || 0,
      isPublished: Boolean(resolvedAlbum.isPublished),
      isPremium: Boolean(resolvedAlbum.isPremium),
      downloadEnabled: resolvedAlbum.downloadEnabled !== false,
      reviewStatus: resolvedAlbum.reviewStatus || 'draft',
      savesCount,
      totalViews,
      windowViews,
      windowStreams,
      uniqueListeners: uniqueListenerSet.size,
      watchSeconds: Math.round(totalWatchSeconds),
      watchHours: Number((totalWatchSeconds / 3600).toFixed(2)),
      completionsCount,
      completionRate:
        windowStreams > 0 ? Math.min(100, Math.round((completionsCount / windowStreams) * 100)) : null,
      totalLikes,
      totalDislikes,
      likeRatio: calcLikeRatio(totalLikes, totalDislikes),
      sharesCount: totalShares,
      favouritesCount,
      downloadsCount,
    },
    tracks,
    dailyTrend,
    merchandise,
  };
}

/**
 * Full creator/artist analytics report shared by Admin Artist Deep-Dive & Artist Studio Analytics.
 */
export async function getArtistFullAnalytics({
  artistId,
  windowParam = '28d',
  fallbackUploadedBy = null,
} = {}) {
  const { windowKey, days, currentStart } = parseAnalyticsWindow(windowParam);
  const artist = artistId
    ? await ReleaseArtist.findById(artistId)
        .populate('ownerId', 'username firstName lastName email')
        .lean()
    : null;
  if (artistId && !artist) throw httpError(404, 'Artist not found.');

  const ownerObj = artist?.ownerId && typeof artist.ownerId === 'object' ? artist.ownerId : null;
  const ownerObjectId = ownerObj?._id || artist?.ownerId || fallbackUploadedBy || null;

  const mediaMatch = {
    isDeleted: { $ne: true },
    $or: [
      ...(artistId ? [{ artist: artistId }] : []),
      ...(ownerObjectId ? [{ uploadedBy: ownerObjectId }] : []),
    ],
  };

  const trendDays = Math.min(days || 30, 30);
  const trendStart = new Date(Date.now() - trendDays * 24 * 60 * 60 * 1000);

  const [
    followersCount,
    newFollowersWindow,
    mediaItems,
    albumsQueryResult,
    artistProducts,
    followerTrendAgg,
  ] = await Promise.all([
    artistId ? UserFollowArtist.countDocuments({ artistId, isActive: true }) : 0,
    artistId
      ? currentStart
        ? UserFollowArtist.countDocuments({ artistId, isActive: true, followedAt: { $gte: currentStart } })
        : UserFollowArtist.countDocuments({ artistId, isActive: true })
      : 0,
    mediaMatch.$or.length > 0
      ? Media.find(mediaMatch)
          .select('title type thumbnailUrl views likeCount dislikeCount sharesCount duration isPublished visibility downloadEnabled isPremium genres reviewStatus transcodingStatus createdAt')
          .sort({ views: -1 })
          .lean()
      : [],
    queryAlbumsAnalytics({
      ...(artistId ? { artistId } : { uploadedBy: ownerObjectId }),
      windowParam,
      sortBy: 'views',
      sortOrder: 'desc',
      page: 1,
      limit: 100,
    }),
    artistId
      ? Product.find({ artist: artistId })
          .select('name category price stock images isActive createdAt')
          .sort({ createdAt: -1 })
          .lean()
      : [],
    artistId
      ? UserFollowArtist.aggregate([
          { $match: { artistId, isActive: true, followedAt: { $gte: trendStart } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$followedAt' } },
              count: { $sum: 1 },
            },
          },
        ])
      : [],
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
              revenueCents: {
                $sum: { $multiply: [{ $ifNull: ['$items.unitPriceCents', 0] }, '$items.quantity'] },
              },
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
  const albumsSummary = albumsQueryResult.summary || {};
  const albums = albumsQueryResult.items || [];

  const breakdownByType = {
    music: { count: 0, views: 0, streams: 0, likes: 0, shares: 0, watchSeconds: 0, watchHours: 0 },
    movie: { count: 0, views: 0, streams: 0, likes: 0, shares: 0, watchSeconds: 0, watchHours: 0 },
    podcast: { count: 0, views: 0, streams: 0, likes: 0, shares: 0, watchSeconds: 0, watchHours: 0 },
    albums: {
      count: albumsSummary.totalAlbums || 0,
      views: albumsSummary.totalViews || 0,
      streams: albumsSummary.totalWindowStreams || 0,
      saves: albumsSummary.totalSaves || 0,
      watchSeconds: albumsSummary.totalWatchSeconds || 0,
      watchHours: albumsSummary.totalWatchHours || 0,
    },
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
    const wSec = Math.round(
      ev?.watchSeconds > 0 ? ev.watchSeconds : windowKey === 'all' ? progSec : 0
    );
    const wHours = Number((wSec / 3600).toFixed(2));
    const streams = ev?.streams || 0;
    const qViews = ev?.qualifiedViews || 0;
    const comps = ev?.completions || 0;
    const saves = favMap.get(mKey) || 0;
    const wl = wlMap.get(mKey) || 0;
    const dls = dlMap.get(mKey) || 0;
    const uListeners = Array.isArray(ev?.uniqueListeners)
      ? ev.uniqueListeners.filter(Boolean).length
      : 0;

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

  for (const key of ['music', 'movie', 'podcast']) {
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

  return {
    window: windowKey,
    artist: {
      _id: artist?._id || null,
      name: artist?.name || 'Creator Studio',
      bio: artist?.bio || '',
      profilePicture: artist?.profilePicture || '',
      genres: artist?.genres || [],
      isActive: artist ? artist.isActive : true,
      createdAt: artist?.createdAt || null,
      socialLinks: artist?.socialLinks || {},
      tourDatesCount: Array.isArray(artist?.tourDates) ? artist.tourDates.length : 0,
      communityPostsCount: Array.isArray(artist?.communityPosts) ? artist.communityPosts.length : 0,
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
      albumsCount: albums.length,
      totalAlbumSaves: albumsSummary.totalSaves || 0,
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
    albums,
    catalog: detailedCatalog,
    merchandise: detailedMerch,
    dailyTrend,
  };
}

/**
 * Single media deep-dive analytics (retention curve, 14-day stream pulse, reactions, downloads).
 */
export async function getMediaAnalyticsDetail({ mediaId, restrictToUserId = null } = {}) {
  const query = { _id: mediaId, isDeleted: { $ne: true } };
  if (restrictToUserId) {
    query.uploadedBy = restrictToUserId;
  }

  const media = await Media.findOne(query)
    .populate('artist', 'name')
    .populate('uploadedBy', 'username email role')
    .lean();
  if (!media) throw httpError(404, 'Media asset not found.');

  const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const [favCount, dlCount, progressData, historySummary, eventSummary, dailyEvents] =
    await Promise.all([
      Favourite.countDocuments({ mediaId: media._id }),
      Download.countDocuments({ mediaId: media._id, isActive: true }),
      PlaybackProgress.find({ mediaId: media._id }).select('position duration userId').lean(),
      WatchingHistory.aggregate([
        { $match: { mediaId: media._id } },
        {
          $group: {
            _id: null,
            totalHistory: { $sum: 1 },
            completions: { $sum: { $cond: ['$isCompleted', 1, 0] } },
          },
        },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { mediaId: media._id } },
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
        { $match: { mediaId: media._id, createdAt: { $gte: fourteenDaysAgo } } },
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

  const ev = eventSummary[0] || {
    streams: 0,
    qualifiedViews: 0,
    completions: 0,
    watchSeconds: 0,
    uniqueListeners: [],
  };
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

  return {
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
  };
}
