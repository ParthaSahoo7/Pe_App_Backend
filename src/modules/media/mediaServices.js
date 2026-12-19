import { publicMedia } from '../../domain/catalog.js';
import { submitMediaJob, reconcileMedia } from './ingestService.js';
import { createMediaGrant } from './playbackService.js';
// const { v4: uuidv4 } = require('uuid');
// const {
//   S3Client,
//   CreateMultipartUploadCommand,
//   UploadPartCommand,
//   CompleteMultipartUploadCommand,
//   GetObjectCommand,
//   DeleteObjectCommand,
//   ListMultipartUploadsCommand,
//   AbortMultipartUploadCommand,
// } = require('@aws-sdk/client-s3');
// const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
// const {
//   MediaConvertClient,
//   CreateJobCommand,
// } = require('@aws-sdk/client-mediaconvert');
// const Media = require('../../models/Media');
// const MediaVariant = require('../../models/MediaVariant');
// const UserAuth = require('../../models/UserAuth');
// const { createRequestLogger } = require('../../utils/requestLogger');
import { v4 as uuidv4 } from 'uuid';
import {
  S3Client,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  ListMultipartUploadsCommand,
  AbortMultipartUploadCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MediaConvertClient, CreateJobCommand,GetJobCommand } from '@aws-sdk/client-mediaconvert';
import Media from '../../models/Media.js';
import MediaVariant from '../../models/MediaVariant.js';
import UserAuth from '../../models/UserAuth.js';
import Artist from '../../models/Artist.js';
import Album from '../../models/Album.js';
import { recalculateAlbumMetrics } from '../album/albumServices.js';
import { parseLyrics } from '../../domain/lyrics.js';
import { createRequestLogger } from '../../utils/requestLogger.js';
import { buildBlockFilterQuery, getBlockedContext } from '../safety/safetyHelpers.js';
import { httpError } from '../../utils/security.js';
import dotenv from 'dotenv';
dotenv.config();

// Initialize S3 client (v3)
const s3 = new S3Client({
  region: process.env.AWS_REGION
});

// Initialize MediaConvert client (v3)
const mediaConvert = new MediaConvertClient({
  region: process.env.AWS_REGION,
  endpoint: process.env.AWS_MEDIACONVERT_ENDPOINT
});

const ALLOWED_MEDIA_MIME_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
]);

export function sanitizeUploadFilename(filename) {
  if (typeof filename !== 'string') throw httpError(400, 'Invalid filename');
  const trimmed = filename.trim();
  if (!trimmed || trimmed.length > 240 || /[\\/]/.test(trimmed) || /[\u0000-\u001f\u007f]/.test(trimmed) || trimmed === '.' || trimmed === '..' || trimmed.includes('..')) {
    throw httpError(400, 'Invalid filename');
  }

  const extMatch = trimmed.match(/(\.[a-zA-Z0-9]{1,10})$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : '';
  const rawBase = ext ? trimmed.slice(0, -ext.length) : trimmed;
  const cleanBase = rawBase
    .replace(/[^a-zA-Z0-9_.-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 165);

  return `${cleanBase || 'upload'}${ext}`;
}

const initiateUpload = async (userId, { filename, contentType }) => {
  const log = createRequestLogger({ userId });
  log.info(`Initiating multipart upload for file: ${filename}`);

  if (!ALLOWED_MEDIA_MIME_TYPES.has(contentType)) throw httpError(400, 'Unsupported media format');
  const safeFilename = sanitizeUploadFilename(filename);
  const key = `uploads/${userId}/${uuidv4()}/${safeFilename}`;

  const command = new CreateMultipartUploadCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: key,
    ContentType: contentType,
  });

  const result = await s3.send(command);
  log.info(`Multipart upload initiated for key: ${key}`);

  return { uploadId: result.UploadId, key };
};

const getPresignedUrls = async (userId, uploadId, key, partNumbers) => {
  const log = createRequestLogger({ userId });
  log.info(`Generating presigned URLs for uploadId: ${uploadId}, key: ${key}`);

  // Validate that the multipart upload exists
  const listCommand = new ListMultipartUploadsCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Prefix: `uploads/${userId}/`,
  });
  const { Uploads } = await s3.send(listCommand);
  const uploadExists = Uploads?.some(upload => upload.UploadId === uploadId && upload.Key === key);
  if (!uploadExists) {
    throw new Error('Multipart upload not found or unauthorized');
  }

  const urls = [];
  for (let partNumber = 1; partNumber <= partNumbers; partNumber++) {
    const command = new UploadPartCommand({
      Bucket: process.env.AWS_S3_BUCKET,
      Key: key,
      UploadId: uploadId,
      PartNumber: partNumber,
    });

    const url = await getSignedUrl(s3, command, { expiresIn: 3600 });
    urls.push({ partNumber, url });
  }

  log.info(`Generated ${urls.length} presigned URLs`);
  return urls;
};

