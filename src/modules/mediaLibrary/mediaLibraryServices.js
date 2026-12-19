import Preferences from '../../models/ExperiencePreferences.js';
import { publicMedia } from '../../domain/catalog.js';
import { createMediaGrant } from '../media/playbackService.js';
import mongoose from 'mongoose';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import Playlist from '../../models/Playlist.js';
import WatchingHistory from '../../models/WatchingHistory.js';
import Favourite from '../../models/Favourite.js';
import WatchLater from '../../models/WatchLater.js';
import Download from '../../models/Download.js';
import Media from '../../models/Media.js';
import MediaReaction from '../../models/MediaReaction.js';
import { logAnalyticsEvent } from '../analytics/eventTracker.js';
import MediaVariant from '../../models/MediaVariant.js';
import { createRequestLogger } from '../../utils/requestLogger.js';
import UserProfile from '../../models/UserProfile.js';
import UserAuth from '../../models/UserAuth.js';
import { resolvePlaylistCoverData } from '../../domain/playlistCover.js';

function buildPlaylistMediaPopulate(selectFields = 'title type thumbnailUrl duration') {
  return {
    path: 'mediaItems',
    select: `${selectFields} artist artistName uploadedBy`,
    match: { isDeleted: { $ne: true } },
    populate: [
      { path: 'artist', select: 'name profilePicture bio' },
      { path: 'uploadedBy', select: 'username' },
    ],
  };
}

function withResolvedPlaylistCover(playlistDoc) {
  return resolvePlaylistCoverData(playlistDoc);
}

const createPlaylist = async (userId, { name, description, mediaItems, thumbnailUrl, visibility }) => {
  const log = createRequestLogger({ userId });
  log.info(`Creating playlist: ${name}`);

  if (mediaItems && mediaItems.length > 0) {
    const mediaExists = await Media.find({ _id: { $in: mediaItems }, isDeleted: { $ne: true } });
    if (mediaExists.length !== mediaItems.length) {
      throw new Error('One or more media items not found');
    }
  }

  const user = await UserAuth.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  const defaultVisibility = user.role === 'user' ? 'private' : 'public';

  const playlist = new Playlist({
    name,
    createdBy: userId,
    creatorType: user.role,
    description: description || '',
    thumbnailUrl: thumbnailUrl || '',
    visibility: visibility || defaultVisibility,
    mediaItems: mediaItems || [],
  });

  await playlist.save();
  log.info(`Playlist created: ${playlist._id}`);
  const populated = await (
    await playlist.populate(buildPlaylistMediaPopulate())
  ).populate('createdBy', 'username email role');
  return withResolvedPlaylistCover(populated);
};

const getUserPlaylists = async (userId, queryParams, log) => {
  log.info('Fetching user playlists');

  const user = await UserAuth.findById(userId);
  const isAdmin = user?.role === 'admin';

  const query = {
    isActive: true,
  };

  if (!isAdmin) {
    query.$or = [
      { createdBy: userId },
      {
        creatorType: { $in: ['admin', 'artist'] },
        visibility: 'public'
      }
    ];
  } else if (typeof queryParams?.creatorType === 'string' && queryParams.creatorType.trim()) {
    const allowedCreatorTypes = queryParams.creatorType
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter((item) => ['user', 'admin', 'artist'].includes(item));
    if (allowedCreatorTypes.length === 1) {
      query.creatorType = allowedCreatorTypes[0];
    } else if (allowedCreatorTypes.length > 1) {
      query.creatorType = { $in: allowedCreatorTypes };
    }
  }

  if (queryParams?.visibility) {
    query.visibility = queryParams.visibility;
  }

  const playlists = await Playlist.find(query)
    .populate(buildPlaylistMediaPopulate('title type thumbnailUrl duration streamUrl mediaUrl'))
    .populate('createdBy', 'username email role')
    .sort({ isFeatured: -1, editorialPriority: -1, createdAt: -1 }).limit(100);

  return playlists.map(withResolvedPlaylistCover);
};

