import express from 'express';
import mongoose from 'mongoose';
import { S3Client } from '@aws-sdk/client-s3';
import authorizeUser from '../../middlewares/authorizeUser.js';
import Album from '../../models/Album.js';
import Artist from '../../models/Artist.js';
import Media from '../../models/Media.js';
import Audit from '../../models/AuditEvent.js';
import { httpError } from '../../utils/security.js';
import { ALBUM_TYPES, normalizeAlbumType } from '../../domain/albumCatalog.js';
import { ALLOWED_IMAGE_CONTENT_TYPES, createPublicImagePresignedUpload } from '../../utils/s3ImageUrl.js';
import {
  hydrateAlbumListMetrics,
  recalculateAlbumMetrics,
  resolveAlbumCover,
  resolveAlbumListCovers,
} from './albumServices.js';

let cachedS3Client = null;
function getS3Client() {
  if (cachedS3Client) return cachedS3Client;
  const region = process.env.AWS_REGION?.trim();
  if (!region) return null;
  cachedS3Client = new S3Client({ region });
  return cachedS3Client;
}
const router = express.Router();
router.use(authorizeUser);

const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const id = (value) => {
  if (typeof value !== 'string' || !mongoose.isValidObjectId(value)) throw httpError(400, 'Invalid ID.');
  return value;
};
const cleanText = (value, name, max, required = false) => {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw httpError(400, `Enter a valid ${name}.`);
  }
  return value.trim();
};

async function requireCreator(req) {
  if (req.user.role === 'admin') return null;
  const artist = await Artist.findOne({ ownerId: req.user.userId, isActive: true }).lean();
  if (req.user.role !== 'artist' || !artist) {
    throw httpError(403, 'An approved artist account is required.');
  }
  return artist;
}

async function resolveAlbumOwnerContext(req, requestedArtistId = null) {
  if (req.user.role === 'admin') {
    if (requestedArtistId) {
      const targetArtist = await Artist.findOne({ _id: id(requestedArtistId), isActive: true }).lean();
      if (!targetArtist) throw httpError(404, 'Selected artist profile not found.');
      return targetArtist;
    }
    const ownArtist = await Artist.findOne({ ownerId: req.user.userId, isActive: true }).lean();
    if (ownArtist) return ownArtist;
    const anyArtist = await Artist.findOne({ isActive: true }).sort({ createdAt: 1 }).lean();
    if (!anyArtist) {
      throw httpError(400, 'Create or activate an artist profile before publishing an album.');
    }
    return anyArtist;
  }
  return requireCreator(req);
}

async function runAlbumTx(req, actionName, target, fn) {
  return mongoose.connection.transaction(async (session) => {
    const result = await fn(session);
    const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || req.ip;
    await Audit.create(
      [
        {
          actor: req.user.userId,
          action: actionName,
          target: String(target),
          targetType: 'album',
          targetTitle: result?.title || undefined,
          fields: [],
          ip: clientIp,
          userAgent: req.headers['user-agent'] || undefined,
        },
      ],
      { session }
    );
    return result;
  });
}

function validateCoverUrl(raw) {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val) return '';
  if (val.length > 2000) throw httpError(400, 'Cover image URL is too long.');
  try {
    const parsed = new URL(val);
    if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('protocol');
  } catch {
    throw httpError(400, 'Use a valid HTTPS cover artwork URL.');
  }
  return val;
}

router.post(
  '/cover-upload',
  action(async (req, res) => {
    await requireCreator(req);
    const s3 = getS3Client();
    if (!s3 || !process.env.AWS_S3_BUCKET) {
      throw httpError(503, 'Image upload storage is not configured.');
    }
    const filename = cleanText(req.body.filename || 'album-cover.jpg', 'filename', 180, true);
    const contentType = String(req.body.contentType || 'image/jpeg').trim().toLowerCase();
    if (!ALLOWED_IMAGE_CONTENT_TYPES.includes(contentType)) {
      throw httpError(400, 'Choose a JPEG, PNG, WebP, GIF, or AVIF image.');
    }
    const data = await createPublicImagePresignedUpload(s3, {
      folder: 'albums',
      filename,
      contentType,
    });
    res.json({ data });
  })
);

