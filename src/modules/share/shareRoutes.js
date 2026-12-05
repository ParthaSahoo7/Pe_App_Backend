import express from 'express';
import mongoose from 'mongoose';
import path from 'path';
import { fileURLToPath } from 'url';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import Media from '../../models/Media.js';
import Artist from '../../models/Artist.js';
import RadioStation from '../../models/RadioStation.js';
import Album from '../../models/Album.js';
import {
  buildVersionToken,
  detectImageMimeType,
  extractS3Location,
  normalizeShareImageUrl,
  renderShareHtml,
  resolveMediaArtistName,
  resolveOgImageDimensions,
  resolvePublicOrigin,
  truncatePreviewText,
} from '../../domain/sharePreview.js';

const router = express.Router();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_COVER_PATH = path.resolve(__dirname, '../../assets/share-cover.png');

const s3Client = process.env.AWS_REGION
  ? new S3Client({ region: process.env.AWS_REGION })
  : null;

const MEDIA_TYPE_BADGES = {
  music: 'TRACK · MUSIC COLLISION RADIO',
  movie: 'CINEMA · MUSIC COLLISION RADIO',
  podcast: 'PODCAST · MUSIC COLLISION RADIO',
};

function shareableMediaFilter(id) {
  return {
    _id: id,
    isDeleted: { $ne: true },
    isActive: { $ne: false },
    isPublished: true,
    visibility: { $in: ['public', 'unlisted'] },
  };
}

function sendShareHtml(res, html) {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' https: http: data:; style-src 'self' 'unsafe-inline'"
  );
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'public, max-age=300');
  return res.status(200).type('text/html; charset=utf-8').send(html);
}

function sendDefaultCover(res) {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.sendFile(DEFAULT_COVER_PATH);
}

async function streamDynamicCover(res, rawCoverUrl) {
  const candidate = typeof rawCoverUrl === 'string' ? rawCoverUrl.trim() : '';
  if (!candidate) {
    return sendDefaultCover(res);
  }

  // 1. Fetch directly from S3 if URL points to our S3 bucket (works even for private buckets)
  const s3Loc = extractS3Location(candidate);
  if (s3Loc && s3Client) {
    try {
      const obj = await s3Client.send(
        new GetObjectCommand({ Bucket: s3Loc.bucket, Key: s3Loc.key })
      );
      if (obj?.Body) {
        const bytes = Buffer.from(await obj.Body.transformToByteArray());
        const contentType =
          obj.ContentType?.startsWith('image/')
            ? obj.ContentType
            : detectImageMimeType(s3Loc.key) || 'image/jpeg';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Length', String(bytes.length));
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.status(200).send(bytes);
      }
    } catch {
      // Fall through to HTTP fetch or default PNG
    }
  }

  // 2. Fetch external HTTPS cover image server-side for social crawlers
  if (/^https?:\/\//i.test(candidate)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const upstream = await fetch(candidate, {
        signal: controller.signal,
        headers: { Accept: 'image/*' },
      });
      const contentType = upstream.headers.get('content-type') || '';
      if (upstream.ok && contentType.startsWith('image/')) {
        const bytes = Buffer.from(await upstream.arrayBuffer());
        if (bytes.length > 0 && bytes.length <= 10 * 1024 * 1024) {
          res.setHeader('Content-Type', contentType.split(';')[0]);
          res.setHeader('Content-Length', String(bytes.length));
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          return res.status(200).send(bytes);
        }
      }
    } catch {
      // Fall back to default cover if external host fails or times out
    } finally {
      clearTimeout(timer);
    }
  }

  return sendDefaultCover(res);
}

router.get('/default-cover.png', (_req, res) => sendDefaultCover(res));

router.get('/media/:id/cover', async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return sendDefaultCover(res);
    const media = await Media.findOne(shareableMediaFilter(id))
      .select('thumbnailUrl artist')
      .populate('artist', 'profilePicture')
      .lean();
    const rawThumb = media?.thumbnailUrl || media?.artist?.profilePicture || '';
    return await streamDynamicCover(res, rawThumb);
  } catch {
    return sendDefaultCover(res);
  }
});

