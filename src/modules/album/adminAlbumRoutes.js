import express from 'express';
import mongoose from 'mongoose';
import authorizeUser, { requireRole } from '../../middlewares/authorizeUser.js';
import Album from '../../models/Album.js';
import Artist from '../../models/Artist.js';
import Media from '../../models/Media.js';
import User from '../../models/UserAuth.js';
import Audit from '../../models/AuditEvent.js';
import { httpError } from '../../utils/security.js';
import { sendCreatorReleaseModerationEmail } from '../../utils/emailServices.js';
import {
  hydrateAlbumListMetrics,
  recalculateAlbumMetrics,
  resolveAlbumCover,
} from './albumServices.js';

const router = express.Router();
router.use(authorizeUser, requireRole('admin'));

const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const id = (value) => {
  if (typeof value !== 'string' || !mongoose.isValidObjectId(value)) throw httpError(400, 'Invalid ID.');
  return value;
};
const cleanText = (value, name, max) => {
  if (typeof value !== 'string' || value.length > max) throw httpError(400, `Enter a valid ${name}.`);
  return value.trim();
};

router.get(
  '/',
  action(async (req, res) => {
    const status = String(req.query.status || '').trim();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const filter = { isDeleted: { $ne: true } };
    if (status) {
      if (!['draft', 'pending', 'approved', 'changes_requested', 'rejected'].includes(status)) {
        throw httpError(400, 'Invalid album review status.');
      }
      filter.reviewStatus = status;
    }

    const albums = await Album.find(filter)
      .populate('artist', 'name profilePicture')
      .populate('uploadedBy', 'username email')
      .sort({ updatedAt: -1, _id: -1 })
      .skip((page - 1) * 30)
      .limit(30)
      .lean();

    res.json({ data: await hydrateAlbumListMetrics(albums) });
  })
);

router.get(
  '/:id',
  action(async (req, res) => {
    const album = await Album.findOne({ _id: id(req.params.id), isDeleted: { $ne: true } })
      .populate('artist', 'name profilePicture isActive')
      .populate('uploadedBy', 'username email')
      .lean();
    if (!album) throw httpError(404, 'Album not found.');

    const trackIds = (album.tracks || []).map((t) => t.mediaId).filter(Boolean);
    const mediaDocs = await Media.find({ _id: { $in: trackIds }, isDeleted: { $ne: true } })
      .select('title duration isPremium downloadEnabled thumbnailUrl reviewStatus transcodingStatus isPublished discNumber trackNumber artist artistName name')
      .populate('artist', 'name profilePicture')
      .lean();
    const byId = new Map(mediaDocs.map((m) => [String(m._id), m]));

    const tracks = (album.tracks || [])
      .map((entry) => {
        const m = byId.get(String(entry.mediaId));
        if (!m) return null;
        return {
          ...m,
          artistName: m.artistName || m.artist?.name || m.name || album.artistName || album.artist?.name || '',
          discNumber: entry.discNumber || 1,
          trackNumber: entry.trackNumber || 1,
        };
      })
      .filter(Boolean);

    res.json({
      data: {
        album: await resolveAlbumCover({
          ...album,
          trackCount: tracks.length,
          totalDuration: tracks.reduce((sum, t) => sum + (Number(t.duration) || 0), 0),
        }),
        tracks,
      },
    });
  })
);

