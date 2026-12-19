import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import authorizeUser from '../../middlewares/authorizeUser.js';
import { httpError } from '../../utils/security.js';
import Media from '../../models/Media.js';
import ProductReview from '../../models/ProductReview.js';
import Artist from '../../models/Artist.js';
import UserAuth from '../../models/UserAuth.js';
import UserFollowArtist from '../../models/UserFollowArtist.js';
import ContentReport, {
  REPORT_REASONS,
  REPORT_TARGET_TYPES,
} from '../../models/ContentReport.js';
import UserBlock from '../../models/UserBlock.js';
import SupportMessage from '../../models/SupportMessage.js';
import transporter from '../../utils/emailTransporter.js';
import { getSenderAddress } from '../../utils/emailServices.js';
import { loadPlatformSettings } from '../admin/platformConfigService.js';
import { dispatchOpsAlert } from '../admin/opsAlertService.js';
import { buildSupportTicketCode, getBlockedContext } from './safetyHelpers.js';

const router = express.Router();
const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const parseId = (value, label = 'ID') => {
  if (typeof value !== 'string' || !mongoose.isValidObjectId(value)) {
    throw httpError(400, `Invalid ${label}.`);
  }
  return value;
};

function tryDecodeBearerUserId(req) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET_KEY, {
      algorithms: ['HS256'],
    });
    return decoded?.userId ? String(decoded.userId) : null;
  } catch {
    return null;
  }
}

async function resolveTargetMetadata(targetType, targetId) {
  if (targetType === 'media') {
    const media = await Media.findById(targetId)
      .populate('artist', 'name ownerId')
      .populate('uploadedBy', 'username firstName lastName')
      .lean();
    if (!media || media.isDeleted) {
      throw httpError(404, 'Reported media could not be found.');
    }
    const authorName =
      media.artistName ||
      media.artist?.name ||
      media.uploadedBy?.username ||
      'Creator';
    return {
      targetMediaType: media.type || 'music',
      reportedUserId: media.uploadedBy?._id || media.uploadedBy || media.artist?.ownerId || null,
      reportedArtistId: media.artist?._id || media.artist || null,
      productId: null,
      snapshot: {
        title: media.title || 'Untitled Media',
        subtitle: `${String(media.type || 'music').toUpperCase()} · ${authorName}`,
        comment: String(media.description || '').slice(0, 300),
        authorName,
        previewUrl: media.thumbnailUrl || '',
      },
    };
  }

  if (targetType === 'review') {
    const review = await ProductReview.findById(targetId)
      .populate('productId', 'name images')
      .lean();
    if (!review) {
      throw httpError(404, 'Reported review could not be found.');
    }
    return {
      targetMediaType: null,
      reportedUserId: review.userId || null,
      reportedArtistId: null,
      productId: review.productId?._id || review.productId || null,
      snapshot: {
        title: review.productId?.name
          ? `Review on ${review.productId.name}`
          : 'Merchandise Review',
        subtitle: `${review.rating || 5}★ by ${review.userName || 'Music Fan'}`,
        comment: String(review.comment || '').slice(0, 500),
        authorName: review.userName || 'Music Fan',
        previewUrl: review.productId?.images?.[0] || '',
      },
    };
  }

  if (targetType === 'artist') {
    const artist = await Artist.findById(targetId).lean();
    if (!artist) {
      throw httpError(404, 'Reported artist could not be found.');
    }
    return {
      targetMediaType: null,
      reportedUserId: artist.ownerId || null,
      reportedArtistId: artist._id,
      productId: null,
      snapshot: {
        title: artist.name || 'Artist Profile',
        subtitle: Array.isArray(artist.genres) && artist.genres.length
          ? artist.genres.join(', ')
          : 'Artist',
        comment: String(artist.bio || '').slice(0, 300),
        authorName: artist.name || 'Artist',
        previewUrl: artist.profilePicture || '',
      },
    };
  }

  const user = await UserAuth.findById(targetId)
    .select('username firstName lastName email isDeleted')
    .lean();
  if (!user || user.isDeleted) {
    throw httpError(404, 'Reported account could not be found.');
  }
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return {
    targetMediaType: null,
    reportedUserId: user._id,
    reportedArtistId: null,
    productId: null,
    snapshot: {
      title: fullName || user.username || 'User Account',
      subtitle: `@${user.username || 'user'}`,
      comment: '',
      authorName: fullName || user.username || 'User',
      previewUrl: '',
    },
  };
}