router.get('/radio/:id/cover', async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return sendDefaultCover(res);
    const station = await RadioStation.findOne({ _id: id, isActive: true })
      .select('coverImage curatedMediaIds playlistId')
      .populate({ path: 'curatedMediaIds', select: 'thumbnailUrl' })
      .populate({
        path: 'playlistId',
        populate: { path: 'mediaItems', select: 'thumbnailUrl' },
      })
      .lean();
    const rawCover =
      station?.coverImage ||
      station?.curatedMediaIds?.find((m) => m?.thumbnailUrl)?.thumbnailUrl ||
      station?.playlistId?.mediaItems?.find((m) => m?.thumbnailUrl)?.thumbnailUrl ||
      '';
    return await streamDynamicCover(res, rawCover);
  } catch {
    return sendDefaultCover(res);
  }
});

router.get('/artist/:id/cover', async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return sendDefaultCover(res);
    const artist = await Artist.findOne({ _id: id, isActive: true })
      .select('profilePicture')
      .lean();
    return await streamDynamicCover(res, artist?.profilePicture || '');
  } catch {
    return sendDefaultCover(res);
  }
});

router.get('/album/:id/cover', async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return sendDefaultCover(res);
    const album = await Album.findOne({ _id: id, isDeleted: { $ne: true }, isActive: { $ne: false }, isPublished: true })
      .select('coverUrl')
      .lean();
    return await streamDynamicCover(res, album?.coverUrl || '');
  } catch {
    return sendDefaultCover(res);
  }
});

router.get('/media/:id', async (req, res, next) => {
  try {
    const publicOrigin = resolvePublicOrigin(req);
    const { id } = req.params;
    const encodedId = encodeURIComponent(id);
    const canonicalUrl = `${publicOrigin}/share/media/${encodedId}`;
    const deepLinkUrl = `com.peententainment.musicapp://media/${encodedId}`;

    let media = null;
    if (mongoose.isValidObjectId(id)) {
      media = await Media.findOne(shareableMediaFilter(id))
        .select('title description type thumbnailUrl genres artist artistName uploadedBy updatedAt createdAt')
        .populate('artist', 'name stageName profilePicture bio')
        .populate('uploadedBy', 'username')
        .lean();
    }

    if (!media) {
      return sendShareHtml(
        res,
        renderShareHtml({
          title: 'Music Collision Radio',
          description: 'Stream independent music, live radio, podcasts, and cinema on Music Collision Radio.',
          canonicalUrl,
          imageUrl: normalizeShareImageUrl('', publicOrigin),
          imageType: 'image/png',
          imageWidth: 1024,
          imageHeight: 1024,
          deepLinkUrl: 'com.peententainment.musicapp://home',
        })
      );
    }

    const artistName = resolveMediaArtistName(media);
    const mediaType = media.type || 'music';
    const typeWord = mediaType === 'movie' ? 'Watch' : 'Listen to';
    const genreLabel = Array.isArray(media.genres) && media.genres.length > 0
      ? media.genres.slice(0, 2).join(' · ')
      : '';
    const descBody =
      truncatePreviewText(media.description, 140) ||
      `${typeWord} "${media.title}" by ${artistName} on Music Collision Radio.`;
    const description = genreLabel ? `${artistName} · ${genreLabel} — ${descBody}` : descBody;
    const rawThumb = media.thumbnailUrl || media.artist?.profilePicture || '';
    const version = buildVersionToken(media);
    const dynamicImageUrl = rawThumb
      ? `${publicOrigin}/share/media/${encodedId}/cover?v=${version}`
      : normalizeShareImageUrl('', publicOrigin);
    const { width, height } = resolveOgImageDimensions(mediaType);

    return sendShareHtml(
      res,
      renderShareHtml({
        title: media.title || 'Music Collision Radio',
        subtitle: artistName,
        description,
        canonicalUrl,
        imageUrl: dynamicImageUrl,
        imageType: rawThumb ? detectImageMimeType(rawThumb) : 'image/png',
        imageWidth: width,
        imageHeight: height,
        ogType: mediaType === 'movie' ? 'video.movie' : 'music.song',
        badgeLabel: MEDIA_TYPE_BADGES[mediaType] || 'MUSIC COLLISION RADIO',
        deepLinkUrl,
      })
    );
  } catch (error) {
    next(error);
  }
});

