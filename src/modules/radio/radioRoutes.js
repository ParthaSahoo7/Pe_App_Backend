import express from 'express';
import mongoose from 'mongoose';
import RadioStation from '../../models/RadioStation.js';
import Media from '../../models/Media.js';
import { publicMedia } from '../../domain/catalog.js';
import { httpError } from '../../utils/security.js';

const router = express.Router();
const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

const DEFAULT_STATIONS = [
  {
    name: 'Top Hits 24/7',
    tagline: 'Chart-toppers, infectious hooks, and modern pop essentials.',
    genre: 'pop',
    color: '#FF725E',
    badge: 'POPULAR',
    listeners: '18.4k',
    order: 1,
    coverImage: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=800',
  },
  {
    name: 'Lo-Fi Beats & Chill',
    tagline: 'Mellow chillhop, ambient grooves, and low-tempo beats.',
    genre: 'lofi',
    color: '#6C5CE7',
    badge: 'CHILL',
    listeners: '12.8k',
    order: 2,
    coverImage: 'https://images.unsplash.com/photo-1518609878373-06d740f60d8b?w=800',
  },
  {
    name: 'Urban & Hip-Hop',
    tagline: 'Heavy 808s, street anthems, and modern lyrical heat.',
    genre: 'hip-hop',
    color: '#FD79A8',
    badge: 'TRENDING',
    listeners: '21.5k',
    order: 3,
    coverImage: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=800',
  },
  {
    name: 'Electric Energy & Dance',
    tagline: 'High-energy progressive house, techno, and electronic.',
    genre: 'electronic',
    color: '#00CEC9',
    badge: 'LIVE',
    listeners: '15.1k',
    order: 4,
    coverImage: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=800',
  },
  {
    name: 'Classic & Indie Rock',
    tagline: 'Driven electric guitars, garage anthems, and rock classics.',
    genre: 'rock',
    color: '#E17055',
    badge: 'RETRO',
    listeners: '9.3k',
    order: 5,
    coverImage: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=800',
  },
  {
    name: 'Smooth Jazz & Soul',
    tagline: 'Warm saxophone, neo-soul keys, and timeless jazz classics.',
    genre: 'jazz',
    color: '#FDCB6E',
    badge: 'SMOOTH',
    listeners: '7.6k',
    order: 6,
    coverImage: 'https://images.unsplash.com/photo-1511192336575-5a79af67a629?w=800',
  },
  {
    name: 'Acoustic Sessions',
    tagline: 'Intimate unplugged guitars, raw vocals, and folk harmonies.',
    genre: 'acoustic',
    color: '#2ED573',
    badge: 'UNPLUGGED',
    listeners: '11.2k',
    order: 7,
    coverImage: 'https://images.unsplash.com/photo-1510915361894-db8b60106cb1?w=800',
  },
];

async function seedStationsIfEmpty() {
  const count = await RadioStation.countDocuments();
  if (count === 0) {
    await RadioStation.insertMany(DEFAULT_STATIONS);
  }
}

// Public: Get all active radio stations with populated queue tracks
router.get(
  '/stations',
  action(async (req, res) => {
    await seedStationsIfEmpty();
    const stations = await RadioStation.find({ isActive: true })
      .populate({
        path: 'curatedMediaIds',
        match: publicMedia(),
        select: 'title type thumbnailUrl mediaUrl isPremium genres tags duration',
        populate: { path: 'uploadedBy', select: 'username' },
      })
      .sort({ order: 1, createdAt: 1 })
      .lean();

    // Attach dynamic tracks if curatedMediaIds is empty
    const catalogMusic = await Media.find({ ...publicMedia(), type: 'music' })
      .select('title type thumbnailUrl mediaUrl isPremium genres tags duration')
      .populate('uploadedBy', 'username')
      .limit(30)
      .lean();

    const result = stations.map((st) => {
      let tracks = st.curatedMediaIds && st.curatedMediaIds.length > 0 ? st.curatedMediaIds : [];
      if (tracks.length === 0 && catalogMusic.length > 0) {
        // Find genre matches or fallback to catalog
        const genreMatches = catalogMusic.filter((m) =>
          (m.genres || []).some((g) => g.toLowerCase().includes(st.genre.toLowerCase()))
        );
        tracks = genreMatches.length > 0 ? genreMatches : catalogMusic;
      }
      return {
        ...st,
        tracks,
        trackCount: tracks.length,
      };
    });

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
    const station = await RadioStation.findById(req.params.id)
      .populate({
        path: 'curatedMediaIds',
        match: publicMedia(),
        select: 'title type thumbnailUrl mediaUrl isPremium genres tags duration',
        populate: { path: 'uploadedBy', select: 'username' },
      })
      .lean();

    if (!station) {
      throw httpError(404, 'Radio station not found.');
    }

    const fallbackTracks = await Media.find({ ...publicMedia(), type: 'music' })
      .select('title type thumbnailUrl mediaUrl isPremium genres tags duration')
      .populate('uploadedBy', 'username')
      .limit(30)
      .lean();

    const tracks =
      station.curatedMediaIds && station.curatedMediaIds.length > 0
        ? station.curatedMediaIds
        : fallbackTracks;

    res.json({ data: { ...station, tracks, trackCount: tracks.length } });
  })
);

export default router;