const getPlaylistById = async (userId, playlistId, log) => {
  log.info(`Fetching playlist: ${playlistId}`);

  const user = await UserAuth.findById(userId);
  const isAdmin = user?.role === 'admin';

  const playlist = await Playlist.findOne({ _id: playlistId, isActive: true })
    .populate(buildPlaylistMediaPopulate('title type thumbnailUrl duration streamUrl mediaUrl isPublished transcodingStatus'))
    .populate('createdBy', 'username');

  if (!playlist) {
    throw new Error('Playlist not found');
  }

  const isOwner = playlist.createdBy?._id?.toString() === userId.toString();
  const isPublicFromAdminOrArtist = (
    ['admin', 'artist'].includes(playlist.creatorType) &&
    playlist.visibility === 'public'
  );

  if (!isAdmin && !isOwner && !isPublicFromAdminOrArtist) {
    throw new Error('Unauthorized or playlist not found');
  }

  return withResolvedPlaylistCover(playlist);
};

const updatePlaylist = async (userId, playlistId, updateData) => {
  const log = createRequestLogger({ userId });
  log.info(`Updating playlist: ${playlistId}`);

  const user = await UserAuth.findById(userId);
  const isAdmin = user?.role === 'admin';

  const playlist = await Playlist.findById(playlistId);
  if (
    !playlist ||
    (!isAdmin && playlist.createdBy.toString() !== userId.toString())
  ) {
    throw new Error('Playlist not found or unauthorized');
  }

  for (const key of ['name', 'description', 'thumbnailUrl', 'visibility']) {
    if (updateData[key] !== undefined) playlist[key] = updateData[key];
  }
  await playlist.save();
  const updated = await playlist.populate(buildPlaylistMediaPopulate());
  return withResolvedPlaylistCover(updated);
};

const addMediaToPlaylist = async (userId, playlistId, mediaId) => {
  const log = createRequestLogger({ userId });
  log.info(`Adding media ${mediaId} to playlist ${playlistId}`);

  const user = await UserAuth.findById(userId);
  const isAdmin = user?.role === 'admin';

  const playlist = await Playlist.findById(playlistId);
  if (
    !playlist ||
    (!isAdmin && playlist.createdBy.toString() !== userId.toString())
  ) {
    throw new Error('Playlist not found or unauthorized');
  }

  const media = await Media.findOne({ _id: mediaId, isDeleted: { $ne: true } });
  if (!media) {
    throw new Error('Media not found');
  }

  if (!playlist.mediaItems.some(id => id.toString() === mediaId.toString())) {
    playlist.mediaItems.push(mediaId);
    await playlist.save();
  }

  const populated = await (
    await playlist.populate(buildPlaylistMediaPopulate())
  ).populate('createdBy', 'username email role');
  return withResolvedPlaylistCover(populated);
};

const removeMediaFromPlaylist = async (userId, playlistId, mediaId) => {
  const log = createRequestLogger({ userId });
  log.info(`Removing media ${mediaId} from playlist ${playlistId}`);

  const user = await UserAuth.findById(userId);
  const isAdmin = user?.role === 'admin';

  const playlist = await Playlist.findById(playlistId);
  if (
    !playlist ||
    (!isAdmin && playlist.createdBy.toString() !== userId.toString())
  ) {
    throw new Error('Playlist not found or unauthorized');
  }

  const index = playlist.mediaItems.findIndex(
    id => id.toString() === mediaId.toString()
  );

  if (index === -1) {
    throw new Error('Media not found in playlist');
  }

  playlist.mediaItems.splice(index, 1);
  await playlist.save();

  const updated = await playlist.populate(buildPlaylistMediaPopulate());
  return withResolvedPlaylistCover(updated);
};

const deletePlaylist = async (userId, playlistId) => {
  const log = createRequestLogger({ userId });
  log.info(`Deleting playlist: ${playlistId}`);

  const user = await UserAuth.findById(userId);
  const isAdmin = user?.role === 'admin';

  const playlist = await Playlist.findById(playlistId);
  if (
    !playlist ||
    (!isAdmin && playlist.createdBy.toString() !== userId.toString())
  ) {
    throw new Error('Playlist not found or unauthorized');
  }

  playlist.isActive = false;
  await playlist.save();
  log.info(`Playlist marked inactive (deleted): ${playlistId}`);
};