router.post(
  '/:id/review',
  action(async (req, res) => {
    const albumId = id(req.params.id);
    const { decision, revision } = req.body;
    const note = cleanText(req.body.note || '', 'review note', 3000);
    if (!['approved', 'changes_requested', 'rejected'].includes(decision) || !Number.isInteger(revision)) {
      throw httpError(400, 'Invalid review decision or revision.');
    }
    if (decision !== 'approved' && !note) {
      throw httpError(400, 'Explain the decision for the artist.');
    }

    const overrideGlobalPremium =
      typeof req.body.isPremium === 'boolean' ? req.body.isPremium : undefined;
    const overrideGlobalDownload =
      typeof req.body.downloadEnabled === 'boolean' ? req.body.downloadEnabled : undefined;
    const trackSettingsMap = new Map(
      (Array.isArray(req.body.trackSettings) ? req.body.trackSettings : [])
        .filter((item) => item && item.mediaId)
        .map((item) => [String(item.mediaId), item])
    );

    const session = await mongoose.startSession();
    let reviewedAlbumMeta = null;
    try {
      await session.withTransaction(async () => {
        const doc = await Album.findOne({
          _id: albumId,
          reviewRevision: revision,
          isDeleted: { $ne: true },
        }).session(session);
        if (!doc) throw httpError(409, 'Album submission changed. Refresh before reviewing.');

        const trackDocs = await Media.find({
          _id: { $in: (doc.tracks || []).map((t) => t.mediaId) },
          isDeleted: { $ne: true },
        }).session(session);

        if (decision === 'approved') {
          if (!trackDocs.length) throw httpError(409, 'Album has no playable tracks.');
          if (trackDocs.some((t) => t.transcodingStatus !== 'completed')) {
            throw httpError(409, 'All album tracks must complete processing before publication.');
          }
          if (doc.uploaderType === 'artist' && !(await Artist.exists({ _id: doc.artist, isActive: true }).session(session))) {
            throw httpError(409, 'Artist profile is inactive.');
          }

          for (const t of trackDocs) {
            const perTrack = trackSettingsMap.get(String(t._id));
            if (perTrack && typeof perTrack.isPremium === 'boolean') {
              t.isPremium = perTrack.isPremium;
            } else if (overrideGlobalPremium !== undefined) {
              t.isPremium = overrideGlobalPremium;
            }
            if (perTrack && typeof perTrack.downloadEnabled === 'boolean') {
              t.downloadEnabled = perTrack.downloadEnabled;
            } else if (overrideGlobalDownload !== undefined) {
              t.downloadEnabled = overrideGlobalDownload;
            }
            t.reviewStatus = 'approved';
            t.isActive = true;
            t.isPublished = true;
            t.visibility = 'public';
            t.reviewedAt = new Date();
            t.reviewedBy = req.user.userId;
            t.reviewNote = note;
            t.albumId = doc._id;
            t.albumTitle = doc.title;
            await t.save({ session });
          }

          await Artist.updateOne(
            { _id: doc.artist },
            { $addToSet: { media: { $each: trackDocs.map((t) => t._id) } } },
            { session }
          );

          await recalculateAlbumMetrics(doc, session);
        } else {
          for (const t of trackDocs) {
            if (t.reviewStatus === 'pending') {
              t.reviewStatus = decision;
              t.reviewNote = note;
              t.reviewedAt = new Date();
              t.reviewedBy = req.user.userId;
              t.isPublished = false;
              t.visibility = 'private';
              await t.save({ session });
            }
          }
        }

        doc.reviewStatus = decision;
        doc.reviewNote = note;
        doc.reviewedAt = new Date();
        doc.reviewedBy = req.user.userId;
        doc.isPublished = decision === 'approved';
        doc.visibility = decision === 'approved' ? 'public' : 'private';
        if (decision === 'approved') doc.isActive = true;
        await doc.save({ session });

        await Audit.create(
          [
            {
              actor: req.user.userId,
              action: `album.${decision}`,
              target: String(doc._id),
              targetType: 'album',
              targetTitle: doc.title,
              fields: ['reviewStatus', 'isPublished'],
              details: { note, revision },
            },
          ],
          { session }
        );

        reviewedAlbumMeta = {
          uploadedBy: doc.uploadedBy,
          artistId: doc.artist,
          title: doc.title,
          albumType: doc.albumType || 'album',
          reviewedAt: doc.reviewedAt,
        };
      });
    } finally {
      await session.endSession();
    }

    if (reviewedAlbumMeta?.uploadedBy) {
      const [creatorUser, artistDoc] = await Promise.all([
        User.findById(reviewedAlbumMeta.uploadedBy).select('email username firstName').lean().catch(() => null),
        reviewedAlbumMeta.artistId
          ? Artist.findById(reviewedAlbumMeta.artistId).select('name').lean().catch(() => null)
          : null,
      ]);
      if (creatorUser?.email) {
        void sendCreatorReleaseModerationEmail(creatorUser.email, {
          creatorName: creatorUser.firstName || creatorUser.username || artistDoc?.name || 'Creator',
          artistName: artistDoc?.name || creatorUser.username || 'Artist',
          releaseTitle: reviewedAlbumMeta.title || 'Album Release',
          releaseKind: 'album',
          releaseSubtype: reviewedAlbumMeta.albumType,
          decision,
          reviewNote: note,
          reviewedAt: reviewedAlbumMeta.reviewedAt,
        });
      }
    }

    res.json({ data: { reviewed: true } });
  })
);

export default router;
