import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import RadioStation from '../../models/RadioStation.js';
import RadioListener from '../../models/RadioListener.js';
import AnalyticsEvent from '../../models/AnalyticsEvent.js';
import Media from '../../models/Media.js';
import { publicMedia } from '../../domain/catalog.js';
import { DEFAULT_RADIO_STATIONS, enrichStationPayload } from '../../domain/radioCatalog.js';
import { httpError } from '../../utils/security.js';

const router = express.Router();
const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

const RADIO_PRESENCE_TTL_MS = 90 * 1000;

function extractOptionalUserId(req) {
  try {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    const secret = process.env.JWT_SECRET_KEY;
    if (!token || !secret || secret.length < 32) return undefined;
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    return decoded?.userId && mongoose.isValidObjectId(decoded.userId)
      ? String(decoded.userId)
      : undefined;
  } catch {
    return undefined;
  }
}

function resolveListenerIdentity(req) {
  const userId = extractOptionalUserId(req);
  const rawClientKey =
    (typeof req.body?.sessionId === 'string' && req.body.sessionId.trim()) ||
    (typeof req.headers['x-session-id'] === 'string' && req.headers['x-session-id'].trim()) ||
    '';
  const sessionKey = userId
    ? `user:${userId}`
    : rawClientKey
    ? `guest:${rawClientKey.slice(0, 80)}`
    : `anon:${req.ip || 'unknown'}:${String(req.headers['user-agent'] || '').slice(0, 48)}`;
  return { userId, sessionKey };
}

async function touchRadioPresence({ sessionKey, stationId, userId }) {
  try {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + RADIO_PRESENCE_TTL_MS);
    await RadioListener.findOneAndUpdate(
      { sessionKey },
      { $set: { stationId, ...(userId ? { userId } : {}), lastPingAt: now, expiresAt } },
      { upsert: true }
    );
  } catch {
    // Presence telemetry must never block radio playback.
  }
}

async function loadLiveCountsByStation() {
  try {
    const rows = await RadioListener.aggregate([
      { $match: { expiresAt: { $gt: new Date() } } },
      { $group: { _id: '$stationId', count: { $sum: 1 } } },
    ]);
    return new Map(rows.map((r) => [String(r._id), r.count || 0]));
  } catch {
    return new Map();
  }
}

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
    const [stations, catalogMedia, liveCounts] = await Promise.all([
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
      loadLiveCountsByStation(),
    ]);

    const result = stations.map((st) => ({
      ...enrichStationPayload(st, catalogMedia),
      liveListenersNow: liveCounts.get(String(st._id)) || 0,
    }));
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

    const { userId, sessionKey } = resolveListenerIdentity(req);
    void touchRadioPresence({ sessionKey, stationId: station._id, userId });
    void AnalyticsEvent.create({
      eventType: 'radio_tune',
      userId,
      stationId: station._id,
      source: 'radio',
    }).catch(() => {});

    const liveListenersNow = await RadioListener.countDocuments({
      stationId: station._id,
      expiresAt: { $gt: new Date() },
    }).catch(() => 0);

    res.json({
      data: {
        ...enrichStationPayload(station, catalogMedia),
        liveListenersNow,
      },
    });
  })
);

// Public: Periodic live listener heartbeat while station is playing
router.post(
  '/stations/:id/heartbeat',
  action(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw httpError(400, 'Invalid station ID.');
    }
    const stationId = new mongoose.Types.ObjectId(req.params.id);
    const { userId, sessionKey } = resolveListenerIdentity(req);
    await touchRadioPresence({ sessionKey, stationId, userId });

    void import('../../realtime/socketServer.js')
      .then(({ emitRadioPresence }) =>
        emitRadioPresence({ stationId: String(stationId), action: 'heartbeat', timestamp: Date.now() })
      )
      .catch(() => {});

    const elapsedSec = Math.min(60, Math.max(5, Math.round(Number(req.body?.seconds) || 25)));
    void AnalyticsEvent.create({
      eventType: 'radio_heartbeat',
      userId,
      stationId,
      seconds: elapsedSec,
      source: 'radio',
    }).catch(() => {});

    const liveListenersNow = await RadioListener.countDocuments({
      stationId,
      expiresAt: { $gt: new Date() },
    }).catch(() => 0);

    res.json({ data: { active: true, liveListenersNow } });
  })
);

// Public: Clear live listener presence when paused or stopped
router.post(
  '/stations/:id/leave',
  action(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw httpError(400, 'Invalid station ID.');
    }
    const stationId = new mongoose.Types.ObjectId(req.params.id);
    const { sessionKey } = resolveListenerIdentity(req);
    await RadioListener.deleteOne({ sessionKey, stationId }).catch(() => {});
    void import('../../realtime/socketServer.js')
      .then(({ emitRadioPresence }) =>
        emitRadioPresence({ stationId: String(stationId), action: 'leave', timestamp: Date.now() })
      )
      .catch(() => {});
    res.json({ data: { active: false } });
  })
);

export default router;