router.get(
  '/',
  action(async (req, res) => {
    await requireCreator(req);
    const filter = {
      isDeleted: { $ne: true },
      ...(req.user.role === 'admin' ? {} : { uploadedBy: req.user.userId }),
    };
    const albums = await Album.find(filter)
      .populate('artist', 'name profilePicture')
      .sort({ updatedAt: -1, _id: -1 })
      .limit(100)
      .lean();
    res.json({ data: await hydrateAlbumListMetrics(albums) });
  })
);

router.post(
  '/',
  action(async (req, res) => {
    const artist = await resolveAlbumOwnerContext(req, req.body.artistId);
    const title = cleanText(req.body.title, 'album title', 200, true);
    const rawType = String(req.body.albumType || 'album').trim().toLowerCase();
    if (!ALBUM_TYPES.includes(rawType)) throw httpError(400, 'Choose single, ep, album, or compilation.');
    const coverUrl = validateCoverUrl(req.body.coverUrl);
    const description = cleanText(req.body.description || '', 'description', 3000);
    const label = cleanText(req.body.label || '', 'record label', 150);
    const copyright = cleanText(req.body.copyright || '', 'copyright', 250);
    const genres = Array.isArray(req.body.genres)
      ? req.body.genres.filter((g) => typeof g === 'string' && g.trim()).map((g) => g.trim().slice(0, 50)).slice(0, 15)
      : typeof req.body.genres === 'string'
      ? req.body.genres.split(',').map((g) => g.trim()).filter(Boolean).slice(0, 15)
      : [];
    const releaseDate = req.body.releaseDate ? new Date(req.body.releaseDate) : new Date();
    if (Number.isNaN(releaseDate.getTime())) throw httpError(400, 'Enter a valid release date.');

    const initialMediaIds = Array.isArray(req.body.mediaIds) ? [...new Set(req.body.mediaIds.map(id))] : [];
    const isAdmin = req.user.role === 'admin';
    const publishNow = isAdmin && req.body.publishNow === true;

    const created = await runAlbumTx(req, 'album.create', 'new', async (session) => {
      const [doc] = await Album.create(
        [
          {
            title,
            artist: artist._id,
            artistName: artist.name || '',
            uploadedBy: req.user.userId,
            uploaderType: isAdmin ? 'admin' : 'artist',
            albumType: normalizeAlbumType(rawType),
            coverUrl,
            description,
            genres,
            releaseDate,
            label,
            copyright: copyright || `© ${releaseDate.getFullYear()} ${artist.name || 'Music Collision Radio'}`,
            tracks: [],
            visibility: publishNow ? 'public' : 'private',
            reviewStatus: publishNow ? 'approved' : 'draft',
            isPublished: publishNow,
            isActive: true,
            ...(publishNow ? { reviewedAt: new Date(), reviewedBy: req.user.userId } : {}),
          },
        ],
        { session }
      );

      if (initialMediaIds.length > 0) {
        const ownedFilter = isAdmin ? {} : { uploadedBy: req.user.userId };
        const matched = await Media.find({
          _id: { $in: initialMediaIds },
          ...ownedFilter,
          type: 'music',
          isDeleted: { $ne: true },
        }).session(session);
        const byId = new Map(matched.map((m) => [String(m._id), m]));
        let trackPos = 1;
        for (const mId of initialMediaIds) {
          const m = byId.get(String(mId));
          if (!m) continue;
          doc.tracks.push({ mediaId: m._id, discNumber: 1, trackNumber: trackPos });
          m.albumId = doc._id;
          m.albumTitle = doc.title;
          m.discNumber = 1;
          m.trackNumber = trackPos;
          if (!m.thumbnailUrl && coverUrl) m.thumbnailUrl = coverUrl;
          if (publishNow && m.transcodingStatus === 'completed') {
            m.reviewStatus = 'approved';
            m.isPublished = true;
            m.visibility = 'public';
            m.isActive = true;
          }
          await m.save({ session });
          trackPos += 1;
        }
        await recalculateAlbumMetrics(doc, session);
        await doc.save({ session });
      }
      return doc;
    });

    res.status(201).json({ data: await resolveAlbumCover(created.toObject()) });
  })
);

