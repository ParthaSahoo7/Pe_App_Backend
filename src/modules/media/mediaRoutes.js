import approvedUploader from '../../middlewares/approvedUploader.js';
// const express = require('express');
// const { check } = require('express-validator');
// const authorizeUser = require('../../middlewares/authorizeUser');
// const mediaController = require('./mediaControllers');
import express from 'express';
import { check } from 'express-validator';
import authorizeUser, { requireRole } from '../../middlewares/authorizeUser.js';
import mediaController from './mediaControllers.js';
import Media from '../../models/Media.js';
import { reconcileMedia } from './ingestService.js';
import { emitToAdmins } from '../../realtime/socketServer.js';
import {
  normalizeMediaConvertWebhookPayload,
  verifyWebhookSecret,
} from '../../realtime/realtimeHelpers.js';

const router = express.Router();

// Signed webhook for AWS EventBridge / MediaConvert job completion events
router.post('/mediaconvert-webhook', async (req, res, next) => {
  try {
    if (!verifyWebhookSecret(req.headers, process.env.MEDIA_CONVERT_WEBHOOK_SECRET || '')) {
      return res.status(401).json({ message: 'Unauthorized webhook request.', code: 'INVALID_WEBHOOK_SECRET' });
    }
    const parsed = normalizeMediaConvertWebhookPayload(req.body);
    if (!parsed) {
      return res.status(400).json({ message: 'Invalid MediaConvert webhook payload.', code: 'INVALID_PAYLOAD' });
    }

    const media = await Media.findOne({ mediaConvertJobId: parsed.jobId }).select('_id transcodingStatus');
    if (!media) {
      return res.json({ data: { handled: false, jobId: parsed.jobId } });
    }

    if (parsed.status === 'completed' || parsed.status === 'failed') {
      await reconcileMedia(media._id);
    } else if (parsed.status === 'processing' && media.transcodingStatus === 'pending') {
      media.transcodingStatus = 'processing';
      await media.save();
      emitToAdmins('media:transcode', {
        mediaId: String(media._id),
        transcodingStatus: 'processing',
        timestamp: Date.now(),
      });
    }

    return res.json({ data: { handled: true, mediaId: String(media._id), status: parsed.status } });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/initiate-upload', 
  authorizeUser, requireRole('admin', 'artist'), approvedUploader,
  [
    check('filename', 'Filename is required').notEmpty(),
    check('contentType', 'Content Type is required').notEmpty(),
  ],
  mediaController.initiateUploadController
);

// Initiate thumbnail upload to get presigned URL
router.post(
  '/initiate-thumbnail-upload',
  authorizeUser, requireRole('admin'),
  [
    check('mediaId', 'Media ID must be valid if provided').optional().isMongoId(),
    check('filename', 'Filename is required').notEmpty(),
    check('contentType', 'Content Type is required').notEmpty(),
  ],
  mediaController.initiateThumbnailUploadController
);

// Complete thumbnail upload
router.post(
  '/thumbnail-upload',
  authorizeUser, requireRole('admin'),
  [
    check('mediaId', 'Media ID is required').isMongoId(),
    check('key', 'S3 key is required').notEmpty(),
  ],
  mediaController.uploadThumbnailController
);

router.post(
  '/presigned-urls',
  authorizeUser, requireRole('admin', 'artist'), approvedUploader,
  [
    check('uploadId', 'Upload ID is required').notEmpty(),
    check('key', 'S3 key is required').notEmpty(),
    check('partNumbers', 'Part count must be 1-10000').custom((value, { req }) => {
      const count = Number(value ?? req.body?.partCount ?? req.body?.count);
      if (!Number.isInteger(count) || count < 1 || count > 10000) {
        throw new Error('Part count must be 1-10000');
      }
      req.body.partNumbers = count;
      return true;
    }),
  ],
  mediaController.getPresignedUrlsController
);

router.post(
  '/complete-upload',
  authorizeUser, requireRole('admin', 'artist'), approvedUploader,
  [
    check('uploadId', 'Upload ID is required').notEmpty(),
    check('key', 'S3 key is required').notEmpty(),
    check('title', 'Title is required').notEmpty(),
    check('type', 'Media type is required').isIn(['movie', 'music', 'podcast']),
    check('parts', 'Parts must be an array').isArray({ min: 1 }),
    check('lyricsText', 'Lyrics must be text').optional().isString(),
  ],
  mediaController.completeUploadController
);

router.post(
  '/abort-upload',
  authorizeUser, requireRole('admin', 'artist'), approvedUploader,
  [
    check('uploadId', 'Upload ID is required').notEmpty(),
    check('key', 'S3 key is required').notEmpty(),
  ],
  mediaController.abortUploadController
);

router.post(
  '/media-access-url',
  authorizeUser,
  [
    check('mediaId', 'Media ID is required').isMongoId(),
    check('variantResolution', 'Variant resolution is required').optional().isIn(['240p', '480p', '720p', '1080p', '4K']),
  ],
  mediaController.getMediaAccessUrlController
);

router.get(
  '/all',
  authorizeUser,
  mediaController.getAllMediaController
);

router.get(
  '/:id',
  authorizeUser,
  [check('id', 'Valid media ID is required').isMongoId()],
  mediaController.getMediaByIdController
);

router.put(
  '/:id',
  authorizeUser, requireRole('admin'),
  (req,res)=>res.status(409).json({message:'Use the studio review and publishing routes for content changes.'}),
  [
    check('id', 'Valid media ID is required').isMongoId(),
    check('title', 'Title must be a string').optional().isString(),
    check('description', 'Description must be a string').optional().isString(),
    check('visibility', 'Invalid visibility').optional().isIn(['public', 'private', 'unlisted']),
    check('genres', 'Genres must be a string').optional().isString(),
    check('tags', 'Tags must be a string').optional().isString(),
  ],
  mediaController.updateMediaController
);

router.delete(
  '/:id',
  authorizeUser, requireRole('admin'),
  (req,res)=>res.status(409).json({message:'Use the studio review and publishing routes for content changes.'}),
  [check('id', 'Valid mediaId is required').isMongoId()],
  mediaController.deleteMediaController
);

router.post(
  '/thumbnail-upload',
  authorizeUser, requireRole('admin'),
  [
    check('mediaId', 'Media ID is required').isMongoId(),
    check('thumbnailUrl', 'Thumbnail URL is required').notEmpty(),
  ],
  mediaController.uploadThumbnailController
)

export default router;