import express from 'express';
import mongoose from 'mongoose';
import RadioStation from '../../models/RadioStation.js';
import Media from '../../models/Media.js';
import { publicMedia } from '../../domain/catalog.js';
import { DEFAULT_RADIO_STATIONS, enrichStationPayload } from '../../domain/radioCatalog.js';
import { httpError } from '../../utils/security.js';

const router = express.Router();
const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

export async function ensureFlagshipStations() {
  const results = [];
  for (const station of DEFAULT_RADIO_STATIONS) {
    const doc = await RadioStation.findOneAndUpdate(
      { name: station.name },
      { $setOnInsert: station },
      { upsert: true, new: true }
    );
    results.push(doc);
  }
  return results;
}

async function seedStationsIfEmpty() {
  const count = await RadioStation.countDocuments();
  if (count === 0) {
    await ensureFlagshipStations();
  }
}

async function loadPublicAudioCatalog() {
  return Media.find({ ...publicMedia(), type: { $in: ['music', 'podcast'] } })
    .select('title type thumbnailUrl mediaUrl isPremium genres tags duration artistName artist uploadedBy')
    .populate('artist', 'name stageName avatar')
    .populate('uploadedBy', 'username')
    .sort({ createdAt: -1 })
    .limit(60)
    .lean();
}

// Public: Get all active radio stations with populated tracks / stream config
router.get(
  '/stations',
  action(async (_req, res) => {
    await seedStationsIfEmpty();
    const [stations, catalogMedia] = await Promise.all([
      RadioStation.find({ isActive: true })
        .populate({
          path: 'curatedMediaIds',
          match: publicMedia(),
          select: 'title type thumbnailUrl mediaUrl isPremium genres tags duration artistName artist uploadedBy',
          populate: [
            { path: 'artist', select: 'name stageName avatar' },
            { path: 'uploadedBy', select: 'username' },
          ],
        })
        .populate({
          path: 'playlistId',
          populate: {
            path: 'mediaItems',
            match: publicMedia(),
            select: 'title type thumbnailUrl mediaUrl isPremium genres tags duration artistName artist uploadedBy',
            populate: [
              { path: 'artist', select: 'name stageName avatar' },
              { path: 'uploadedBy', select: 'username' },
            ],
          },
        })
        .sort({ order: 1, createdAt: 1 })
        .lean(),
      loadPublicAudioCatalog(),
    ]);

    const result = stations.map((st) => enrichStationPayload(st, catalogMedia));
    res.json({ data: result });
  })
);

// Public: Get single station details
router.get(
  '/stations/:id',
  action(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw httpError(400, 'Invalid station ID.');
    }
    const [station, catalogMedia] = await Promise.all([
      RadioStation.findById(req.params.id)
        .populate({
          path: 'curatedMediaIds',
          match: publicMedia(),
          select: 'title type thumbnailUrl mediaUrl isPremium genres tags duration artistName artist uploadedBy',
          populate: [
            { path: 'artist', select: 'name stageName avatar' },
            { path: 'uploadedBy', select: 'username' },
          ],
        })
        .populate({
          path: 'playlistId',
          populate: {
            path: 'mediaItems',
            match: publicMedia(),
            select: 'title type thumbnailUrl mediaUrl isPremium genres tags duration artistName artist uploadedBy',
            populate: [
              { path: 'artist', select: 'name stageName avatar' },
              { path: 'uploadedBy', select: 'username' },
            ],
          },
        })
        .lean(),
      loadPublicAudioCatalog(),
    ]);

    if (!station) {
      throw httpError(404, 'Radio station not found.');
    }

    res.json({ data: enrichStationPayload(station, catalogMedia) });
  })
);

// Public: Tune in to a station (records tune count and returns fresh stream/queue)
router.post(
  '/stations/:id/tune',
  action(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw httpError(400, 'Invalid station ID.');
    }
    const [station, catalogMedia] = await Promise.all([
      RadioStation.findByIdAndUpdate(
        req.params.id,
        { $inc: { tuneCount: 1 } },
        { new: true }
      )
        .populate({
          path: 'curatedMediaIds',
          match: publicMedia(),
          select: 'title type thumbnailUrl mediaUrl isPremium genres tags duration artistName artist uploadedBy',
          populate: [
            { path: 'artist', select: 'name stageName avatar' },
            { path: 'uploadedBy', select: 'username' },
          ],
        })
        .populate({
          path: 'playlistId',
          populate: {
            path: 'mediaItems',
            match: publicMedia(),
            select: 'title type thumbnailUrl mediaUrl isPremium genres tags duration artistName artist uploadedBy',
            populate: [
              { path: 'artist', select: 'name stageName avatar' },
              { path: 'uploadedBy', select: 'username' },
            ],
          },
        })
        .lean(),
      loadPublicAudioCatalog(),
    ]);

    if (!station) {
      throw httpError(404, 'Radio station not found.');
    }

    res.json({ data: enrichStationPayload(station, catalogMedia) });
  })
);

export default router;