router.get(
  '/:id',
  action(async (req, res) => {
    await requireCreator(req);
    const albumId = id(req.params.id);
    const album = await Album.findOne({
      _id: albumId,
      isDeleted: { $ne: true },
      ...(req.user.role === 'admin' ? {} : { uploadedBy: req.user.userId }),
    })
      .populate('artist', 'name profilePicture')
      .lean();
    if (!album) throw httpError(404, 'Album not found.');

    const attachedIds = (album.tracks || []).map((t) => t.mediaId).filter(Boolean);
    const trackFilter = {
      type: 'music',
      isDeleted: { $ne: true },
      ...(req.user.role === 'admin' ? {} : { uploadedBy: req.user.userId }),
    };

    const [attachedTracks, candidateTracks, artists] = await Promise.all([
      Media.find({ _id: { $in: attachedIds }, isDeleted: { $ne: true } })
        .select('title duration isPremium downloadEnabled thumbnailUrl reviewStatus transcodingStatus isPublished discNumber trackNumber artist artistName name')
        .populate('artist', 'name profilePicture')
        .lean(),
      Media.find({
        ...trackFilter,
        _id: { $nin: attachedIds },
      })
        .select('title duration isPremium downloadEnabled thumbnailUrl reviewStatus transcodingStatus isPublished artist artistName name albumId albumTitle createdAt')
        .populate('artist', 'name profilePicture')
        .sort({ createdAt: -1 })
        .limit(80)
        .lean(),
      req.user.role === 'admin'
        ? Artist.find({ isActive: true }).select('name profilePicture').sort({ name: 1 }).limit(100).lean()
        : [],
    ]);

    const albumFallbackArtist = album.artistName || album.artist?.name || '';
    const withArtistName = (m) => ({
      ...m,
      artistName: m.artistName || m.artist?.name || m.name || albumFallbackArtist,
    });

    const byId = new Map(attachedTracks.map((m) => [String(m._id), withArtistName(m)]));
    const orderedTracks = (album.tracks || [])
      .map((entry) => {
        const m = byId.get(String(entry.mediaId));
        return m ? { ...m, discNumber: entry.discNumber || 1, trackNumber: entry.trackNumber || 1 } : null;
      })
      .filter(Boolean);

    res.json({
      data: {
        album: await resolveAlbumCover({
          ...album,
          trackCount: orderedTracks.length,
          totalDuration: orderedTracks.reduce((sum, t) => sum + (Number(t.duration) || 0), 0),
        }),
        tracks: orderedTracks,
        availableTracks: candidateTracks.map((t) => ({
          ...t,
          artistName: t.artistName || t.artist?.name || t.name || '',
        })),
        artists,
      },
    });
  })
);

router.patch(
  '/:id',
  action(async (req, res) => {
    await requireCreator(req);
    const albumId = id(req.params.id);
    const isAdmin = req.user.role === 'admin';

    const updated = await runAlbumTx(req, 'album.edit', albumId, async (session) => {
      const doc = await Album.findOne({
        _id: albumId,
        isDeleted: { $ne: true },
        ...(isAdmin ? {} : { uploadedBy: req.user.userId }),
      }).session(session);
      if (!doc) throw httpError(404, 'Album not found.');
      if (!isAdmin && doc.reviewStatus === 'pending') {
        throw httpError(409, 'Withdraw the album submission before editing.');
      }

      if (req.body.title !== undefined) doc.title = cleanText(req.body.title, 'album title', 200, true);
      if (req.body.albumType !== undefined) {
        const rawType = String(req.body.albumType || '').trim().toLowerCase();
        if (!ALBUM_TYPES.includes(rawType)) throw httpError(400, 'Invalid album type.');
        doc.albumType = rawType;
      }
      if (req.body.coverUrl !== undefined) doc.coverUrl = validateCoverUrl(req.body.coverUrl);
      if (req.body.description !== undefined) doc.description = cleanText(req.body.description, 'description', 3000);
      if (req.body.label !== undefined) doc.label = cleanText(req.body.label, 'record label', 150);
      if (req.body.copyright !== undefined) doc.copyright = cleanText(req.body.copyright, 'copyright', 250);
      if (req.body.releaseDate !== undefined) {
        const parsed = new Date(req.body.releaseDate);
        if (Number.isNaN(parsed.getTime())) throw httpError(400, 'Invalid release date.');
        doc.releaseDate = parsed;
      }
      if (req.body.genres !== undefined) {
        doc.genres = Array.isArray(req.body.genres)
          ? req.body.genres.filter((g) => typeof g === 'string' && g.trim()).map((g) => g.trim().slice(0, 50)).slice(0, 15)
          : String(req.body.genres || '').split(',').map((g) => g.trim()).filter(Boolean).slice(0, 15);
      }
      if (isAdmin && req.body.artistId) {
        const targetArtist = await Artist.findOne({ _id: id(req.body.artistId), isActive: true }).session(session);
        if (!targetArtist) throw httpError(404, 'Artist not found.');
        doc.artist = targetArtist._id;
        doc.artistName = targetArtist.name || '';
      }

      if (!isAdmin) {
        doc.reviewStatus = 'draft';
        doc.isPublished = false;
        doc.visibility = 'private';
        doc.reviewRevision = (doc.reviewRevision || 0) + 1;
      }

      await Media.updateMany(
        { _id: { $in: (doc.tracks || []).map((t) => t.mediaId) } },
        { $set: { albumTitle: doc.title } },
        { session }
      );

      await doc.save({ session });
      return doc;
    });

    res.json({ data: await resolveAlbumCover(updated.toObject()) });
  })
);