router.get('/radio/:id', async (req, res, next) => {
  try {
    const publicOrigin = resolvePublicOrigin(req);
    const { id } = req.params;
    const encodedId = encodeURIComponent(id);
    const canonicalUrl = `${publicOrigin}/share/radio/${encodedId}`;
    const deepLinkUrl = `com.peententainment.musicapp://radio?stationId=${encodedId}`;

    let station = null;
    if (mongoose.isValidObjectId(id)) {
      station = await RadioStation.findOne({ _id: id, isActive: true })
        .select('name tagline frequency genre coverImage badge curatedMediaIds playlistId updatedAt createdAt')
        .populate({ path: 'curatedMediaIds', select: 'thumbnailUrl' })
        .populate({
          path: 'playlistId',
          populate: { path: 'mediaItems', select: 'thumbnailUrl' },
        })
        .lean();
    }

    if (!station) {
      return sendShareHtml(
        res,
        renderShareHtml({
          title: 'Live Internet Radio · Music Collision Radio',
          description: 'Tune in to 24/7 live curated stations on Music Collision Radio.',
          canonicalUrl,
          imageUrl: normalizeShareImageUrl('', publicOrigin),
          imageType: 'image/png',
          imageWidth: 1024,
          imageHeight: 1024,
          badgeLabel: 'LIVE RADIO',
          deepLinkUrl: 'com.peententainment.musicapp://radio',
        })
      );
    }

    const rawCover =
      station.coverImage ||
      station.curatedMediaIds?.find((m) => m?.thumbnailUrl)?.thumbnailUrl ||
      station.playlistId?.mediaItems?.find((m) => m?.thumbnailUrl)?.thumbnailUrl ||
      '';
    const version = buildVersionToken(station);
    const dynamicImageUrl = rawCover
      ? `${publicOrigin}/share/radio/${encodedId}/cover?v=${version}`
      : normalizeShareImageUrl('', publicOrigin);

    return sendShareHtml(
      res,
      renderShareHtml({
        title: station.name,
        subtitle: [station.frequency, station.genre].filter(Boolean).join(' · '),
        description:
          station.tagline ||
          `Listen live to ${station.name} streaming 24/7 on Music Collision Radio.`,
        canonicalUrl,
        imageUrl: dynamicImageUrl,
        imageType: rawCover ? detectImageMimeType(rawCover) : 'image/png',
        imageWidth: 1200,
        imageHeight: 1200,
        badgeLabel: `${station.badge || 'LIVE'} · INTERNET RADIO`,
        deepLinkUrl,
      })
    );
  } catch (error) {
    next(error);
  }
});