const updateWatchingHistory = async (userId, mediaId, { lastWatchedPosition, isCompleted }) => {
  const log = createRequestLogger({ userId });
  log.info(`Updating watching history for media: ${mediaId}`);

  const media = await Media.findOne({ _id: mediaId, ...publicMedia() });
  if (!media) {
    throw new Error('Media not found');
  }

  if((await Preferences.findOne({userId}).lean())?.saveHistory===false)return null;
  const history = await WatchingHistory.findOneAndUpdate(
    { userId, mediaId },
    {
      lastWatchedPosition,
      isCompleted: isCompleted || false,
      lastWatchedAt: new Date(),
    },
    { upsert: true, new: true }
  );

  if (isCompleted) {
    await Media.findByIdAndUpdate(mediaId, { $inc: { views: 1 } });
  }

  return history.populate({ path: 'mediaId', select: 'title type thumbnailUrl', match: publicMedia() });
};

const getWatchingHistory = async (userId) => {
  const log = createRequestLogger({ userId });
  log.info('Fetching watching history');

  const history = await WatchingHistory.find({ userId })
    .populate({ path: 'mediaId', select: 'title type thumbnailUrl duration artist artistName', populate: { path: 'artist', select: 'name profilePicture bio' }, match: publicMedia() })
    .sort({ lastWatchedAt: -1 });

  return history;
};

const addToFavourites = async (userId, mediaId) => {
  const log = createRequestLogger({ userId });
  log.info(`Adding media ${mediaId} to favourites`);

  const media = await Media.findOne({ _id: mediaId, ...publicMedia() });
  if (!media) {
    throw new Error('Media not found');
  }

  const favourite = await Favourite.findOneAndUpdate(
    { userId, mediaId },
    { userId, mediaId },
    { upsert: true, new: true }
  );

  void logAnalyticsEvent({
    eventType: 'favourite',
    userId,
    mediaId: media._id,
    artistId: media.artist || undefined,
    mediaType: media.type,
  });

  return favourite.populate({ path: 'mediaId', select: 'title type thumbnailUrl artist artistName', populate: { path: 'artist', select: 'name profilePicture bio' }, match: publicMedia() });
};

const removeFromFavourites = async (userId, mediaId) => {
  const log = createRequestLogger({ userId });
  log.info(`Removing media ${mediaId} from favourites`);

  const favourite = await Favourite.findOneAndDelete({ userId, mediaId });
  if (!favourite) {
    throw new Error('Favourite not found');
  }

  log.info(`Media ${mediaId} removed from favourites`);
};

const getFavourites = async (userId) => {
  const log = createRequestLogger({ userId });
  log.info('Fetching favourites');

  const favourites = await Favourite.find({ userId })
    .populate({ path: 'mediaId', select: 'title type thumbnailUrl duration artist artistName', populate: { path: 'artist', select: 'name profilePicture bio' }, match: publicMedia() })
    .sort({ createdAt: -1 }).limit(100);

  return favourites;
};

const addToWatchLater = async (userId, mediaId) => {
  const log = createRequestLogger({ userId });
  log.info(`Adding media ${mediaId} to watch later`);

  const media = await Media.findOne({ _id: mediaId, ...publicMedia() });
  if (!media) {
    throw new Error('Media not found');
  }

  const watchLater = await WatchLater.findOneAndUpdate(
    { userId, mediaId },
    { userId, mediaId },
    { upsert: true, new: true }
  );

  return watchLater.populate({ path: 'mediaId', select: 'title type thumbnailUrl', match: publicMedia() });
};

const removeFromWatchLater = async (userId, mediaId) => {
  const log = createRequestLogger({ userId });
  log.info(`Removing media ${mediaId} from watch later`);

  const watchLater = await WatchLater.findOneAndDelete({ userId, mediaId });
  if (!watchLater) {
    throw new Error('Watch later entry not found');
  }

  log.info(`Media ${mediaId} removed from watch later`);
};

const getWatchLater = async (userId) => {
  const log = createRequestLogger({ userId });
  log.info('Fetching watch later list');

  const watchLater = await WatchLater.find({ userId })
    .populate({ path: 'mediaId', select: 'title type thumbnailUrl', match: publicMedia() })
    .sort({ createdAt: -1 }).limit(100);

  return watchLater;
};

const initiateDownload = async (userId, { mediaId }) => createMediaGrant(userId, mediaId, { download: true });