router.post(
  '/:id/tracks',
  action(async (req, res) => {
    await requireCreator(req);
    const albumId = id(req.params.id);
    const isAdmin = req.user.role === 'admin';
    const rawIds = Array.isArray(req.body.mediaIds)
      ? req.body.mediaIds
      : req.body.mediaId
      ? [req.body.mediaId]
      : [];
    const mediaIds = [...new Set(rawIds.map(id))];
    if (!mediaIds.length) throw httpError(400, 'Select at least one track to attach.');
    const discNumber = Math.max(1, Math.min(99, parseInt(req.body.discNumber, 10) || 1));

    const updated = await runAlbumTx(req, 'album.tracks.attach', albumId, async (session) => {
      const doc = await Album.findOne({
        _id: albumId,
        isDeleted: { $ne: true },
        ...(isAdmin ? {} : { uploadedBy: req.user.userId }),
      }).session(session);
      if (!doc) throw httpError(404, 'Album not found.');
      if (!isAdmin && doc.reviewStatus === 'pending') {
        throw httpError(409, 'Withdraw the album submission before adding tracks.');
      }

      const existingIds = new Set((doc.tracks || []).map((t) => String(t.mediaId)));
      const toAdd = mediaIds.filter((mId) => !existingIds.has(String(mId)));
      const mediaDocs = await Media.find({
        _id: { $in: toAdd },
        ...(isAdmin ? {} : { uploadedBy: req.user.userId }),
        type: 'music',
        isDeleted: { $ne: true },
      }).session(session);

      if (!mediaDocs.length) {
        throw httpError(400, 'No eligible music tracks were found to attach.');
      }

      let nextNum =
        (doc.tracks || []).reduce((max, t) => Math.max(max, Number(t.trackNumber) || 0), 0) + 1;
      const byId = new Map(mediaDocs.map((m) => [String(m._id), m]));

      const albumAlreadyLive = isAdmin && doc.reviewStatus === 'approved' && doc.isPublished === true;
      const publishedMediaIds = [];
      for (const mId of toAdd) {
        const m = byId.get(String(mId));
        if (!m) continue;
        doc.tracks.push({ mediaId: m._id, discNumber, trackNumber: nextNum });
        m.albumId = doc._id;
        m.albumTitle = doc.title;
        m.discNumber = discNumber;
        m.trackNumber = nextNum;
        if (!m.thumbnailUrl && doc.coverUrl) m.thumbnailUrl = doc.coverUrl;
        if (albumAlreadyLive && m.transcodingStatus === 'completed') {
          m.reviewStatus = 'approved';
          m.isPublished = true;
          m.visibility = 'public';
          m.isActive = true;
          m.reviewedAt = new Date();
          m.reviewedBy = req.user.userId;
          publishedMediaIds.push(m._id);
        }
        await m.save({ session });
        nextNum += 1;
      }

      if (publishedMediaIds.length > 0 && doc.artist) {
        await Artist.updateOne(
          { _id: doc.artist },
          { $addToSet: { media: { $each: publishedMediaIds } } },
          { session }
        );
      }

      await recalculateAlbumMetrics(doc, session);
      if (!isAdmin) {
        doc.reviewStatus = 'draft';
        doc.isPublished = false;
        doc.visibility = 'private';
        doc.reviewRevision = (doc.reviewRevision || 0) + 1;
      }
      await doc.save({ session });
      return doc;
    });

    res.json({ data: await resolveAlbumCover(updated.toObject()) });
  })
);