const completeUpload = async (userId, { uploadId, key, title, description, type, genres, tags, parts, thumbnailKey, thumbnailUrl, visibility, isPremium, downloadEnabled, artistId, name, lyricsText, lyricsLanguage, language, ageRating, releaseYear, releaseDate, albumId, discNumber, trackNumber }) => {
  const log = createRequestLogger({ userId });
  log.info(`Completing multipart upload for key: ${key}`);

  let parsedLyrics;
  if (typeof lyricsText === 'string' && lyricsText.trim()) {
    parsedLyrics = parseLyrics(lyricsText);
    if (typeof lyricsLanguage === 'string' && lyricsLanguage.trim()) {
      parsedLyrics.language = lyricsLanguage.trim().slice(0, 60);
    }
  }

  // Validate that the multipart upload exists
  const listCommand = new ListMultipartUploadsCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Prefix: `uploads/${userId}/`,
  });
  const { Uploads } = await s3.send(listCommand);
  const uploadExists = Uploads?.some(upload => upload.UploadId === uploadId && upload.Key === key);
  if (!uploadExists) {
    throw new Error('Multipart upload not found or unauthorized');
  }

  // Complete the multipart upload
  const completeCommand = new CompleteMultipartUploadCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: key,
    UploadId: uploadId,
    MultipartUpload: { Parts: parts },
  });

  await s3.send(completeCommand);

  const user = await UserAuth.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  if(!['admin','artist'].includes(user.role))throw new Error('Approved uploader required');
  const uploaderType=user.role;

  let finalThumbnailUrl = thumbnailUrl || '';
  if (!finalThumbnailUrl && thumbnailKey) {
    finalThumbnailUrl = encodeURI(`${process.env.AWS_S3_BUCKET_URL}/${thumbnailKey}`);
  }

  const validVisibilities = ['public', 'private', 'unlisted'];
  const selectedVisibility = validVisibilities.includes(visibility) ? visibility : 'public';
  const isPrem = Boolean(isPremium === true || isPremium === 'true');
  const isApproved = uploaderType === 'admin' || selectedVisibility === 'public' || selectedVisibility === 'unlisted';

  // Resolve artist record if specified
  let resolvedArtistId = artistId || null;
  let targetAlbum = null;
  if (albumId) {
    targetAlbum = await Album.findOne({
      _id: albumId,
      isDeleted: { $ne: true },
      ...(uploaderType === 'admin' ? {} : { uploadedBy: userId }),
    });
    if (targetAlbum) {
      resolvedArtistId = resolvedArtistId || targetAlbum.artist;
    }
  }
  if (!resolvedArtistId && name) {
    try {
      const matched = await Artist.findOne({ name: new RegExp(`^${name.trim()}$`, 'i') });
      if (matched) resolvedArtistId = matched._id;
    } catch (_) {}
  }

  const parsedDisc = Math.max(1, Math.min(99, parseInt(discNumber, 10) || 1));
  const nextAlbumTrack = targetAlbum
    ? (targetAlbum.tracks || []).reduce((max, t) => Math.max(max, Number(t.trackNumber) || 0), 0) + 1
    : 1;
  const parsedTrack = Math.max(1, parseInt(trackNumber, 10) || nextAlbumTrack);
  let resolvedReleaseDate;
  if (releaseDate) {
    const dt = new Date(releaseDate);
    if (!Number.isNaN(dt.getTime())) resolvedReleaseDate = dt;
  } else if (releaseYear !== undefined && releaseYear !== '') {
    const yr = Number(releaseYear);
    if (Number.isInteger(yr) && yr >= 1900 && yr <= 2100) {
      resolvedReleaseDate = new Date(Date.UTC(yr, 0, 1));
    }
  }
  const normalizedGenres = (Array.isArray(genres) ? genres : (typeof genres === 'string' ? genres.split(',') : []))
    .map((g) => (typeof g === 'string' ? g.trim() : ''))
    .filter(Boolean)
    .slice(0, 20);
  const normalizedTags = (Array.isArray(tags) ? tags : (typeof tags === 'string' ? tags.split(',') : []))
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter(Boolean)
    .slice(0, 20);

  const media = new Media({
    uploadedBy: userId,
    uploaderType,
    artist: resolvedArtistId,
    artistName: (name ? name.trim() : '') || targetAlbum?.artistName || '',
    ...(targetAlbum ? { albumId: targetAlbum._id, albumTitle: targetAlbum.title, discNumber: parsedDisc, trackNumber: parsedTrack } : {}),
    s3KeyOriginal: key,
    uploadId,
    title,
    description,
    type,
    genres: normalizedGenres,
    tags: normalizedTags,
    ...(typeof language === 'string' && language.trim() ? { language: language.trim().slice(0, 100) } : {}),
    ...(typeof ageRating === 'string' && ageRating.trim() ? { ageRating: ageRating.trim().slice(0, 20) } : {}),
    ...(resolvedReleaseDate ? { releaseDate: resolvedReleaseDate } : {}),
    thumbnailUrl: finalThumbnailUrl || '',
    visibility: targetAlbum && uploaderType !== 'admin' ? 'private' : selectedVisibility,
    isPremium: isPrem,
    downloadEnabled: downloadEnabled === undefined ? true : Boolean(downloadEnabled === true || downloadEnabled === 'true'),
    isPublished: targetAlbum && uploaderType !== 'admin' ? false : (selectedVisibility === 'public' || selectedVisibility === 'unlisted'),
    reviewStatus: targetAlbum && uploaderType !== 'admin' ? 'draft' : (isApproved ? 'approved' : 'draft'),
    ...(!(targetAlbum && uploaderType !== 'admin') && isApproved ? { reviewedAt: new Date(), reviewedBy: userId } : {}),
    ...(parsedLyrics ? { lyrics: parsedLyrics } : {}),
    transcodingStatus: 'processing',
  });

  await media.save();

  if (targetAlbum) {
    try {
      targetAlbum.tracks.push({ mediaId: media._id, discNumber: parsedDisc, trackNumber: parsedTrack });
      await recalculateAlbumMetrics(targetAlbum);
      await targetAlbum.save();
    } catch (_) {}
  }

  // Link media item to artist discography if artist identified
  if (resolvedArtistId) {
    try {
      await Artist.findByIdAndUpdate(resolvedArtistId, { $addToSet: { media: media._id } });
      log.info(`Linked media ${media._id} to artist ${resolvedArtistId}`);
    } catch (linkErr) {
      log.warn(`Could not link media to artist ${resolvedArtistId}: ${linkErr.message}`);
    }
  }

  const job = await createMediaConvertJob(media);
  media.mediaConvertJobId = job.Job.Id;
  await media.save();

  void import('./ingestScheduler.js')
    .then(({ scheduleIngestCheck }) => scheduleIngestCheck({ delayMs: 25000 }))
    .catch(() => {});

  log.info(`MediaConvert job created: ${job.Job.Id}`);
  return media;
};