async function applyBlock({ blockerId, targetKind, targetId, reason = '' }) {
  if (!['artist', 'user'].includes(targetKind)) {
    throw httpError(400, 'targetKind must be "artist" or "user".');
  }
  parseId(targetId, 'targetId');

  let blockedUserId = null;
  let blockedArtistId = null;
  let snapshot = { name: '', avatarUrl: '' };

  if (targetKind === 'artist') {
    const artist = await Artist.findById(targetId).select('name profilePicture ownerId isActive').lean();
    if (!artist) throw httpError(404, 'Artist not found.');
    if (artist.ownerId && String(artist.ownerId) === String(blockerId)) {
      throw httpError(400, 'You cannot block your own artist profile.');
    }
    blockedArtistId = artist._id;
    blockedUserId = artist.ownerId || null;
    snapshot = { name: artist.name || 'Artist', avatarUrl: artist.profilePicture || '' };
  } else {
    if (String(targetId) === String(blockerId)) {
      throw httpError(400, 'You cannot block your own account.');
    }
    const targetUser = await UserAuth.findById(targetId)
      .select('username firstName lastName isDeleted')
      .lean();
    if (!targetUser || targetUser.isDeleted) throw httpError(404, 'User not found.');
    const linkedArtist = await Artist.findOne({ ownerId: targetUser._id })
      .select('_id name profilePicture')
      .lean();
    blockedUserId = targetUser._id;
    blockedArtistId = linkedArtist?._id || null;
    const fullName = [targetUser.firstName, targetUser.lastName].filter(Boolean).join(' ').trim();
    snapshot = {
      name: fullName || linkedArtist?.name || targetUser.username || 'User',
      avatarUrl: linkedArtist?.profilePicture || '',
    };
  }

  const cleanReason = String(reason || '').trim().slice(0, 500);
  const query =
    targetKind === 'artist'
      ? { blockerId, blockedArtistId }
      : { blockerId, blockedUserId };

  const blockDoc = await UserBlock.findOneAndUpdate(
    query,
    {
      $set: {
        blockerId,
        targetKind,
        blockedUserId,
        blockedArtistId,
        reason: cleanReason,
        snapshot,
        isActive: true,
      },
    },
    { upsert: true, new: true }
  ).lean();

  if (blockedArtistId) {
    await UserFollowArtist.updateMany(
      { userId: blockerId, artistId: blockedArtistId, isActive: true },
      { $set: { isActive: false } }
    );
  }

  return blockDoc;
}