router.patch(
  '/:id/tracks/reorder',
  action(async (req, res) => {
    await requireCreator(req);
    const albumId = id(req.params.id);
    const isAdmin = req.user.role === 'admin';
    const entries = Array.isArray(req.body.tracks) ? req.body.tracks : [];
    if (!entries.length) throw httpError(400, 'Provide ordered album tracks.');

    const updated = await runAlbumTx(req, 'album.tracks.reorder', albumId, async (session) => {
      const doc = await Album.findOne({
        _id: albumId,
        isDeleted: { $ne: true },
        ...(isAdmin ? {} : { uploadedBy: req.user.userId }),
      }).session(session);
      if (!doc) throw httpError(404, 'Album not found.');
      if (!isAdmin && doc.reviewStatus === 'pending') {
        throw httpError(409, 'Withdraw the album submission before reordering tracks.');
      }

      const allowedIds = new Set((doc.tracks || []).map((t) => String(t.mediaId)));
      const nextTracks = [];
      const seen = new Set();
      for (let i = 0; i < entries.length; i += 1) {
        const mId = id(String(entries[i].mediaId || entries[i]._id || entries[i]));
        if (!allowedIds.has(mId) || seen.has(mId)) continue;
        seen.add(mId);
        const discNumber = Math.max(1, Math.min(99, parseInt(entries[i].discNumber, 10) || 1));
        const trackNumber = Math.max(1, parseInt(entries[i].trackNumber, 10) || nextTracks.length + 1);
        nextTracks.push({ mediaId: mId, discNumber, trackNumber });
        await Media.updateOne(
          { _id: mId },
          { $set: { discNumber, trackNumber } },
          { session }
        );
      }

      if (!nextTracks.length) throw httpError(400, 'No valid album tracks found in order payload.');
      doc.tracks = nextTracks;
      await recalculateAlbumMetrics(doc, session);
      await doc.save({ session });
      return doc;
    });

    res.json({ data: await resolveAlbumCover(updated.toObject()) });
  })
);

router.delete(
  '/:id/tracks/:mediaId',
  action(async (req, res) => {
    await requireCreator(req);
    const albumId = id(req.params.id);
    const mediaId = id(req.params.mediaId);
    const isAdmin = req.user.role === 'admin';

    const updated = await runAlbumTx(req, 'album.tracks.remove', albumId, async (session) => {
      const doc = await Album.findOne({
        _id: albumId,
        isDeleted: { $ne: true },
        ...(isAdmin ? {} : { uploadedBy: req.user.userId }),
      }).session(session);
      if (!doc) throw httpError(404, 'Album not found.');
      if (!isAdmin && doc.reviewStatus === 'pending') {
        throw httpError(409, 'Withdraw the album submission before removing tracks.');
      }

      doc.tracks = (doc.tracks || [])
        .filter((t) => String(t.mediaId) !== String(mediaId))
        .map((t, idx) => ({
          mediaId: t.mediaId,
          discNumber: t.discNumber || 1,
          trackNumber: idx + 1,
        }));

      await Media.updateOne(
        { _id: mediaId, albumId: doc._id },
        { $unset: { albumId: 1, albumTitle: 1 }, $set: { trackNumber: 1, discNumber: 1 } },
        { session }
      );

      await recalculateAlbumMetrics(doc, session);
      if (!isAdmin && doc.reviewStatus === 'approved') {
        doc.reviewStatus = 'draft';
        doc.isPublished = false;
        doc.visibility = 'private';
      }
      await doc.save({ session });
      return doc;
    });

    res.json({ data: await resolveAlbumCover(updated.toObject()) });
  })
);