router.get('/artist/:id', async (req, res, next) => {
  try {
    const publicOrigin = resolvePublicOrigin(req);
    const { id } = req.params;
    const encodedId = encodeURIComponent(id);
    const canonicalUrl = `${publicOrigin}/share/artist/${encodedId}`;
    const deepLinkUrl = `com.peententainment.musicapp://library/artist/${encodedId}`;

    let artist = null;
    if (mongoose.isValidObjectId(id)) {
      artist = await Artist.findOne({ _id: id, isActive: true })
        .select('name stageName bio profilePicture genres updatedAt createdAt')
        .lean();
    }

    if (!artist) {
      return sendShareHtml(
        res,
        renderShareHtml({
          title: 'Featured Artist · Music Collision Radio',
          description: 'Explore independent artists on Music Collision Radio.',
          canonicalUrl,
          imageUrl: normalizeShareImageUrl('', publicOrigin),
          imageType: 'image/png',
          imageWidth: 1024,
          imageHeight: 1024,
          badgeLabel: 'ARTIST PROFILE',
          deepLinkUrl: 'com.peententainment.musicapp://home',
        })
      );
    }

    const name = artist.stageName || artist.name || 'Artist';
    const genreLabel = Array.isArray(artist.genres) && artist.genres.length > 0
      ? artist.genres.slice(0, 3).join(' · ')
      : 'Featured Artist';
    const rawPic = artist.profilePicture || '';
    const version = buildVersionToken(artist);
    const dynamicImageUrl = rawPic
      ? `${publicOrigin}/share/artist/${encodedId}/cover?v=${version}`
      : normalizeShareImageUrl('', publicOrigin);

    return sendShareHtml(
      res,
      renderShareHtml({
        title: name,
        subtitle: genreLabel,
        description:
          truncatePreviewText(artist.bio, 180) ||
          `Discover music and releases from ${name} on Music Collision Radio.`,
        canonicalUrl,
        imageUrl: dynamicImageUrl,
        imageType: rawPic ? detectImageMimeType(rawPic) : 'image/png',
        imageWidth: 1200,
        imageHeight: 1200,
        ogType: 'profile',
        badgeLabel: 'ARTIST · MUSIC COLLISION RADIO',
        deepLinkUrl,
      })
    );
  } catch (error) {
    next(error);
  }
});

router.get('/album/:id', async (req, res, next) => {
  try {
    const publicOrigin = resolvePublicOrigin(req);
    const { id } = req.params;
    const encodedId = encodeURIComponent(id);
    const canonicalUrl = `${publicOrigin}/share/album/${encodedId}`;
    const deepLinkUrl = `com.peententainment.musicapp://album/${encodedId}`;

    let album = null;
    if (mongoose.isValidObjectId(id)) {
      album = await Album.findOne({
        _id: id,
        isDeleted: { $ne: true },
        isActive: { $ne: false },
        isPublished: true,
        visibility: { $in: ['public', 'unlisted'] },
      })
        .select('title albumType artistName coverUrl description trackCount genres updatedAt createdAt')
        .populate('artist', 'name')
        .lean();
    }

    if (!album) {
      return sendShareHtml(
        res,
        renderShareHtml({
          title: 'Album · Music Collision Radio',
          description: 'Explore albums, EPs, and singles on Music Collision Radio.',
          canonicalUrl,
          imageUrl: normalizeShareImageUrl('', publicOrigin),
          imageType: 'image/png',
          imageWidth: 1024,
          imageHeight: 1024,
          badgeLabel: 'ALBUM · MUSIC COLLISION RADIO',
          deepLinkUrl: 'com.peententainment.musicapp://home',
        })
      );
    }

    const artistName = album.artistName || album.artist?.name || 'Music Collision Radio';
    const typeLabel = String(album.albumType || 'album').toUpperCase();
    const rawCover = album.coverUrl || '';
    const version = buildVersionToken(album);
    const dynamicImageUrl = rawCover
      ? `${publicOrigin}/share/album/${encodedId}/cover?v=${version}`
      : normalizeShareImageUrl('', publicOrigin);

    return sendShareHtml(
      res,
      renderShareHtml({
        title: album.title || 'Album',
        subtitle: `${artistName} · ${album.trackCount || 0} tracks`,
        description:
          truncatePreviewText(album.description, 160) ||
          `Listen to "${album.title}" (${typeLabel}) by ${artistName} on Music Collision Radio.`,
        canonicalUrl,
        imageUrl: dynamicImageUrl,
        imageType: rawCover ? detectImageMimeType(rawCover) : 'image/png',
        imageWidth: 1200,
        imageHeight: 1200,
        ogType: 'music.album',
        badgeLabel: `${typeLabel} · MUSIC COLLISION RADIO`,
        deepLinkUrl,
      })
    );
  } catch (error) {
    next(error);
  }
});

export default router;