// Ingest runs independently of catalog reads and uses a stable MediaConvert token.
const createMediaConvertJob = media => submitMediaJob(media);
const saveMediaVariants = mediaId => reconcileMedia(mediaId);

const abortUpload = async (userId, uploadId, key) => {
  const log = createRequestLogger({ userId });
  log.info(`Aborting multipart upload for uploadId: ${uploadId}, key: ${key}`);

  // Validate that the multipart upload exists and belongs to the user
  const listCommand = new ListMultipartUploadsCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Prefix: `uploads/${userId}/`,
  });
  const { Uploads } = await s3.send(listCommand);
  const uploadExists = Uploads?.some(upload => upload.UploadId === uploadId && upload.Key === key);
  if (!uploadExists) {
    throw new Error('Multipart upload not found or unauthorized');
  }

  const command = new AbortMultipartUploadCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: key,
    UploadId: uploadId,
  });

  await s3.send(command);
  log.info(`Multipart upload aborted for key: ${key}`);

  return { message: 'Multipart upload aborted successfully' };
};

const getMediaAccessUrl = async (userId, mediaId) => (await createMediaGrant(userId, mediaId)).url;

const getAllMedia = async (userId, queryParams) => {
  const log = createRequestLogger({ userId });
  log.info('Fetching all media for user');

  const { visibility, type, genres } = queryParams;
  const query = publicMedia();
  const blockConds = buildBlockFilterQuery(await getBlockedContext(userId));
  if (blockConds.length > 0) {
    query.$and = [...(query.$and || []), ...blockConds];
  }

  if (queryParams.search) query.title = { $regex: String(queryParams.search).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  if (type) query.type = type;
  if (genres) query.genres = { $in: genres.split(',') };

  const limit = Math.min(100, Math.max(1, Number(queryParams.limit) || 30));
  const page = Math.max(1, Number(queryParams.page) || 1);
  return await Media.find(query).select('-s3KeyOriginal -downloadS3Key -mediaUrl -uploadId -mediaConvertJobId -reviewNote -reviewedBy').sort({ editorialPriority: -1, releaseDate: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).populate('uploadedBy', 'username').populate('artist', 'name profilePicture bio');
};

const getAllMediaVariant = async (mediaId) => {
  return await MediaVariant.find({ mediaId });
};


const getMediaById = async (userId, mediaId) => {
  const media = await Media.findOne({ _id: mediaId, ...publicMedia() })
    .select('-s3KeyOriginal -downloadS3Key -mediaUrl -uploadId -mediaConvertJobId -reviewNote -reviewedBy').populate('uploadedBy', 'username').populate('artist', 'name profilePicture bio ownerId');
  if (!media) throw new Error('Media not found');
  const [variants, blockCtx] = await Promise.all([
    MediaVariant.find({ mediaId }).select('-streamUrl'),
    getBlockedContext(userId),
  ]);
  const uploaderId = String(media.uploadedBy?._id || media.uploadedBy || '');
  const artistId = String(media.artist?._id || media.artist || '');
  const artistOwnerId = String(media.artist?.ownerId || '');
  const isCreatorBlocked = Boolean(
    (uploaderId && blockCtx.blockedUserIds.some((b) => String(b) === uploaderId)) ||
      (artistOwnerId && blockCtx.blockedUserIds.some((b) => String(b) === artistOwnerId)) ||
      (artistId && blockCtx.blockedArtistIds.some((b) => String(b) === artistId))
  );
  return {
    media: { ...media.toObject(), isCreatorBlocked },
    variants,
  };
};

const updateMedia = async (userId, mediaId, updateData) => {
  const log = createRequestLogger({ userId });
  log.info(`Updating media: ${mediaId}`);

  const media = await Media.findById(mediaId);
  if (!media || media.uploadedBy.toString() !== userId.toString()) {
    throw new Error('Media not found or unauthorized');
  }

  for (const key of ['title', 'description', 'visibility', 'genres', 'tags']) { if (updateData[key] !== undefined) media[key] = updateData[key]; }
  await media.save();
  return media;
};

const deleteMedia = async (userId, mediaId) => {
  const log = createRequestLogger({ userId });
  log.info(`Deleting media: ${mediaId}`);

  const media = await Media.findById(mediaId);
  if (!media || media.uploadedBy.toString() !== userId.toString()) {
    throw new Error('Media not found or unauthorized');
  }

  await s3.send(new DeleteObjectCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: media.s3KeyOriginal,
  }));

  await MediaVariant.deleteMany({ mediaId });
  await media.deleteOne();

  return { message: 'Media deleted successfully' };
};