// Public-capable Contact Us endpoint (captures userId automatically when signed in)
router.post(
  '/contact',
  action(async (req, res) => {
    const authUserId = tryDecodeBearerUserId(req);
    const {
      email = '',
      name = '',
      topic = 'General Support',
      subject = '',
      message = '',
      platform = '',
      appVersion = '',
    } = req.body || {};

    let resolvedEmail = String(email || '').trim().toLowerCase();
    let resolvedName = String(name || '').trim();

    if (authUserId && (!resolvedEmail || !resolvedName)) {
      const authUser = await UserAuth.findById(authUserId)
        .select('email username firstName lastName')
        .lean();
      if (authUser) {
        if (!resolvedEmail && authUser.email) resolvedEmail = String(authUser.email).toLowerCase();
        if (!resolvedName) {
          resolvedName =
            [authUser.firstName, authUser.lastName].filter(Boolean).join(' ').trim() ||
            authUser.username ||
            'Listener';
        }
      }
    }

    if (!resolvedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedEmail)) {
      throw httpError(400, 'Please enter a valid contact email address.');
    }
    const cleanTopic = String(topic || 'General Support').trim().slice(0, 120) || 'General Support';
    const cleanSubject = String(subject || '').trim().slice(0, 200);
    const cleanMessage = String(message || '').trim().slice(0, 3000);
    if (!cleanSubject) throw httpError(400, 'Please enter a subject for your message.');
    if (cleanMessage.length < 10) {
      throw httpError(400, 'Please describe your issue or question (at least 10 characters).');
    }

    const doc = await SupportMessage.create({
      userId: authUserId || null,
      name: resolvedName.slice(0, 120),
      email: resolvedEmail.slice(0, 180),
      topic: cleanTopic,
      subject: cleanSubject,
      message: cleanMessage,
      platform: String(platform || '').trim().slice(0, 40),
      appVersion: String(appVersion || '').trim().slice(0, 40),
    });

    const ticketNumber = buildSupportTicketCode(doc._id);
    let emailSent = false;

    try {
      const platformCfg = await loadPlatformSettings().catch(() => null);
      const supportInbox =
        String(platformCfg?.legal?.supportEmail || '').trim() ||
        String(process.env.SUPPORT_EMAIL || '').trim() ||
        'jamezbrooks@gmail.com';
      if (supportInbox && transporter?.sendMail) {
        await transporter.sendMail({
          from: getSenderAddress(),
          to: supportInbox,
          replyTo: resolvedEmail,
          subject: `[${ticketNumber}] [${cleanTopic}] ${cleanSubject}`,
          text:
            `New in-app support message (${ticketNumber})\n\n` +
            `From: ${resolvedName || 'User'} <${resolvedEmail}>\n` +
            `Topic: ${cleanTopic}\n` +
            `Platform: ${platform || 'mobile'} ${appVersion || ''}\n` +
            `User ID: ${authUserId || 'Guest'}\n\n` +
            `${cleanMessage}\n`,
        });
        emailSent = true;
      }
    } catch {
      // Stored safely in SupportMessage even if SMTP is temporarily unavailable
    }

    res.status(201).json({
      data: {
        _id: doc._id,
        ticketNumber,
        emailSent,
        status: doc.status,
        createdAt: doc.createdAt,
      },
      message: `Support request ${ticketNumber} received.`,
    });
  })
);

router.use(authorizeUser);

router.post(
  '/reports',
  action(async (req, res) => {
    const reporterId = req.user.userId;
    const {
      targetType,
      targetId,
      reason,
      details = '',
      alsoBlock = false,
    } = req.body || {};

    if (!REPORT_TARGET_TYPES.includes(targetType)) {
      throw httpError(400, 'Invalid report targetType.');
    }
    parseId(targetId, 'targetId');
    if (!REPORT_REASONS.includes(reason)) {
      throw httpError(400, 'Please choose a valid report reason.');
    }

    const meta = await resolveTargetMetadata(targetType, targetId);
    if (meta.reportedUserId && String(meta.reportedUserId) === String(reporterId)) {
      throw httpError(400, 'You cannot report your own content or review.');
    }

    const existing = await ContentReport.findOne({
      reporterId,
      targetType,
      targetId,
      status: { $in: ['open', 'under_review'] },
    }).lean();

    let reportDoc = existing;
    let alreadyReported = Boolean(existing);

    if (!existing) {
      reportDoc = await ContentReport.create({
        reporterId,
        targetType,
        targetId,
        targetMediaType: meta.targetMediaType,
        reportedUserId: meta.reportedUserId,
        reportedArtistId: meta.reportedArtistId,
        productId: meta.productId,
        reason,
        details: String(details || '').trim().slice(0, 2000),
        snapshot: meta.snapshot,
      });
      void dispatchOpsAlert({
        type: 'report',
        title: `New UGC Report (${targetType}): ${meta.snapshot?.title || targetId}`,
        details: `Reason: ${reason}${details ? `\nDetails: ${String(details).slice(0, 300)}` : ''}\nReview in Admin Moderation to uphold the 24-hour SLA.`,
        severity: 'critical',
      });
    }

    let blocked = false;
    if (alsoBlock) {
      if (meta.reportedArtistId) {
        await applyBlock({
          blockerId: reporterId,
          targetKind: 'artist',
          targetId: String(meta.reportedArtistId),
          reason: `Blocked on report (${reason})`,
        });
        blocked = true;
      } else if (meta.reportedUserId) {
        await applyBlock({
          blockerId: reporterId,
          targetKind: 'user',
          targetId: String(meta.reportedUserId),
          reason: `Blocked on report (${reason})`,
        });
        blocked = true;
      }
    }

    res.status(alreadyReported ? 200 : 201).json({
      data: {
        report: reportDoc,
        alreadyReported,
        blocked,
      },
      message: alreadyReported
        ? 'You have already reported this item. Our moderation team is reviewing it.'
        : 'Thank you. Your report has been submitted for review.',
    });
  })
);

