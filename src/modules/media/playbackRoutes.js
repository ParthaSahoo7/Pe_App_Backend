import { S3Client } from '@aws-sdk/client-s3';
import { downloadRenditions } from '../../domain/downloadRenditions.js';
import { resolveAccessibleImageUrl } from '../../utils/s3ImageUrl.js';
import { mediaAccess } from '../../domain/entitlements.js';
import Preferences from '../../models/ExperiencePreferences.js';
import Media from '../../models/Media.js';
import { publicMedia } from '../../domain/catalog.js';
import express from 'express';
import mongoose from 'mongoose';
import authorizeUser from '../../middlewares/authorizeUser.js';
import { createMediaGrant } from './playbackService.js';
import { getEntitlements } from '../subscription/entitlementService.js';
import Progress from '../../models/PlaybackProgress.js';
import { httpError } from '../../utils/security.js';
import HeroBanner from '../../models/HeroBanner.js';
import { filterContinueWatchingRows, recordProgressTelemetry } from '../analytics/eventTracker.js';
const router = express.Router();
let cachedS3Client = null;
function getS3Client() {
  if (cachedS3Client) return cachedS3Client;
  const region = process.env.AWS_REGION?.trim();
  if (!region) return null;
  cachedS3Client = new S3Client({ region });
  return cachedS3Client;
}
router.use(['/me/entitlements', '/playback-sessions', '/download-grants', '/download-options', '/playback-progress', '/continue-watching'], authorizeUser);
const action = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const id = value => { if (!mongoose.isValidObjectId(value)) throw httpError(400, 'Invalid media ID.'); return value; };
router.get('/me/entitlements', action(async (req, res) => res.json({ data: await getEntitlements(req.user.userId) })));
router.post('/playback-sessions', action(async (req, res) => res.json({ data: await createMediaGrant(req.user.userId, id(req.body.mediaId), {streamQuality:req.body.streamQuality||'auto'}) })));
router.get('/download-options/:mediaId', action(async(req,res)=>{
 const media=await Media.findById(id(req.params.mediaId)).lean(),entitlement=await getEntitlements(req.user.userId);
 const denied=mediaAccess(media,entitlement,{download:true});if(denied)throw httpError(403,'Downloads are unavailable for this content or plan.',denied);
 res.json({data:downloadRenditions(media,entitlement.capabilities).map(({quality,label,bytes})=>({quality,label,bytes}))});
}));
router.post('/download-grants', action(async (req, res) => res.json({ data: await createMediaGrant(req.user.userId, id(req.body.mediaId), { download: true, quality: typeof req.body.quality==='string'?req.body.quality:'auto' }) })));
router.post('/playback-progress', action(async (req, res) => {
  const { position, duration } = req.body;
  if (!Number.isFinite(position) || !Number.isFinite(duration) || position < 0 || duration <= 0 || position > duration) throw httpError(400, 'Invalid progress.');
  const mediaId=id(req.body.mediaId);
  const media = await Media.findOne({_id:mediaId,...publicMedia()}).select('artist type duration').lean();
  if(!media)throw httpError(404,'Content unavailable.');
  const saveHistory = (await Preferences.findOne({userId:req.user.userId}).lean())?.saveHistory !== false;
  const prevProgress = saveHistory
    ? await Progress.findOne({ userId: req.user.userId, mediaId }).select('position updatedAt').lean()
    : null;
  if (!saveHistory) {
    void recordProgressTelemetry({ userId: undefined, media, prevProgress: null, position: Math.min(position, 15), duration, saveHistory: false });
    return res.json({data:{saved:false}});
  }
  await Progress.findOneAndUpdate({ userId: req.user.userId, mediaId }, { $set: { position, duration } }, { upsert: true, runValidators: true });
  void recordProgressTelemetry({ userId: req.user.userId, media, prevProgress, position, duration, saveHistory: true });
  res.json({ data: { saved: true } });
}));
router.get('/playback-progress/:mediaId', action(async (req, res) => {
 const mediaId=id(req.params.mediaId);
 if(!await Media.exists({_id:mediaId,...publicMedia()}))throw httpError(404,'Content unavailable.');
 if((await Preferences.findOne({userId:req.user.userId}).lean())?.saveHistory===false)return res.json({data:null});
 res.json({data:await Progress.findOne({userId:req.user.userId,mediaId}).select('position duration updatedAt -_id').lean()});
}));
router.get('/continue-watching', action(async (req, res) => {
  const includeCompleted = req.query.includeCompleted === 'true';
  const rows = await Progress.find({ userId: req.user.userId })
    .sort({ updatedAt: -1 })
    .limit(50)
    .populate({ path: 'mediaId', select: 'title type thumbnailUrl duration isPublished isActive', match: publicMedia() })
    .lean();
  res.json({ data: filterContinueWatchingRows(rows, { includeCompleted }).slice(0, 20) });
}));
router.get('/billboards', action(async (req, res) => {
  const banners = await HeroBanner.find({ isActive: true })
    .sort({ order: 1, createdAt: -1 })
    .populate({
      path: 'mediaId',
      select: 'title type description thumbnailUrl duration streamUrl hlsUrl isPublished isActive'
    })
    .lean();

  const s3Client = getS3Client();
  const resolvedBanners = await Promise.all(
    banners.map(async (banner) => {
      const resolvedImageUrl = banner.imageUrl
        ? await resolveAccessibleImageUrl(banner.imageUrl, s3Client)
        : '';
      let resolvedMedia = banner.mediaId;
      if (resolvedMedia && typeof resolvedMedia === 'object' && resolvedMedia.thumbnailUrl) {
        resolvedMedia = {
          ...resolvedMedia,
          thumbnailUrl: await resolveAccessibleImageUrl(resolvedMedia.thumbnailUrl, s3Client),
        };
      }
      return {
        ...banner,
        ...(resolvedImageUrl ? { imageUrl: resolvedImageUrl } : {}),
        mediaId: resolvedMedia,
      };
    })
  );

  res.json({ data: resolvedBanners });
}));
export default router;
