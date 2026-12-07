import express from 'express';
import mongoose from 'mongoose';
import Artist from '../../models/Artist.js';
import { httpError } from '../../utils/security.js';
import {
  getAlbumAnalyticsDetail,
  getArtistFullAnalytics,
  getMediaAnalyticsDetail,
} from '../analytics/analyticsEngine.js';

const router = express.Router();
const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const id = (val) => {
  if (!mongoose.isValidObjectId(val)) throw httpError(400, 'Invalid ID.');
  return new mongoose.Types.ObjectId(val);
};

async function requireCreatorContext(req) {
  const artist = await Artist.findOne({ ownerId: req.user.userId }).lean();
  if (req.user.role === 'admin') {
    return { isAdmin: true, artist };
  }
  if (req.user.role !== 'artist' || !artist || artist.isActive === false) {
    throw httpError(403, 'An approved artist account is required.');
  }
  return { isAdmin: false, artist };
}

router.get(
  '/overview',
  action(async (req, res) => {
    const { artist } = await requireCreatorContext(req);
    const data = await getArtistFullAnalytics({
      artistId: artist?._id || null,
      fallbackUploadedBy: artist ? null : req.user.userId,
      windowParam: req.query.window || '28d',
    });
    res.json({ data });
  })
);

router.get(
  '/content/:id',
  action(async (req, res) => {
    const { isAdmin } = await requireCreatorContext(req);
    const mediaId = id(req.params.id);
    const data = await getMediaAnalyticsDetail({
      mediaId,
      restrictToUserId: isAdmin ? null : req.user.userId,
    });
    res.json({ data });
  })
);

router.get(
  '/albums/:id',
  action(async (req, res) => {
    const { isAdmin } = await requireCreatorContext(req);
    const albumId = id(req.params.id);
    const data = await getAlbumAnalyticsDetail({
      albumId,
      windowParam: req.query.window || '28d',
      restrictToUserId: isAdmin ? null : req.user.userId,
    });
    res.json({ data });
  })
);

export default router;