router.get(
  '/reports/mine',
  action(async (req, res) => {
    const items = await ContentReport.find({ reporterId: req.user.userId })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    res.json({ data: items });
  })
);

router.get(
  '/blocks',
  action(async (req, res) => {
    const [ctx, rows] = await Promise.all([
      getBlockedContext(req.user.userId),
      UserBlock.find({ blockerId: req.user.userId, isActive: true })
        .populate('blockedArtistId', 'name profilePicture genres isActive')
        .populate('blockedUserId', 'username firstName lastName')
        .sort({ updatedAt: -1 })
        .lean(),
    ]);

    const items = rows.map((row) => ({
      _id: row._id,
      targetKind: row.targetKind,
      targetId:
        row.targetKind === 'artist'
          ? String(row.blockedArtistId?._id || row.blockedArtistId || '')
          : String(row.blockedUserId?._id || row.blockedUserId || ''),
      name:
        row.targetKind === 'artist'
          ? row.blockedArtistId?.name || row.snapshot?.name || 'Artist'
          : [row.blockedUserId?.firstName, row.blockedUserId?.lastName]
              .filter(Boolean)
              .join(' ')
              .trim() ||
            row.blockedUserId?.username ||
            row.snapshot?.name ||
            'User',
      avatarUrl: row.blockedArtistId?.profilePicture || row.snapshot?.avatarUrl || '',
      createdAt: row.createdAt,
    }));

    res.json({
      data: {
        items,
        blockedUserIds: ctx.blockedUserIds.map(String),
        blockedArtistIds: ctx.blockedArtistIds.map(String),
      },
    });
  })
);

router.post(
  '/blocks',
  action(async (req, res) => {
    const { targetKind, targetId, reason = '' } = req.body || {};
    const blockDoc = await applyBlock({
      blockerId: req.user.userId,
      targetKind,
      targetId,
      reason,
    });
    res.status(201).json({
      data: { blocked: true, block: blockDoc },
      message: `${blockDoc.snapshot?.name || 'Account'} has been blocked.`,
    });
  })
);

router.delete(
  '/blocks/:targetKind/:targetId',
  action(async (req, res) => {
    const { targetKind, targetId } = req.params;
    if (!['artist', 'user'].includes(targetKind)) {
      throw httpError(400, 'Invalid block targetKind.');
    }
    parseId(targetId, 'targetId');

    const query =
      targetKind === 'artist'
        ? { blockerId: req.user.userId, blockedArtistId: targetId }
        : { blockerId: req.user.userId, blockedUserId: targetId };

    await UserBlock.updateMany(query, { $set: { isActive: false } });
    res.json({ data: { blocked: false } });
  })
);

export default router;