const getDownloads = async (userId) => {
  const log = createRequestLogger({ userId });
  log.info('Fetching downloads');

  const downloads = await Download.find({ userId, isActive: true })
    .populate({ path: 'mediaId', select: 'title type thumbnailUrl', match: publicMedia() })
    .populate('mediaVariantId', 'resolution streamUrl')
    .sort({ createdAt: -1 }).limit(100);

  return downloads;
};

const deleteDownload = async (userId, downloadId) => {
  const log = createRequestLogger({ userId });
  log.info(`Deleting download: ${downloadId}`);

  const download = await Download.findById(downloadId);
  if (!download || download.userId.toString() !== userId.toString()) {
    throw new Error('Download not found or unauthorized');
  }

  download.isActive = false;
  await download.save();
  log.info(`Download deleted: ${downloadId}`);
};

const getMediaReaction = async (userId, mediaId) => {
  const [reaction, media] = await Promise.all([
    MediaReaction.findOne({ userId, mediaId }).select('value').lean(),
    Media.findOne({ _id: mediaId, isDeleted: { $ne: true } }).select('likeCount dislikeCount sharesCount').lean(),
  ]);
  if (!media) {
    throw new Error('Media not found');
  }
  return {
    reaction: reaction?.value || null,
    likeCount: media.likeCount || 0,
    dislikeCount: media.dislikeCount || 0,
    sharesCount: media.sharesCount || 0,
  };
};

const setMediaReaction = async (userId, mediaId, nextValue) => {
  const media = await Media.findOne({ _id: mediaId, ...publicMedia() }).select('_id artist type likeCount dislikeCount');
  if (!media) {
    throw new Error('Media not found');
  }

  const normalized = ['like', 'dislike'].includes(nextValue) ? nextValue : null;
  const existing = await MediaReaction.findOne({ userId, mediaId }).lean();
  const prevValue = existing?.value || null;

  let likeDelta = 0;
  let dislikeDelta = 0;

  if (prevValue !== normalized) {
    if (prevValue === 'like') likeDelta -= 1;
    if (prevValue === 'dislike') dislikeDelta -= 1;
    if (normalized === 'like') likeDelta += 1;
    if (normalized === 'dislike') dislikeDelta += 1;

    if (normalized) {
      await MediaReaction.findOneAndUpdate(
        { userId, mediaId },
        { $set: { value: normalized } },
        { upsert: true, new: true }
      );
      void logAnalyticsEvent({
        eventType: normalized,
        userId,
        mediaId: media._id,
        artistId: media.artist || undefined,
        mediaType: media.type,
      });
    } else if (existing) {
      await MediaReaction.deleteOne({ userId, mediaId });
    }
  }

  const nextLike = Math.max(0, (media.likeCount || 0) + likeDelta);
  const nextDislike = Math.max(0, (media.dislikeCount || 0) + dislikeDelta);
  if (likeDelta !== 0 || dislikeDelta !== 0) {
    await Media.updateOne(
      { _id: media._id },
      { $set: { likeCount: nextLike, dislikeCount: nextDislike } }
    );
  }

  return {
    reaction: normalized,
    likeCount: nextLike,
    dislikeCount: nextDislike,
  };
};

const recordMediaShare = async (userId, mediaId, channel = 'native') => {
  const media = await Media.findOneAndUpdate(
    { _id: mediaId, ...publicMedia() },
    { $inc: { sharesCount: 1 } },
    { new: true }
  ).select('_id artist type sharesCount');

  if (!media) {
    throw new Error('Media not found');
  }

  void logAnalyticsEvent({
    eventType: 'share',
    userId,
    mediaId: media._id,
    artistId: media.artist || undefined,
    mediaType: media.type,
    source: typeof channel === 'string' && channel.trim() ? channel.trim().slice(0, 40) : 'native',
  });

  return { sharesCount: media.sharesCount || 0 };
};

export default {
  createPlaylist,
  getUserPlaylists,
  getPlaylistById,
  updatePlaylist,
  addMediaToPlaylist,
  removeMediaFromPlaylist,
  deletePlaylist,
  updateWatchingHistory,
  getWatchingHistory,
  addToFavourites,
  removeFromFavourites,
  getFavourites,
  addToWatchLater,
  removeFromWatchLater,
  getWatchLater,
  initiateDownload,
  getDownloads,
  deleteDownload,
  getMediaReaction,
  setMediaReaction,
  recordMediaShare,
};