router.post(
  '/:id/submit',
  action(async (req, res) => {
    await requireCreator(req);
    const albumId = id(req.params.id);
    const isAdmin = req.user.role === 'admin';

    const updated = await runAlbumTx(req, 'album.submit', albumId, async (session) => {
      const doc = await Album.findOne({
        _id: albumId,
        isDeleted: { $ne: true },
        ...(isAdmin ? {} : { uploadedBy: req.user.userId }),
      }).session(session);
      if (!doc) throw httpError(404, 'Album not found.');
      if (!doc.title?.trim()) throw httpError(400, 'Add an album title before submitting.');
      if (!doc.tracks?.length) throw httpError(400, 'Attach at least one track before submitting this album.');

      const trackDocs = await Media.find({
        _id: { $in: doc.tracks.map((t) => t.mediaId) },
        isDeleted: { $ne: true },
      }).session(session);

      if (trackDocs.some((t) => t.transcodingStatus !== 'completed')) {
        throw httpError(409, 'Wait for all album tracks to finish audio processing before submitting.');
      }

      if (isAdmin && req.body.publishNow === true) {
        for (const t of trackDocs) {
          t.reviewStatus = 'approved';
          t.isPublished = true;
          t.visibility = 'public';
          t.isActive = true;
          t.albumId = doc._id;
          t.albumTitle = doc.title;
          t.reviewedAt = new Date();
          t.reviewedBy = req.user.userId;
          await t.save({ session });
        }
        await Artist.updateOne(
          { _id: doc.artist },
          { $addToSet: { media: { $each: trackDocs.map((t) => t._id) } } },
          { session }
        );
        await recalculateAlbumMetrics(doc, session);
        doc.reviewStatus = 'approved';
        doc.isPublished = true;
        doc.visibility = 'public';
        doc.reviewedAt = new Date();
        doc.reviewedBy = req.user.userId;
      } else {
        if (!['draft', 'changes_requested', 'rejected'].includes(doc.reviewStatus)) {
          throw httpError(409, 'This album cannot be submitted in its current state.');
        }
        for (const t of trackDocs) {
          if (['draft', 'changes_requested', 'rejected'].includes(t.reviewStatus)) {
            t.reviewStatus = 'pending';
            t.submittedAt = new Date();
            t.reviewRevision = (t.reviewRevision || 0) + 1;
            t.isPublished = false;
            t.visibility = 'private';
          }
          t.albumId = doc._id;
          t.albumTitle = doc.title;
          await t.save({ session });
        }
        await recalculateAlbumMetrics(doc, session);
        doc.reviewStatus = 'pending';
        doc.reviewRevision = (doc.reviewRevision || 0) + 1;
        doc.submittedAt = new Date();
        doc.reviewNote = '';
        doc.isPublished = false;
        doc.visibility = 'private';
      }

      await doc.save({ session });
      return doc;
    });

    res.json({ data: await resolveAlbumCover(updated.toObject()) });
  })
);

router.post(
  '/:id/withdraw',
  action(async (req, res) => {
    await requireCreator(req);
    const albumId = id(req.params.id);

    await runAlbumTx(req, 'album.withdraw', albumId, async (session) => {
      const doc = await Album.findOneAndUpdate(
        {
          _id: albumId,
          ...(req.user.role === 'admin' ? {} : { uploadedBy: req.user.userId }),
          reviewStatus: 'pending',
        },
        {
          $set: { reviewStatus: 'draft', isPublished: false, visibility: 'private' },
          $inc: { reviewRevision: 1 },
        },
        { session, new: true }
      );
      if (!doc) throw httpError(409, 'Album submission is no longer pending.');
      return doc;
    });

    res.json({ data: { withdrawn: true } });
  })
);

router.delete(
  '/:id',
  action(async (req, res) => {
    await requireCreator(req);
    const albumId = id(req.params.id);

    await runAlbumTx(req, 'album.delete', albumId, async (session) => {
      const doc = await Album.findOne({
        _id: albumId,
        isDeleted: { $ne: true },
        ...(req.user.role === 'admin' ? {} : { uploadedBy: req.user.userId }),
      }).session(session);
      if (!doc) throw httpError(404, 'Album not found.');

      doc.isDeleted = true;
      doc.deletedAt = new Date();
      doc.isActive = false;
      doc.isPublished = false;
      doc.visibility = 'private';
      await doc.save({ session });

      await Media.updateMany(
        { albumId: doc._id },
        { $unset: { albumId: 1, albumTitle: 1 } },
        { session }
      );
      return doc;
    });

    res.json({ data: { deleted: true } });
  })
);

export default router;