// const uploadThumbnail = async (userId, mediaId, thumbnailUrl) => {
//   const log = createRequestLogger({ userId });
//   log.info(`Uploading thumbnail for mediaId: ${mediaId}`);

//   const media = await Media.findById(mediaId);
//   if (!media || media.uploadedBy.toString() !== userId.toString()) {
//     throw new Error('Media not found or unauthorized');
//   }

//   media.thumbnailUrl = thumbnailUrl;
//   await media.save();

//   return media;
// };



const initiateThumbnailUpload = async (userId, mediaId, { filename, contentType }) => {
  const log = createRequestLogger({ userId });
  log.info(`Initiating thumbnail upload for mediaId: ${mediaId || 'new'}, file: ${filename}`);

  if (mediaId) {
    const media = await Media.findById(mediaId);
    if (!media || String(media.uploadedBy) !== String(userId)) throw new Error('Media not found or unauthorized');
  }

  const safeFilename = sanitizeUploadFilename(filename);
  const key = mediaId
    ? `thumbnails/${userId}/${mediaId}/${uuidv4()}/${safeFilename}`
    : `thumbnails/${userId}/uploads/${uuidv4()}/${safeFilename}`;

  const command = new PutObjectCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: key,
    ContentType: contentType,
  });

  const presignedUrl = await getSignedUrl(s3, command, { expiresIn: 3600 });
  log.info(`Presigned URL generated for thumbnail upload: ${key}`);

  return { presignedUrl, key };
};

const uploadThumbnail = async (userId, mediaId, key) => {
  const log = createRequestLogger({ userId });
  log.info(`Compleating thumbnail upload for mediaId: ${mediaId}`);

  const media = await Media.findById(mediaId);
  if (!media || String(media.uploadedBy) !== String(userId)) throw new Error('Media not found or unauthorized');

  if(media.reviewStatus==='pending')throw new Error('Decide the review before changing artwork');
  if (!key.startsWith(`thumbnails/${userId}/`)) throw new Error('Invalid thumbnail key');
  const thumbnailUrl = encodeURI(`${process.env.AWS_S3_BUCKET_URL}/${key}`);
  media.thumbnailUrl = thumbnailUrl;
  await media.save();

  log.info(`Thumbnail URL saved for mediaId: ${mediaId}`);
  return media;
};

export default {
  initiateUpload,
  getPresignedUrls,
  completeUpload,
  saveMediaVariants,
  abortUpload,
  getMediaAccessUrl,
  getAllMedia,
  getMediaById,
  updateMedia,
  deleteMedia,
  uploadThumbnail,
  getAllMediaVariant,
  initiateThumbnailUpload,
};