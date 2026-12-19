import mongoose from 'mongoose';
import Media from '../../models/Media.js';
import Album from '../../models/Album.js';
import Playlist from '../../models/Playlist.js';
import Product from '../../models/Products.js';
import { httpError } from '../../utils/security.js';

const ENTITY_CONFIG = {
  media: {
    model: Media,
    supportsSchedule: true,
    supportsFeatured: false,
    filter: { isDeleted: { $ne: true } },
    select: 'title type artistName thumbnailUrl isPublished reviewStatus transcodingStatus editorialPriority scheduledPublishAt releaseDate',
    sort: { editorialPriority: -1, releaseDate: -1, _id: -1 },
  },
  album: {
    model: Album,
    supportsSchedule: true,
    supportsFeatured: false,
    filter: { isDeleted: { $ne: true } },
    select: 'title albumType artistName coverUrl isPublished reviewStatus editorialPriority scheduledPublishAt releaseDate',
    sort: { editorialPriority: -1, releaseDate: -1, _id: -1 },
  },
  playlist: {
    model: Playlist,
    supportsSchedule: false,
    supportsFeatured: true,
    filter: { isActive: { $ne: false } },
    select: 'name creatorType visibility thumbnailUrl isFeatured editorialPriority createdAt',
    sort: { isFeatured: -1, editorialPriority: -1, createdAt: -1 },
  },
  product: {
    model: Product,
    supportsSchedule: false,
    supportsFeatured: true,
    filter: { isActive: { $ne: false } },
    select: 'name category price stock images isFeatured editorialPriority createdAt',
    sort: { isFeatured: -1, editorialPriority: -1, createdAt: -1 },
  },
};

export function clampEditorialPriority(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw httpError(400, 'editorialPriority must be a valid number.');
  }
  return Math.max(-100, Math.min(1000, Math.round(num)));
}

export async function getEditorialMerchandisingOverview({ search = '' } = {}) {
  const escaped = String(search || '')
    .trim()
    .slice(0, 80)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = escaped ? new RegExp(escaped, 'i') : null;

  const [media, albums, playlists, products] = await Promise.all([
    Media.find({
      ...ENTITY_CONFIG.media.filter,
      ...(rx ? { $or: [{ title: rx }, { artistName: rx }] } : {}),
    })
      .select(ENTITY_CONFIG.media.select)
      .sort(ENTITY_CONFIG.media.sort)
      .limit(40)
      .lean(),
    Album.find({
      ...ENTITY_CONFIG.album.filter,
      ...(rx ? { $or: [{ title: rx }, { artistName: rx }] } : {}),
    })
      .select(ENTITY_CONFIG.album.select)
      .sort(ENTITY_CONFIG.album.sort)
      .limit(30)
      .lean(),
    Playlist.find({
      ...ENTITY_CONFIG.playlist.filter,
      ...(rx ? { name: rx } : {}),
    })
      .select(ENTITY_CONFIG.playlist.select)
      .sort(ENTITY_CONFIG.playlist.sort)
      .limit(30)
      .lean(),
    Product.find({
      ...ENTITY_CONFIG.product.filter,
      ...(rx ? { $or: [{ name: rx }, { category: rx }] } : {}),
    })
      .select(ENTITY_CONFIG.product.select)
      .sort(ENTITY_CONFIG.product.sort)
      .limit(30)
      .lean(),
  ]);

  return {
    media,
    albums,
    playlists,
    products,
  };
}

export async function updateEditorialPlacement({
  entityType,
  id,
  editorialPriority,
  isFeatured,
  scheduledPublishAt,
}) {
  const cfg = ENTITY_CONFIG[entityType];
  if (!cfg) {
    throw httpError(400, 'Invalid merchandising entityType. Use media, album, playlist, or product.');
  }
  if (!mongoose.isValidObjectId(id)) {
    throw httpError(400, 'Invalid entity ID.');
  }

  const patch = {};
  if (editorialPriority !== undefined) {
    patch.editorialPriority = clampEditorialPriority(editorialPriority);
  }
  if (isFeatured !== undefined) {
    if (!cfg.supportsFeatured) {
      throw httpError(400, `${entityType} does not support isFeatured.`);
    }
    patch.isFeatured = Boolean(isFeatured);
  }
  if (scheduledPublishAt !== undefined) {
    if (!cfg.supportsSchedule) {
      throw httpError(400, `${entityType} does not support scheduled drops.`);
    }
    if (!scheduledPublishAt) {
      patch.scheduledPublishAt = null;
    } else {
      const parsed = new Date(scheduledPublishAt);
      if (Number.isNaN(parsed.getTime())) {
        throw httpError(400, 'Invalid scheduledPublishAt timestamp.');
      }
      patch.scheduledPublishAt = parsed;
    }
  }

  if (Object.keys(patch).length === 0) {
    throw httpError(400, 'Provide editorialPriority, isFeatured, or scheduledPublishAt to update.');
  }

  const updated = await cfg.model
    .findByIdAndUpdate(id, { $set: patch }, { new: true, runValidators: true })
    .select(cfg.select)
    .lean();

  if (!updated) {
    throw httpError(404, `${entityType} item not found.`);
  }

  return updated;
}
