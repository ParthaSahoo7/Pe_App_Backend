import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import User from '../../models/UserAuth.js';
import { httpError } from '../../utils/security.js';
import {
  getArtistPublicAlbums,
  getPublicAlbumById,
  listPublicAlbums,
} from './albumServices.js';



const router = express.Router();
const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const validId = (value) => {
  if (!mongoose.isValidObjectId(value)) throw httpError(400, 'Invalid ID.');
  return value;
};

async function attachOptionalUser(req, _res, next) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return next();
  try {
    const secret = process.env.JWT_SECRET_KEY;
    if (!secret || secret.length < 32) return next();
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    const user = await User.findById(decoded.userId).select('_id role tokenVersion isDeleted isBan isDeactivated').lean();
    if (user && !user.isDeleted && !user.isBan && !user.isDeactivated && (decoded.tokenVersion ?? 0) === (user.tokenVersion ?? 0)) {
      req.user = { userId: String(user._id), role: user.role };
    }
  } catch {
    // Public catalog read still proceeds unauthenticated if token is invalid/expired
  }
  return next();
}

router.use(attachOptionalUser);

router.get(
  '/',
  action(async (req, res) => {
    const albums = await listPublicAlbums({
      page: req.query.page,
      limit: req.query.limit,
      type: req.query.type,
      artistId: mongoose.isValidObjectId(req.query.artistId) ? req.query.artistId : '',
      search: req.query.search,
      sort: req.query.sort,
    });
    res.json({ data: albums });
  })
);

router.get(
  '/artist/:artistId',
  action(async (req, res) => {
    const albums = await getArtistPublicAlbums(validId(req.params.artistId));
    res.json({ data: albums });
  })
);

router.get(
  '/:id',
  action(async (req, res) => {
    const result = await getPublicAlbumById(validId(req.params.id), req.user?.userId || null);
    res.json({ data: result });
  })
);

export default router;
