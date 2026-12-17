import mongoose from 'mongoose';
import UserBlock from '../../models/UserBlock.js';

export function buildBlockFilterQuery({ blockedUserIds = [], blockedArtistIds = [] } = {}) {
  const andConditions = [];
  if (blockedUserIds.length > 0) {
    andConditions.push({ uploadedBy: { $nin: blockedUserIds } });
  }
  if (blockedArtistIds.length > 0) {
    andConditions.push({ artist: { $nin: blockedArtistIds } });
  }
  return andConditions;
}

export async function getBlockedContext(userId, BlockModel = UserBlock) {
  if (!userId || !mongoose.isValidObjectId(String(userId))) {
    return { blockedUserIds: [], blockedArtistIds: [] };
  }

  const rows = await BlockModel.find({
    blockerId: userId,
    isActive: true,
  })
    .select('blockedUserId blockedArtistId')
    .lean();

  const userSet = new Map();
  const artistSet = new Map();

  for (const row of rows) {
    if (row.blockedUserId) {
      userSet.set(String(row.blockedUserId), row.blockedUserId);
    }
    if (row.blockedArtistId) {
      artistSet.set(String(row.blockedArtistId), row.blockedArtistId);
    }
  }

  return {
    blockedUserIds: [...userSet.values()],
    blockedArtistIds: [...artistSet.values()],
  };
}

export function buildSupportTicketCode(docId) {
  const raw = String(docId || '').trim();
  const tail = raw.length >= 6 ? raw.slice(-6).toUpperCase() : raw.toUpperCase() || '000000';
  return `MCR-${tail}`;
}
