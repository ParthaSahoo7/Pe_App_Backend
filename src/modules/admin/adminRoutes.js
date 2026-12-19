import Application from '../../models/ArtistApplication.js';
import Product from '../../models/Products.js';
import User from '../../models/UserAuth.js';
import UserProfile from '../../models/UserProfile.js';
import Playlist from '../../models/Playlist.js';
import ReleaseArtist from '../../models/Artist.js';
import UserFollowArtist from '../../models/UserFollowArtist.js';
import Device from '../../models/PushDevice.js';
import Delivery from '../../models/PushDelivery.js';
import ScheduledBroadcast from '../../models/ScheduledBroadcast.js';
import {
  queuePush,
  deliverPushes,
  distributeInAppBroadcast,
  resolveAudience,
  estimateReach,
} from '../push/pushService.js';
import {
  VALID_CATEGORIES,
  VALID_SEGMENTS,
  VALID_PLATFORMS,
  sanitizeHttpUrl,
  resolveChannelAndCategory,
  summarizeCampaignRows,
} from '../push/pushHelpers.js';
import {publicMedia} from '../../domain/catalog.js';
import {parseLyrics} from '../../domain/lyrics.js';
import express from 'express';
import mongoose from 'mongoose';
import authorizeUser,{requireRole} from '../../middlewares/authorizeUser.js';
import Media from '../../models/Media.js';
import ProductReview from '../../models/ProductReview.js';
import Session from '../../models/Session.js';
import transporter from '../../utils/emailTransporter.js';
import {
  getSenderAddress,
  renderDiagnosticTestEmail,
  sendOrderFulfillmentEmail,
  sendOrderRefundEmail,
  sendSubscriptionLifecycleEmail,
} from '../../utils/emailServices.js';
import { buildAdminEmailRegistry, getEmailScenarioById } from './emailRegistry.js';
import { recalculateProductRating } from '../store/storeServices.js';
import {
  getAdminOrderInvoice,
  emailOrderInvoice,
  sendInvoiceHttpResponse,
} from '../store/invoiceService.js';
import { escapeRegex, sanitizeCsvCell } from './analyticsHelpers.js';
import {
  buildAdminUsersFilter,
  resolveUsersSort,
  formatUsersDirectoryCsv,
} from './userDirectoryHelpers.js';
import {
  ALLOWED_ADMIN_PERMISSIONS,
  formatOrdersCsv,
  getSystemDiagnostics,
  loadPlatformSettings,
  updatePlatformSettings,
} from './platformConfigService.js';
import {
  ALLOWED_PLAN_NAMES,
  BOOLEAN_CAPABILITY_KEYS,
  DEFAULT_MEMBERSHIP_PLANS,
} from '../../domain/membershipCatalog.js';
import MediaVariant from '../../models/MediaVariant.js';
import Order from '../../models/Order.js';
import Payment from '../../models/Payment.js';
import Coupon from '../../models/Coupon.js';
import CourierIntegration from '../../models/CourierIntegration.js';
import StoreSettings from '../../models/StoreSettings.js';
import { loadStoreSettings } from '../store/taxService.js';
import {
  buildCarrierTrackingUrl,
  dispatchViaCourier,
  ensureDefaultCouriers,
  formatCourierForAdmin,
  sanitizeCourierEndpointUrl,
  testCourierConnection,
} from '../store/courierService.js';
import Subscription from '../../models/Subscription.js';
import UserSubscription from '../../models/UserSubscription.js';
import SubscriptionTransaction from '../../models/SubscriptionTransaction.js';
import { classifyPlanTransition } from '../../domain/subscriptionHelpers.js';
import Audit from '../../models/AuditEvent.js';
import ServerLog from '../../models/ServerLog.js';
import { mongoLogTransport } from '../../config/logger.js';
import HeroBanner from '../../models/HeroBanner.js';
import RadioStation from '../../models/RadioStation.js';
import { sanitizeStreamUrl } from '../../domain/radioCatalog.js';
import Address from '../../models/Address.js';
import EmailVerificationToken from '../../models/EmailVerificationToken.js';
import PasswordResetToken from '../../models/PasswordResetToken.js';
import {
  buildArchivedAccountPatch,
  purgeDeletedUserPii,
  resolveAvailableUsername,
  revokeUserAuthArtifacts,
} from '../auth/deletedAccountHelper.js';
import Notification from '../../models/Notification.js';
import ContentReport, { REPORT_STATUSES } from '../../models/ContentReport.js';
import SupportMessage from '../../models/SupportMessage.js';
import {httpError} from '../../utils/security.js';
import { invalidateCache } from '../../utils/cache.js';
import { reconcileIngest, submitMediaJob } from '../media/ingestService.js';
import { releaseInventory } from '../store/storeServices.js';
import { S3Client, GetObjectCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import analyticsRoutes from './analyticsRoutes.js';
import adminAlbumRoutes from '../album/adminAlbumRoutes.js';
import Album from '../../models/Album.js';
import { createPublicImagePresignedUpload, resolveAccessibleImageUrl } from '../../utils/s3ImageUrl.js';
import {
  bulkFulfillOrders,
  bulkUpdateProductStock,
  getAbandonedCarts,
  getStoreInventoryAlerts,
  sendCartRecovery,
} from './storeOpsService.js';
import { getOpsOverview, runOpsJob } from './opsScheduler.js';
import { sendTestOpsAlert } from './opsAlertService.js';
import {
  getSubscriptionChurnRadar,
  sendWinBackReminder,
} from './subscriptionOpsService.js';
import {
  getEditorialMerchandisingOverview,
  updateEditorialPlacement,
} from './merchandisingService.js';

const s3Client = new S3Client({ region: process.env.AWS_REGION });
const router = express.Router();
router.use(authorizeUser, requireRole('admin'));
router.use('/analytics', analyticsRoutes);
router.use('/albums', adminAlbumRoutes);
const action=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const id=value=>{if(!mongoose.isValidObjectId(value))throw httpError(400,'Invalid ID.');return value;};
const pick=(body,keys)=>Object.fromEntries(keys.filter(k=>body[k]!==undefined).map(k=>[k,body[k]]));
async function audited(req, action, target, fields, mutation, extraMeta = {}) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      result = await mutation(session);
      const targetType = extraMeta.targetType || (typeof action === 'string' ? action.split('.')[0] : 'system');
      const targetTitle = extraMeta.targetTitle || result?.title || result?.name || result?.stageName || result?.username || result?.email || undefined;
      const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || req.ip;
      const userAgent = req.headers['user-agent'] || undefined;

      await Audit.create([{
        actor: req.user.userId,
        action,
        target: String(target),
        targetType,
        targetTitle,
        fields: Array.isArray(fields) ? fields : [],
        ip: clientIp,
        userAgent,
        details: {
          note: typeof req.body.note === 'string' ? req.body.note.slice(0, 3000) : undefined,
          targetTitle,
          ...extraMeta.details,
        },
      }], { session });
    });
    return result;
  } finally {
    await session.endSession();
  }
}
router.get('/overview',action(async(req,res)=>{
 const [applications,review,processing,published,orders,artists,albums,openReports,openSupportMessages]=await Promise.all([Application.countDocuments({status:'pending'}),Media.countDocuments({reviewStatus:'pending'}),Media.countDocuments({transcodingStatus:{$in:['pending','processing']}}),Media.countDocuments({isPublished:true,reviewStatus:'approved'}),Order.countDocuments({status:'paid'}),ReleaseArtist.countDocuments({isActive:true}),Album.countDocuments({reviewStatus:'pending',isDeleted:{$ne:true}}),ContentReport.countDocuments({status:{$in:['open','under_review']}}),SupportMessage.countDocuments({status:{$in:['open','in_progress']}})]);res.json({data:{applications,review,processing,published,orders,artists,albums,openReports,openSupportMessages}});
}));
router.get('/artists', action(async (req, res) => {
  const artists = await ReleaseArtist.find()
    .populate('ownerId', 'username email')
    .sort({ updatedAt: -1 })
    .limit(100)
    .lean();
  const withStats = await Promise.all(
    artists.map(async (art) => {
      const [followers, mediaCount] = await Promise.all([
        UserFollowArtist.countDocuments({ artistId: art._id, isActive: true }),
        Media.countDocuments({
          $or: [
            { _id: { $in: art.media || [] } },
            ...(art.ownerId ? [{ uploadedBy: art.ownerId._id || art.ownerId }] : []),
          ],
          isActive: true,
        }),
      ]);
      return {
        ...art,
        followers,
        mediaCount,
      };
    })
  );
  res.json({ data: withStats });
}));
router.post('/artists/:id/link-owner',action(async(req,res)=>{
 const artistId=id(req.params.id),email=typeof req.body.email==='string'?req.body.email.trim().toLowerCase():'';
 if(!email||typeof req.body.note!=='string'||!req.body.note.trim()||req.body.note.length>3000)throw httpError(400,'Supply the verified account email and explain the ownership decision.');
 await audited(req,'artist.owner.approve',artistId,['ownerId','role'],async session=>{
  const artist=await ReleaseArtist.findById(artistId).session(session);if(!artist||artist.ownerId)throw httpError(409,'Only an unlinked legacy artist can be linked here.');
  const user=await User.findOne({email,isEmailVerified:true,isDeleted:{$ne:true},isBan:{$ne:true},isDeactivated:{$ne:true}}).session(session);
  if(!user||user.role==='admin')throw httpError(409,'Choose an available verified user or artist account.');
  if(await ReleaseArtist.exists({ownerId:user._id}).session(session))throw httpError(409,'This account already owns an artist profile.');
  artist.ownerId=user._id;artist.isActive=true;await artist.save({session});user.role='artist';await user.save({session});
 });res.json({data:{linked:true}});
}));
router.post('/artists/:id/suspend', action(async (req, res) => {
  const artistId = id(req.params.id);
  const note = typeof req.body.note === 'string' && req.body.note.trim() ? req.body.note.trim() : 'Administrative suspension';
  await audited(req, 'artist.suspend', artistId, ['isActive'], async session => {
    const artist = await ReleaseArtist.findById(artistId).session(session);
    if (!artist) throw httpError(404, 'Artist not found.');
    artist.isActive = false;
    await artist.save({ session });
    if (artist.ownerId) {
      await User.updateOne({ _id: artist.ownerId, role: 'artist' }, { $set: { role: 'user' } }, { session });
      await Media.updateMany(
        { uploadedBy: artist.ownerId },
        { $set: { isPublished: false, isActive: false, reviewStatus: 'changes_requested', reviewNote: note }, $inc: { reviewRevision: 1 } },
        { session }
      );
    }
  });
  res.json({ data: { suspended: true } });
}));
router.post('/artists/:id/activate', action(async (req, res) => {
  const artistId = id(req.params.id);
  await audited(req, 'artist.activate', artistId, ['isActive'], async session => {
    const artist = await ReleaseArtist.findById(artistId).session(session);
    if (!artist) throw httpError(404, 'Artist not found.');
    artist.isActive = true;
    await artist.save({ session });
    if (artist.ownerId) {
      await User.updateOne({ _id: artist.ownerId, role: 'user' }, { $set: { role: 'artist' } }, { session });
    }
  });
  res.json({ data: { activated: true } });
}));
router.patch('/artists/:id', action(async (req, res) => {
  const artistId = id(req.params.id);
  const patch = pick(req.body, ['name', 'bio', 'profilePicture', 'genres', 'socialLinks', 'isActive']);
  if (patch.name !== undefined && (!patch.name || typeof patch.name !== 'string' || !patch.name.trim())) {
    throw httpError(400, 'Artist name must be a valid non-empty string.');
  }
  if (patch.name) {
    const exists = await ReleaseArtist.findOne({ name: patch.name.trim(), _id: { $ne: artistId } });
    if (exists) throw httpError(409, 'An artist with this name already exists.');
    patch.name = patch.name.trim();
  }
  const updated = await audited(req, 'artist.update', artistId, Object.keys(patch), async session => {
    return await ReleaseArtist.findByIdAndUpdate(artistId, { $set: patch }, { new: true, runValidators: true, session });
  });
  if (!updated) throw httpError(404, 'Artist not found.');
  res.json({ data: updated });
}));
router.delete('/artists/:id', action(async (req, res) => {
  const artistId = id(req.params.id);
  await audited(req, 'artist.delete', artistId, ['deleted'], async session => {
    const artist = await ReleaseArtist.findById(artistId).session(session);
    if (!artist) throw httpError(404, 'Artist not found.');
    if (artist.ownerId) {
      await User.updateOne({ _id: artist.ownerId, role: 'artist' }, { $set: { role: 'user' } }, { session });
    }
    await ReleaseArtist.findByIdAndDelete(artistId).session(session);
    await UserFollowArtist.deleteMany({ artistId }).session(session);
  });
  res.json({ data: { deleted: true } });
}));
router.post('/artists/avatar-presigned', action(async (req, res) => {
  const { filename, contentType } = req.body;
  if (!filename || typeof filename !== 'string') throw httpError(400, 'Filename is required.');
  const data = await createPublicImagePresignedUpload(s3Client, { folder: 'avatars', filename, contentType });
  res.json({ data });
}));
router.post('/products/image-presigned', action(async (req, res) => {
  const { filename, contentType } = req.body;
  if (!filename || !contentType) {
    throw httpError(400, 'filename and contentType are required.');
  }
  const data = await createPublicImagePresignedUpload(s3Client, { folder: 'merchandise', filename, contentType });
  res.json({ data });
}));

router.post('/products', action(async (req, res) => {
  const patch = pick(req.body, [
    'name', 'description', 'price', 'compareAtPrice', 'stock', 'category',
    'isActive', 'sizeGuide', 'artist', 'images', 'sizes', 'colors', 'colorImages',
    'variantStock', 'bundleMedia', 'bundleDiscountPercent', 'isFeatured'
  ]);
  for (const key of ['name', 'description', 'category']) {
    if (typeof patch[key] !== 'string' || !patch[key].trim()) {
      throw httpError(400, 'Name, description and category are required.');
    }
  }
  if (!Number.isFinite(patch.price) || patch.price < 0 || !Number.isInteger(patch.stock) || patch.stock < 0) {
    throw httpError(400, 'Enter a valid price and whole-number stock.');
  }
  if (patch.artist && !mongoose.isValidObjectId(patch.artist)) {
    delete patch.artist;
  }
  if (patch.bundleMedia && !mongoose.isValidObjectId(patch.bundleMedia)) {
    delete patch.bundleMedia;
  }
  const productId = new mongoose.Types.ObjectId();
  const item = await audited(req, 'product.create', productId, Object.keys(patch), async session => {
    const created = (await Product.create([{
      _id: productId,
      ...patch,
      images: Array.isArray(patch.images) ? patch.images : (patch.images ? [patch.images] : []),
      isActive: patch.isActive !== false
    }], { session }))[0];
    return await Product.findById(created._id).populate('artist', 'name avatar thumbnailUrl').populate('bundleMedia', 'title bannerUrl coverImageUrl audioUrl').session(session);
  });
  invalidateCache('store');
  res.status(201).json({ data: item });
}));

router.get('/products', action(async (req, res) => {
  const { category, search, artist } = req.query;
  const filter = {};
  if (category && category !== 'All') filter.category = category;
  if (artist && mongoose.isValidObjectId(artist)) filter.artist = id(artist);
  if (search && search.trim()) {
    filter.$or = [
      { name: { $regex: search.trim(), $options: 'i' } },
      { description: { $regex: search.trim(), $options: 'i' } },
      { category: { $regex: search.trim(), $options: 'i' } }
    ];
  }
  const products = await Product.find(filter)
    .populate('artist', 'name avatar thumbnailUrl')
    .populate('bundleMedia', 'title bannerUrl coverImageUrl audioUrl')
    .sort({ isFeatured: -1, updatedAt: -1 })
    .limit(200)
    .lean();
  res.json({ data: products });
}));

router.patch('/products/:id', action(async (req, res) => {
  const productId = id(req.params.id);
  const patch = pick(req.body, [
    'name', 'description', 'price', 'compareAtPrice', 'stock', 'category',
    'isActive', 'sizeGuide', 'artist', 'images', 'sizes', 'colors', 'colorImages',
    'variantStock', 'bundleMedia', 'bundleDiscountPercent', 'isFeatured'
  ]);
  for (const key of ['price', 'stock']) {
    if (patch[key] !== undefined && (!Number.isFinite(patch[key]) || patch[key] < 0 || (key === 'stock' && !Number.isInteger(patch[key])))) {
      throw httpError(400, 'Price and stock must be nonnegative; stock must be a whole number.');
    }
  }
  if (patch.artist && !mongoose.isValidObjectId(patch.artist)) {
    patch.artist = null;
  }
  if (patch.bundleMedia && !mongoose.isValidObjectId(patch.bundleMedia)) {
    patch.bundleMedia = null;
  }
  const item = await audited(req, 'product.update', productId, Object.keys(patch), async session => {
    const query = { _id: productId };
    if (req.body.updatedAt && Number.isFinite(Date.parse(req.body.updatedAt))) {
      query.updatedAt = req.body.updatedAt;
    }
    const value = await Product.findOneAndUpdate(
      query,
      { $set: patch },
      { new: true, runValidators: true, session }
    ).populate('artist', 'name avatar thumbnailUrl');
    if (!value) {
      const fallback = await Product.findByIdAndUpdate(
        productId,
        { $set: patch },
        { new: true, runValidators: true, session }
      ).populate('artist', 'name avatar thumbnailUrl');
      if (!fallback) throw httpError(404, 'Product not found.');
      return fallback;
    }
    return value;
  });
  invalidateCache('store');
  res.json({ data: item });
}));

router.delete('/products/:id', action(async (req, res) => {
  const productId = id(req.params.id);
  const item = await audited(req, 'product.delete', productId, ['isDeleted'], async session => {
    const deleted = await Product.findByIdAndDelete(productId).session(session);
    if (!deleted) throw httpError(404, 'Product not found.');
    return { id: productId, deleted: true };
  });
  invalidateCache('store');
  res.json({ data: item, message: 'Product deleted successfully.' });
}));

router.post('/plans', action(async (req, res) => {
  const patch = pick(req.body, [
    'name',
    'tagline',
    'price',
    'annualPrice',
    'description',
    'features',
    'durationMonths',
    'planLevel',
    'appleProductId',
    'googleProductId',
    'appleAnnualProductId',
    'googleAnnualProductId',
    'capabilities',
    'isActive',
  ]);
  if (
    !ALLOWED_PLAN_NAMES.includes(patch.name) ||
    typeof patch.description !== 'string' ||
    !patch.description.trim() ||
    !Number.isFinite(patch.price) ||
    patch.price < 0 ||
    !Number.isInteger(patch.durationMonths) ||
    patch.durationMonths < 0
  ) {
    throw httpError(400, 'Enter a supported name, description, price and duration.');
  }
  if (patch.annualPrice !== undefined && (!Number.isFinite(patch.annualPrice) || patch.annualPrice < 0)) {
    throw httpError(400, 'Enter a valid nonnegative annual price.');
  }
  if (patch.capabilities) {
    for (const key of BOOLEAN_CAPABILITY_KEYS) {
      if (patch.capabilities[key] !== undefined && typeof patch.capabilities[key] !== 'boolean') {
        throw httpError(400, 'Capability switches must be booleans.');
      }
    }
    if (![480, 720, 1080].includes(patch.capabilities.maxVideoHeight)) {
      throw httpError(400, 'Choose a supported resolution.');
    }
  }
  const defaultLevel = { Free: 0, Gold: 1, Platinum: 2, Diamond: 3, Premium: 1, 'Premium+': 2 }[patch.name] ?? 0;
  const planId = new mongoose.Types.ObjectId();
  const plan = await audited(req, 'plan.create', planId, Object.keys(patch), async (session) =>
    (
      await Subscription.create(
        [
          {
            _id: planId,
            planLevel: defaultLevel,
            isActive: false,
            ...patch,
            currency: 'USD',
          },
        ],
        { session }
      )
    )[0]
  );
  res.status(201).json({ data: plan });
}));
router.get('/plans', action(async (req, res) => res.json({ data: await Subscription.find().sort({ planLevel: 1, price: 1 }).lean() })));
router.post('/plans/seed-defaults', action(async (req, res) => {
  const synced = [];
  for (const plan of DEFAULT_MEMBERSHIP_PLANS) {
    const doc = await Subscription.findOneAndUpdate(
      { name: plan.name },
      {
        $set: {
          planLevel: plan.planLevel,
          price: plan.price,
          annualPrice: plan.annualPrice,
          currency: plan.currency,
          durationMonths: plan.durationMonths,
          isActive: plan.isActive,
          tagline: plan.tagline,
          description: plan.description,
          features: plan.features,
          capabilities: plan.capabilities,
        },
      },
      { upsert: true, new: true }
    );
    synced.push(doc);
  }
  await audited(req, 'plan.seed_defaults', 'membership_catalog', ['plans'], async () => ({ title: 'Music Collision Radio 4-Tier Plans' }));
  res.json({ data: synced, message: 'Synced Free, Gold, Platinum, and Diamond plans.' });
}));

router.get('/subscriptions', action(async (req, res) => {
  const {
    status = 'all',
    tier = 'all',
    provider = 'all',
    search = '',
    page = '1',
    limit = '25',
  } = req.query;

  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
  const query = {};

  if (status === 'cancelling') {
    query.status = { $in: ['active', 'grace'] };
    query.autoRenew = false;
  } else if (status === 'active') {
    query.status = 'active';
  } else if (['grace', 'cancelled', 'expired', 'revoked', 'pending'].includes(status)) {
    query.status = status;
  }

  if (['apple', 'google', 'admin', 'stripe', 'free'].includes(provider)) {
    query.provider = provider;
  }

  if (tier && tier !== 'all') {
    const planDoc = await Subscription.findOne({ name: tier }).select('_id').lean();
    if (!planDoc) {
      return res.json({
        data: {
          subscribers: [],
          total: 0,
          page: safePage,
          totalPages: 1,
          stats: { activeCount: 0, cancellingCount: 0, graceCount: 0, collectedRevenue: 0, tierCounts: {} },
        },
      });
    }
    query.subscriptionId = planDoc._id;
  }

  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    const rx = new RegExp(escapeRegex(trimmedSearch), 'i');
    const matchingUsers = await User.find({
      $or: [{ email: rx }, { username: rx }, { firstName: rx }, { lastName: rx }],
    })
      .select('_id')
      .limit(200)
      .lean();
    const userIds = matchingUsers.map((u) => u._id);
    query.$or = [
      ...(userIds.length ? [{ userId: { $in: userIds } }] : []),
      { providerTransactionId: rx },
      { productId: rx },
    ];
  }

  const [subscribers, total, activeSubs, revenueAgg] = await Promise.all([
    UserSubscription.find(query)
      .populate('userId', 'username email firstName lastName role')
      .populate('subscriptionId', 'name planLevel price annualPrice currency')
      .populate('grantedBy', 'username email')
      .sort({ updatedAt: -1, createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    UserSubscription.countDocuments(query),
    UserSubscription.find({ status: { $in: ['active', 'grace'] } })
      .populate('subscriptionId', 'name')
      .lean(),
    SubscriptionTransaction.aggregate([
      { $match: { status: 'completed', amount: { $gt: 0 } } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
  ]);

  const tierCounts = {};
  let activeCount = 0;
  let cancellingCount = 0;
  let graceCount = 0;
  for (const s of activeSubs) {
    const tName = s.subscriptionId?.name || 'Unknown';
    tierCounts[tName] = (tierCounts[tName] || 0) + 1;
    if (s.status === 'grace') graceCount++;
    else activeCount++;
    if (!s.autoRenew && ['active', 'grace'].includes(s.status)) cancellingCount++;
  }

  res.json({
    data: {
      subscribers,
      total,
      page: safePage,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      stats: {
        activeCount,
        cancellingCount,
        graceCount,
        collectedRevenue: Number((revenueAgg[0]?.total || 0).toFixed(2)),
        tierCounts,
      },
    },
  });
}));

router.get('/subscriptions/churn-radar', action(async (req, res) => {
  const data = await getSubscriptionChurnRadar({ lookbackDays: req.query.days || 30 });
  res.json({ data });
}));

router.post('/subscriptions/:id/winback', action(async (req, res) => {
  const subId = id(req.params.id);
  const data = await sendWinBackReminder({
    userSubscriptionId: subId,
    customMessage: req.body?.customMessage || '',
    promoHint: req.body?.promoHint || '',
  });
  await Audit.create({
    actor: req.user.userId,
    action: 'subscription.winback_reminder',
    target: String(subId),
    targetType: 'subscription',
    targetTitle: data.email || String(subId),
    after: data,
  }).catch(() => {});
  res.json({ data });
}));

router.get('/subscriptions/:userId', action(async (req, res) => {
  const userId = id(req.params.userId);
  const [user, subscriptions, transactions] = await Promise.all([
    User.findById(userId).select('username email firstName lastName role createdAt').lean(),
    UserSubscription.find({ userId })
      .populate('subscriptionId', 'name planLevel price annualPrice currency')
      .populate('grantedBy', 'username email')
      .sort({ updatedAt: -1 })
      .lean(),
    SubscriptionTransaction.find({ userId })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean(),
  ]);
  if (!user) throw httpError(404, 'User not found.');
  res.json({ data: { user, subscriptions, transactions } });
}));

router.post('/subscriptions/grant', action(async (req, res) => {
  const { userId, email, subscriptionId, billingCycle = 'monthly', durationDays, note = '' } = req.body;
  const targetUser = userId
    ? await User.findById(id(userId))
    : email
    ? await User.findOne({ email: String(email).trim().toLowerCase(), isDeleted: { $ne: true } })
    : null;
  if (!targetUser) throw httpError(404, 'Target user not found.');

  const plan = await Subscription.findById(id(subscriptionId)).lean();
  if (!plan) throw httpError(404, 'Subscription plan not found.');

  const cycle = billingCycle === 'annual' ? 'annual' : 'monthly';
  const days = Math.min(3650, Math.max(1, parseInt(durationDays, 10) || (cycle === 'annual' ? 365 : 30)));
  const startDate = new Date();
  const endDate = new Date(startDate.getTime() + days * 86400000);
  const cleanNote = String(note || '').trim().slice(0, 300);

  const previousSub = await UserSubscription.findOne({
    userId: targetUser._id,
    status: { $in: ['active', 'grace'] },
  })
    .populate('subscriptionId')
    .sort({ updatedAt: -1 })
    .lean();

  const subId = new mongoose.Types.ObjectId();
  const created = await audited(
    req,
    'subscription.grant',
    subId,
    ['userId', 'subscriptionId', 'billingCycle', 'endDate'],
    async (session) => {
      await UserSubscription.updateMany(
        { userId: targetUser._id, provider: 'admin', status: { $in: ['active', 'grace'] } },
        { $set: { status: 'expired', autoRenew: false } },
        { session }
      );
      const doc = (
        await UserSubscription.create(
          [
            {
              _id: subId,
              userId: targetUser._id,
              subscriptionId: plan._id,
              previousSubscriptionId: previousSub?.subscriptionId?._id || previousSub?.subscriptionId || null,
              provider: 'admin',
              providerTransactionId: `admin_${targetUser._id}_${Date.now()}`,
              billingCycle: cycle,
              startDate,
              endDate,
              status: 'active',
              paymentStatus: 'completed',
              autoRenew: false,
              grantedBy: req.user.userId,
              note: cleanNote,
            },
          ],
          { session }
        )
      )[0];
      return doc;
    },
    { userEmail: targetUser.email, planName: plan.name, durationDays: days }
  );

  const transition = previousSub
    ? classifyPlanTransition({
        previousSub,
        nextPlan: plan,
        nextBillingCycle: cycle,
        nextStatus: 'active',
        nextAutoRenew: false,
        nextEndDate: endDate,
      })
    : 'admin_granted';

  await SubscriptionTransaction.create({
    userId: targetUser._id,
    userSubscriptionId: created._id,
    subscriptionId: plan._id,
    previousSubscriptionId: previousSub?.subscriptionId?._id || previousSub?.subscriptionId || null,
    planName: plan.name,
    previousPlanName: previousSub?.subscriptionId?.name || '',
    billingCycle: cycle,
    eventType: transition === 'upgraded' || transition === 'downgraded' ? transition : 'admin_granted',
    provider: 'admin',
    providerTransactionId: created.providerTransactionId,
    amount: 0,
    currency: plan.currency || 'USD',
    status: 'completed',
    periodStart: startDate,
    periodEnd: endDate,
    actorId: req.user.userId,
    note: cleanNote || `Granted ${plan.name} for ${days} days by administrator`,
  }).catch(() => {});

  await Notification.create({
    userId: targetUser._id,
    title: `${plan.name} Membership Activated`,
    message: `You have been granted ${plan.name} Membership access until ${endDate.toLocaleDateString()}.`,
    type: 'subscription',
    link: '/(tabs)/profile/subscriptionManagement',
    metadata: { planName: plan.name, billingCycle: cycle },
  }).catch(() => {});

  if (targetUser.email) {
    void sendSubscriptionLifecycleEmail(targetUser.email, {
      userName: targetUser.firstName || targetUser.username || 'Listener',
      planName: plan.name,
      eventType: transition === 'upgraded' || transition === 'downgraded' ? transition : 'granted',
      billingCycle: cycle,
      source: 'admin_grant',
      expiresAt: endDate,
      note: cleanNote || `Granted ${plan.name} access for ${days} days.`,
    });
  }

  res.status(201).json({ data: created, message: `Granted ${plan.name} membership to ${targetUser.email}.` });
}));

router.patch('/subscriptions/:id/status', action(async (req, res) => {
  const subId = id(req.params.id);
  const { action: subAction, extendDays = 30, immediate = false, note = '' } = req.body;
  if (!['extend', 'cancel', 'revoke'].includes(subAction)) {
    throw httpError(400, 'Supported actions: extend, cancel, revoke.');
  }

  const existing = await UserSubscription.findById(subId).populate('subscriptionId');
  if (!existing) throw httpError(404, 'Subscription record not found.');

  const cleanNote = String(note || '').trim().slice(0, 300);
  const days = Math.min(3650, Math.max(1, parseInt(extendDays, 10) || 30));
  const now = new Date();
  const patch = {};
  let eventType = 'cancelled';
  let txStatus = 'completed';

  if (subAction === 'extend') {
    const baseMs = existing.endDate && new Date(existing.endDate).getTime() > now.getTime()
      ? new Date(existing.endDate).getTime()
      : now.getTime();
    patch.endDate = new Date(baseMs + days * 86400000);
    patch.status = 'active';
    patch.paymentStatus = 'completed';
    eventType = 'extended';
  } else if (subAction === 'cancel') {
    patch.autoRenew = false;
    patch.cancelledAt = existing.cancelledAt || now;
    if (cleanNote) patch.cancelReason = cleanNote;
    if (immediate || !existing.endDate || new Date(existing.endDate) <= now) {
      patch.status = 'cancelled';
      patch.endDate = now;
    }
    eventType = 'cancelled';
    txStatus = 'cancelled';
  } else if (subAction === 'revoke') {
    patch.autoRenew = false;
    patch.status = 'revoked';
    patch.endDate = now;
    patch.cancelledAt = existing.cancelledAt || now;
    if (cleanNote) patch.cancelReason = cleanNote;
    eventType = 'revoked';
    txStatus = 'cancelled';
  }

  const updated = await audited(
    req,
    `subscription.${subAction}`,
    subId,
    Object.keys(patch),
    async (session) => {
      return UserSubscription.findByIdAndUpdate(subId, { $set: patch }, { new: true, session })
        .populate('userId', 'username email firstName lastName')
        .populate('subscriptionId', 'name planLevel price annualPrice currency');
    },
    { note: cleanNote }
  );

  await SubscriptionTransaction.create({
    userId: existing.userId,
    userSubscriptionId: existing._id,
    subscriptionId: existing.subscriptionId?._id || existing.subscriptionId,
    planName: existing.subscriptionId?.name || 'Membership',
    billingCycle: existing.billingCycle || 'monthly',
    eventType,
    provider: existing.provider || 'admin',
    providerTransactionId: existing.providerTransactionId || '',
    productId: existing.productId || '',
    amount: 0,
    currency: existing.subscriptionId?.currency || 'USD',
    status: txStatus,
    periodStart: existing.startDate,
    periodEnd: patch.endDate || existing.endDate,
    actorId: req.user.userId,
    note: cleanNote || `Admin action: ${subAction}`,
  }).catch(() => {});

  if (subAction === 'revoke' || subAction === 'extend') {
    await Notification.create({
      userId: existing.userId,
      title: subAction === 'extend' ? 'Membership Extended' : 'Membership Updated',
      message:
        subAction === 'extend'
          ? `Your ${existing.subscriptionId?.name || ''} membership was extended until ${new Date(patch.endDate).toLocaleDateString()}.`
          : `Your ${existing.subscriptionId?.name || ''} membership access has been revoked by an administrator.`,
      type: 'subscription',
      link: '/(tabs)/profile/subscriptionManagement',
    }).catch(() => {});
  }

  if (updated?.userId?.email) {
    void sendSubscriptionLifecycleEmail(updated.userId.email, {
      userName: updated.userId.firstName || updated.userId.username || 'Listener',
      planName: updated.subscriptionId?.name || existing.subscriptionId?.name || 'Membership',
      eventType:
        subAction === 'extend' ? 'resumed' : subAction === 'cancel' ? 'cancelled' : 'revoked',
      billingCycle: updated.billingCycle || existing.billingCycle || 'monthly',
      source: updated.provider || existing.provider || 'admin_grant',
      expiresAt: updated.endDate || patch.endDate || existing.endDate,
      note:
        cleanNote ||
        (subAction === 'extend'
          ? `Your membership access was extended by ${days} days.`
          : subAction === 'cancel'
            ? 'Auto-renewal has been cancelled.'
            : 'Membership access has been revoked by an administrator.'),
    });
  }

  res.json({ data: updated, message: `Subscription ${subAction} completed.` });
}));

router.get('/subscription-transactions', action(async (req, res) => {
  const {
    eventType = 'all',
    provider = 'all',
    status = 'all',
    search = '',
    page = '1',
    limit = '30',
    format = 'json',
  } = req.query;

  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 30));
  const query = {};

  if (eventType && eventType !== 'all') query.eventType = eventType;
  if (provider && provider !== 'all') query.provider = provider;
  if (status && status !== 'all') query.status = status;

  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    const rx = new RegExp(escapeRegex(trimmedSearch), 'i');
    const matchingUsers = await User.find({
      $or: [{ email: rx }, { username: rx }, { firstName: rx }, { lastName: rx }],
    })
      .select('_id')
      .limit(200)
      .lean();
    const userIds = matchingUsers.map((u) => u._id);
    query.$or = [
      ...(userIds.length ? [{ userId: { $in: userIds } }] : []),
      { planName: rx },
      { providerTransactionId: rx },
      { productId: rx },
    ];
  }

  if (format === 'csv') {
    const rows = await SubscriptionTransaction.find(query)
      .populate('userId', 'username email')
      .sort({ createdAt: -1 })
      .limit(2000)
      .lean();
    const header = ['Date', 'User', 'Email', 'Plan', 'Cycle', 'Event', 'Provider', 'Amount', 'Currency', 'Status', 'Transaction ID', 'Note'].map(sanitizeCsvCell).join(',');
    const lines = rows.map((r) =>
      [
        r.createdAt ? new Date(r.createdAt).toISOString() : '',
        r.userId?.username || '',
        r.userId?.email || '',
        r.planName || '',
        r.billingCycle || '',
        r.eventType || '',
        r.provider || '',
        Number(r.amount || 0).toFixed(2),
        r.currency || 'USD',
        r.status || '',
        r.providerTransactionId || '',
        r.note || '',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="subscription-transactions.csv"');
    return res.send([header, ...lines].join('\n'));
  }

  const [transactions, total, amountAgg] = await Promise.all([
    SubscriptionTransaction.find(query)
      .populate('userId', 'username email firstName lastName')
      .populate('actorId', 'username email')
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    SubscriptionTransaction.countDocuments(query),
    SubscriptionTransaction.aggregate([
      { $match: { ...query, status: 'completed', amount: { $gt: 0 } } },
      { $group: { _id: null, totalAmount: { $sum: '$amount' } } },
    ]),
  ]);

  res.json({
    data: {
      transactions,
      total,
      page: safePage,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      totalAmount: Number((amountAgg[0]?.totalAmount || 0).toFixed(2)),
    },
  });
}));
router.post('/media/reconcile', action(async (req, res) => {
  await reconcileIngest();
  res.json({ success: true, message: 'Ingest reconciliation completed successfully.' });
}));
router.get('/media', action(async (req, res) => {
  // Sync in-flight AWS MediaConvert jobs non-blockingly
  reconcileIngest().catch(() => {});
  const query = {};
  const {
    search,
    type,
    status,
    transcodingStatus,
    isPremium,
    visibility,
    genre,
    startDate,
    endDate,
    minDuration,
    maxDuration,
    sortBy = 'newest',
  } = req.query;

  // Exclude soft-deleted/archived items unless explicitly requested
  if (req.query.isDeleted === 'true' || req.query.status === 'archived') {
    query.isDeleted = true;
  } else {
    query.isDeleted = { $ne: true };
  }

  // Search by title or description (case-insensitive regex)
  if (typeof search === 'string' && search.trim()) {
    const pattern = search.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = { $regex: pattern, $options: 'i' };
    query.$or = [{ title: regex }, { description: regex }];
  }

  // Filter by media type (single type or comma-separated list)
  if (type && type !== 'all') {
    const types = String(type).split(',').map(t => t.trim().toLowerCase()).filter(t => ['movie', 'music', 'podcast'].includes(t));
    if (types.length === 1) query.type = types[0];
    else if (types.length > 1) query.type = { $in: types };
  }

  // Filter by visibility
  if (visibility && visibility !== 'all') {
    if (!['public', 'private', 'unlisted'].includes(visibility)) {
      throw httpError(400, 'Invalid visibility filter. Allowed: public, private, unlisted.');
    }
    query.visibility = visibility;
  }

  // Filter by review or publication status
  if (status && status !== 'all') {
    if (status === 'live' || status === 'published') {
      query.isPublished = true;
    } else if (status === 'ready') {
      query.isPublished = false;
      query.transcodingStatus = 'completed';
    } else if (status === 'transcoding' || status === 'processing') {
      query.transcodingStatus = 'processing';
    } else if (status === 'failed') {
      query.transcodingStatus = 'failed';
    } else if (['draft', 'pending', 'approved', 'changes_requested', 'rejected'].includes(status)) {
      query.reviewStatus = status;
    }
  }

  // Explicit filter by transcoding status
  if (['pending', 'processing', 'completed', 'failed'].includes(transcodingStatus)) {
    query.transcodingStatus = transcodingStatus;
  }

  // Filter by premium access tier
  if (isPremium === 'true' || isPremium === true) {
    query.isPremium = true;
  } else if (isPremium === 'false' || isPremium === false) {
    query.isPremium = false;
  }

  // Filter by genre
  if (typeof genre === 'string' && genre.trim() && genre !== 'all') {
    const genrePattern = genre.trim().slice(0, 50).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.genres = { $regex: new RegExp(`^${genrePattern}$`, 'i') };
  }

  // Strict date validation and custom date range filter on createdAt
  if (startDate || endDate) {
    if (startDate && isNaN(Date.parse(startDate))) {
      throw httpError(400, 'Invalid startDate format. Use YYYY-MM-DD or ISO 8601 string.');
    }
    if (endDate && isNaN(Date.parse(endDate))) {
      throw httpError(400, 'Invalid endDate format. Use YYYY-MM-DD or ISO 8601 string.');
    }

    const s = startDate ? new Date(startDate) : null;
    const e = endDate ? new Date(endDate) : null;

    if (s && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      s.setUTCHours(0, 0, 0, 0);
    }
    if (e && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      e.setUTCHours(23, 59, 59, 999);
    }

    if (s && e && s.getTime() > e.getTime()) {
      throw httpError(400, 'startDate cannot be after endDate.');
    }

    query.createdAt = {};
    if (s) query.createdAt.$gte = s;
    if (e) query.createdAt.$lte = e;
  }

  // Duration range filter with strict validation
  if (minDuration !== undefined && minDuration !== '') {
    const minVal = Number(minDuration);
    if (!Number.isFinite(minVal) || minVal < 0) {
      throw httpError(400, 'minDuration must be a nonnegative number.');
    }
    query.duration = query.duration || {};
    query.duration.$gte = minVal;
  }
  if (maxDuration !== undefined && maxDuration !== '') {
    const maxVal = Number(maxDuration);
    if (!Number.isFinite(maxVal) || maxVal < 0) {
      throw httpError(400, 'maxDuration must be a nonnegative number.');
    }
    query.duration = query.duration || {};
    query.duration.$lte = maxVal;
  }
  if (query.duration?.$gte !== undefined && query.duration?.$lte !== undefined && query.duration.$gte > query.duration.$lte) {
    throw httpError(400, 'minDuration cannot be greater than maxDuration.');
  }

  // Sorting
  let sort = { _id: -1 };
  const sortKey = String(sortBy).toLowerCase();
  const allowedSorts = ['newest', 'oldest', 'title', 'name', 'title_asc', 'title_desc', 'duration', 'duration_asc', 'duration_desc', 'views'];
  if (sortBy && !allowedSorts.includes(sortKey)) {
    throw httpError(400, `Invalid sortBy option. Allowed options: ${allowedSorts.join(', ')}.`);
  }

  if (sortKey === 'oldest') sort = { createdAt: 1, _id: 1 };
  else if (sortKey === 'title' || sortKey === 'name' || sortKey === 'title_asc') sort = { title: 1, _id: -1 };
  else if (sortKey === 'title_desc') sort = { title: -1, _id: -1 };
  else if (sortKey === 'duration' || sortKey === 'duration_desc') sort = { duration: -1, _id: -1 };
  else if (sortKey === 'duration_asc') sort = { duration: 1, _id: -1 };
  else if (sortKey === 'views') sort = { views: -1, _id: -1 };
  else sort = { createdAt: -1, _id: -1 }; // newest

  if (req.query.page !== undefined) {
    const p = Number(req.query.page);
    if (!Number.isInteger(p) || p < 1) throw httpError(400, 'page must be a positive integer.');
  }
  if (req.query.limit !== undefined && req.query.limit !== 'all') {
    const l = Number(req.query.limit);
    if (!Number.isInteger(l) || l < 1) throw httpError(400, 'limit must be a positive integer or "all".');
  }

  const page = Math.max(1, Math.min(1000, parseInt(req.query.page, 10) || 1));
  const limit = req.query.limit === 'all' ? 1000 : Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 50));

  const [rawItems, total, statusCounts] = await Promise.all([
    Media.find(query)
      .populate('artist', 'name')
      .populate('uploadedBy', 'username')
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Media.countDocuments(query),
    Media.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $facet: {
          all: [{ $count: 'count' }],
          live: [{ $match: { isPublished: true } }, { $count: 'count' }],
          ready: [{ $match: { isPublished: false, transcodingStatus: 'completed' } }, { $count: 'count' }],
          transcoding: [{ $match: { transcodingStatus: 'processing' } }, { $count: 'count' }],
          failed: [{ $match: { transcodingStatus: 'failed' } }, { $count: 'count' }],
        },
      },
    ]),
  ]);

  const objectIdPattern = /^[a-f\d]{24}$/i;
  const items = rawItems.map((item) => {
    const rawArtistName = typeof item.artistName === 'string' ? item.artistName.trim() : '';
    const validArtistName = rawArtistName && !objectIdPattern.test(rawArtistName) ? rawArtistName : '';
    const populatedArtistName = item.artist && typeof item.artist === 'object' ? String(item.artist.name || '').trim() : '';
    const uploaderName = item.uploadedBy && typeof item.uploadedBy === 'object' ? String(item.uploadedBy.username || '').trim() : '';
    return {
      ...item,
      artistName: validArtistName || populatedArtistName || uploaderName || '',
    };
  });

  const counts = {
    all: statusCounts?.[0]?.all?.[0]?.count || 0,
    live: statusCounts?.[0]?.live?.[0]?.count || 0,
    ready: statusCounts?.[0]?.ready?.[0]?.count || 0,
    transcoding: statusCounts?.[0]?.transcoding?.[0]?.count || 0,
    failed: statusCounts?.[0]?.failed?.[0]?.count || 0,
  };

  res.json({
    data: items,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
    counts,
  });
}));
router.get('/media/:id', action(async (req, res) => {
  const media = await Media.findById(id(req.params.id))
    .populate('relatedMediaIds', 'title')
    .populate('relatedProductIds', 'name')
    .populate('uploadedBy', 'username email');
  if (!media) throw httpError(404, 'Media not found.');
  const variants = await MediaVariant.find({ mediaId: media._id }).lean();

  let streamUrl = media.streamUrl || media.mediaUrl || '';
  if (!streamUrl) {
    let playableKey = media.downloadS3Key;
    let mimeType = media.downloadMimeType || (media.type === 'movie' ? 'video/mp4' : 'audio/mpeg');
    if (!playableKey && media.downloadRenditions?.length > 0) {
      const standard = media.downloadRenditions.find((r) => r.quality === 'standard') || media.downloadRenditions[0];
      playableKey = standard?.key;
      if (standard?.mimeType) mimeType = standard.mimeType;
    }
    if (!playableKey) {
      playableKey = media.s3KeyOriginal;
    }
    if (playableKey) {
      const lowerKey = playableKey.toLowerCase();
      if (lowerKey.endsWith('.mp4')) mimeType = 'video/mp4';
      else if (lowerKey.endsWith('.mov')) mimeType = 'video/quicktime';
      else if (lowerKey.endsWith('.webm')) mimeType = 'video/webm';
      else if (lowerKey.endsWith('.mp3')) mimeType = 'audio/mpeg';
      else if (lowerKey.endsWith('.wav')) mimeType = 'audio/wav';
      else if (lowerKey.endsWith('.m4a') || lowerKey.endsWith('.aac')) mimeType = 'audio/mp4';

      try {
        streamUrl = await getSignedUrl(s3Client, new GetObjectCommand({
          Bucket: process.env.AWS_S3_BUCKET,
          Key: playableKey,
          ResponseContentType: mimeType,
          ResponseContentDisposition: 'inline',
        }), { expiresIn: 7200 });
      } catch (err) {
        console.warn('Failed to sign S3 key for admin media read:', err.message);
        const bucket = process.env.AWS_S3_BUCKET;
        const region = process.env.AWS_REGION || 'us-east-1';
        if (bucket && playableKey) {
          streamUrl = `https://${bucket}.s3.${region}.amazonaws.com/${playableKey}`;
        }
      }
    }
  }

  res.json({
    data: {
      ...media.toObject(),
      variants,
      streamUrl,
      mediaUrl: streamUrl || media.mediaUrl || '',
    },
  });
}));
router.patch('/media/:id', action(async (req, res) => {
  const mediaId = id(req.params.id);
  const patch = pick(req.body, [
    'title', 'description', 'type', 'thumbnailUrl', 'genres', 'tags',
    'language', 'ageRating', 'visibility', 'isPublished', 'isActive',
    'isPremium', 'availableFrom', 'availableUntil', 'downloadEnabled',
    'lyrics', 'relatedMediaIds', 'relatedProductIds', 'captionsUrl',
  ]);

  // Validate allowed enum values
  if (patch.type && !['movie', 'music', 'podcast'].includes(patch.type)) {
    throw httpError(400, 'Invalid media type. Allowed: movie, music, podcast.');
  }
  if (patch.visibility && !['public', 'private', 'unlisted'].includes(patch.visibility)) {
    throw httpError(400, 'Invalid visibility. Allowed: public, private, unlisted.');
  }

  // Validate date inputs if provided
  if (patch.availableFrom) {
    if (isNaN(Date.parse(patch.availableFrom))) throw httpError(400, 'Invalid availableFrom date format.');
    patch.availableFrom = new Date(patch.availableFrom);
  }
  if (patch.availableUntil) {
    if (isNaN(Date.parse(patch.availableUntil))) throw httpError(400, 'Invalid availableUntil date format.');
    patch.availableUntil = new Date(patch.availableUntil);
  }
  if (patch.availableFrom && patch.availableUntil && patch.availableUntil <= patch.availableFrom) {
    throw httpError(400, 'availableUntil must be strictly after availableFrom.');
  }

  // Normalize string genres / tags to arrays
  if (typeof patch.genres === 'string') {
    patch.genres = patch.genres.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (typeof patch.tags === 'string') {
    patch.tags = patch.tags.split(',').map((s) => s.trim()).filter(Boolean);
  }

  for (const key of ['relatedMediaIds', 'relatedProductIds']) {
    if (patch[key] !== undefined && (!Array.isArray(patch[key]) || patch[key].length > 20 || patch[key].some((v) => typeof v !== 'string' || !mongoose.isValidObjectId(v)))) {
      throw httpError(400, 'Related content must contain at most 20 valid IDs.');
    }
  }

  if (req.body.lyricsText !== undefined) {
    try {
      patch.lyrics = parseLyrics(req.body.lyricsText);
    } catch (e) {
      throw httpError(400, e.message);
    }
  }

  if (patch.lyrics) {
    const lines = patch.lyrics.lines || [];
    if (lines.length > 10000 || lines.some((x, i) => !Number.isFinite(x.time) || x.time < 0 || typeof x.text !== 'string' || x.text.length > 1000 || (i > 0 && x.time < lines[i - 1].time))) {
      throw httpError(400, 'Lyrics must have ordered nonnegative timestamps.');
    }
  }

  const media = await audited(req, 'media.update', mediaId, Object.keys(patch), async (session) => {
    const item = await Media.findById(mediaId).session(session);
    if (!item) throw httpError(404, 'Media not found.');
    if (item.reviewStatus === 'pending') throw httpError(409, 'Decide the pending review before editing this title.');
    Object.assign(item, patch);
    if (patch.isPublished === true) {
      if (!item.isActive) throw httpError(409, 'Enable content availability before publishing.');
      item.reviewStatus = 'approved';
      item.reviewedBy = req.user.userId;
      item.reviewedAt = new Date();
    }
    item.reviewRevision = (item.reviewRevision || 0) + 1;
    if (item.isPublished && item.transcodingStatus !== 'completed') {
      throw httpError(409, 'Complete ingest before publishing.');
    }
    if (item.availableFrom && item.availableUntil && item.availableUntil <= item.availableFrom) {
      throw httpError(400, 'Invalid availability window.');
    }
    return item.save({ session });
  });
  res.json({ data: media });
}));
router.delete('/media/:id', action(async (req, res) => {
  const mediaId = id(req.params.id);
  const permanent = req.query.permanent === 'true';

  if (permanent) {
    await audited(req, 'media.purge', mediaId, ['isDeleted'], async session => {
      const item = await Media.findById(mediaId).session(session);
      if (!item) throw httpError(404, 'Media not found.');
      await Media.findByIdAndDelete(mediaId).session(session);
      await MediaVariant.deleteMany({ mediaId }).session(session);
      if (process.env.AWS_S3_BUCKET && (item.s3KeyOriginal || item.downloadS3Key)) {
        try {
          const toDelete = [];
          if (item.s3KeyOriginal) toDelete.push({ Key: item.s3KeyOriginal });
          if (item.downloadS3Key) toDelete.push({ Key: item.downloadS3Key });
          if (toDelete.length > 0) {
            await s3Client.send(new DeleteObjectsCommand({
              Bucket: process.env.AWS_S3_BUCKET,
              Delete: { Objects: toDelete },
            }));
          }
        } catch (e) {
          console.warn(`S3 purge warning for media ${mediaId}:`, e.message);
        }
      }
      return item;
    });
    return res.json({ data: { purged: true, deleted: true } });
  }

  await audited(req, 'media.delete', mediaId, ['isDeleted', 'deletedAt', 'isActive', 'isPublished'], async session => {
    const item = await Media.findByIdAndUpdate(
      mediaId,
      { $set: { isDeleted: true, deletedAt: new Date(), isActive: false, isPublished: false } },
      { new: true, session }
    );
    if (!item) throw httpError(404, 'Media not found.');
    return item;
  });
  res.json({ data: { deleted: true, softDelete: true } });
}));

router.post('/media/:id/restore', action(async (req, res) => {
  const mediaId = id(req.params.id);
  await audited(req, 'media.restore', mediaId, ['isDeleted', 'deletedAt', 'isActive'], async session => {
    const item = await Media.findByIdAndUpdate(
      mediaId,
      { $set: { isDeleted: false, deletedAt: null, isActive: true } },
      { new: true, session }
    );
    if (!item) throw httpError(404, 'Media not found.');
    return item;
  });
  res.json({ data: { restored: true } });
}));

router.post('/media/bulk', action(async (req, res) => {
  const { ids: mediaIds, action: bulkAction, visibility } = req.body;
  if (!Array.isArray(mediaIds) || mediaIds.length === 0) {
    throw httpError(400, 'Supply an array of media IDs for bulk operation.');
  }
  const validIds = mediaIds.filter(v => mongoose.isValidObjectId(v));
  if (validIds.length === 0) throw httpError(400, 'No valid media IDs provided.');

  let modifiedCount = 0;
  if (bulkAction === 'publish') {
    const result = await Media.updateMany(
      { _id: { $in: validIds }, isDeleted: { $ne: true }, transcodingStatus: 'completed' },
      { $set: { isPublished: true, isActive: true, reviewStatus: 'approved', reviewedBy: req.user.userId, reviewedAt: new Date() } }
    );
    modifiedCount = result.modifiedCount;
  } else if (bulkAction === 'unpublish') {
    const result = await Media.updateMany(
      { _id: { $in: validIds } },
      { $set: { isPublished: false } }
    );
    modifiedCount = result.modifiedCount;
  } else if (bulkAction === 'archive' || bulkAction === 'delete') {
    const result = await Media.updateMany(
      { _id: { $in: validIds } },
      { $set: { isDeleted: true, deletedAt: new Date(), isActive: false, isPublished: false } }
    );
    modifiedCount = result.modifiedCount;
  } else if (bulkAction === 'restore') {
    const result = await Media.updateMany(
      { _id: { $in: validIds } },
      { $set: { isDeleted: false, deletedAt: null, isActive: true } }
    );
    modifiedCount = result.modifiedCount;
  } else if (bulkAction === 'visibility') {
    if (!['public', 'private', 'unlisted'].includes(visibility)) {
      throw httpError(400, 'Invalid visibility. Allowed: public, private, unlisted.');
    }
    const result = await Media.updateMany(
      { _id: { $in: validIds } },
      { $set: { visibility } }
    );
    modifiedCount = result.modifiedCount;
  } else {
    throw httpError(400, 'Invalid bulk action. Allowed: publish, unpublish, archive, restore, visibility.');
  }

  await audited(req, `media.bulk.${bulkAction}`, validIds[0], ['bulkAction', 'modifiedCount'], async () => ({
    count: modifiedCount,
    action: bulkAction,
  }), { details: { totalRequested: validIds.length, modifiedCount, bulkAction } });

  res.json({
    data: {
      success: true,
      modifiedCount,
      totalRequested: validIds.length,
      action: bulkAction,
    },
    message: `Bulk ${bulkAction} applied successfully to ${modifiedCount} item(s).`,
  });
}));

router.post('/media/:id/retry-transcode', action(async (req, res) => {
  const mediaId = id(req.params.id);
  const media = await Media.findById(mediaId);
  if (!media) throw httpError(404, 'Media not found.');
  if (!media.s3KeyOriginal) throw httpError(400, 'Original media asset is missing from storage.');

  try {
    const jobResult = await submitMediaJob(media);
    media.mediaConvertJobId = jobResult?.Job?.Id || null;
    media.transcodingStatus = 'processing';
    await media.save();
    void import('../../realtime/socketServer.js')
      .then(({ emitToAdmins }) =>
        emitToAdmins('media:transcode', {
          mediaId: String(media._id),
          transcodingStatus: 'processing',
          timestamp: Date.now(),
        })
      )
      .catch(() => {});
    void import('../media/ingestScheduler.js')
      .then(({ scheduleIngestCheck }) => scheduleIngestCheck({ delayMs: 25000 }))
      .catch(() => {});
  } catch (err) {
    if (process.env.AWS_S3_BUCKET && process.env.AWS_MEDIACONVERT_ROLE) {
      throw httpError(500, `Failed to submit MediaConvert job: ${err.message}`);
    } else {
      media.transcodingStatus = 'completed';
      await media.save();
    }
  }

  await audited(req, 'media.retranscode', mediaId, ['transcodingStatus', 'mediaConvertJobId'], async () => media);
  res.json({ data: media, message: 'Transcoding job re-submitted successfully.' });
}));

router.get('/media/:id/preview', action(async (req, res) => {
  const mediaId = id(req.params.id);
  const media = await Media.findById(mediaId).lean();
  if (!media) throw httpError(404, 'Media not found.');

  if (media.mediaUrl || media.streamUrl) {
    return res.json({
      data: {
        mediaId: String(media._id),
        title: media.title,
        type: media.type,
        streamUrl: media.streamUrl || media.mediaUrl,
        mediaUrl: media.mediaUrl || media.streamUrl,
        url: media.streamUrl || media.mediaUrl,
        playbackUrl: media.streamUrl || media.mediaUrl,
        mimeType: media.downloadMimeType || (media.type === 'movie' ? 'video/mp4' : 'audio/mpeg'),
        thumbnailUrl: media.thumbnailUrl,
        captionsUrl: media.captionsUrl,
        lyrics: media.lyrics,
        duration: media.duration,
        transcodingStatus: media.transcodingStatus,
        isPublished: media.isPublished,
        visibility: media.visibility,
        reviewStatus: media.reviewStatus,
      },
    });
  }

  // Best playable file in storage:
  // 1. Transcoded progressive MP4 rendition (if transcoding completed)
  // 2. Otherwise raw original S3 upload (available immediately for drafts/previews)
  let playableKey = media.downloadS3Key;
  let mimeType = media.downloadMimeType || (media.type === 'movie' ? 'video/mp4' : 'audio/mp4');

  if (!playableKey && media.downloadRenditions?.length > 0) {
    const standard = media.downloadRenditions.find(r => r.quality === 'standard') || media.downloadRenditions[0];
    playableKey = standard?.key;
    if (standard?.mimeType) mimeType = standard.mimeType;
  }

  if (!playableKey) {
    playableKey = media.s3KeyOriginal;
    mimeType = media.type === 'movie' ? 'video/mp4' : 'audio/mpeg';
  }

  if (!playableKey) {
    throw httpError(404, 'No media file found in storage for preview.');
  }

  // Determine correct streaming MIME type from file extension
  let resolvedMimeType = mimeType || 'video/mp4';
  const lowerKey = playableKey.toLowerCase();
  if (lowerKey.endsWith('.mp4')) resolvedMimeType = 'video/mp4';
  else if (lowerKey.endsWith('.mov')) resolvedMimeType = 'video/quicktime';
  else if (lowerKey.endsWith('.webm')) resolvedMimeType = 'video/webm';
  else if (lowerKey.endsWith('.mp3')) resolvedMimeType = 'audio/mpeg';
  else if (lowerKey.endsWith('.wav')) resolvedMimeType = 'audio/wav';
  else if (lowerKey.endsWith('.m3u8')) resolvedMimeType = 'application/x-mpegURL';

  let streamUrl = '';
  try {
    streamUrl = await getSignedUrl(
      s3Client,
      new GetObjectCommand({
        Bucket: process.env.AWS_S3_BUCKET,
        Key: playableKey,
        ResponseContentType: resolvedMimeType,
        ResponseContentDisposition: 'inline',
      }),
      { expiresIn: 3600 }
    );
  } catch (err) {
    console.warn('Failed to sign S3 preview stream URL:', err.message);
    const bucket = process.env.AWS_S3_BUCKET;
    const region = process.env.AWS_REGION || 'us-east-1';
    if (bucket && playableKey) {
      streamUrl = `https://${bucket}.s3.${region}.amazonaws.com/${playableKey}`;
    }
  }

  res.json({
    data: {
      mediaId: String(media._id),
      title: media.title,
      type: media.type,
      streamUrl,
      mediaUrl: streamUrl,
      url: streamUrl,
      playbackUrl: streamUrl,
      mimeType: resolvedMimeType,
      thumbnailUrl: media.thumbnailUrl,
      captionsUrl: media.captionsUrl,
      lyrics: media.lyrics,
      duration: media.duration,
      transcodingStatus: media.transcodingStatus,
      isPublished: media.isPublished,
      visibility: media.visibility,
      reviewStatus: media.reviewStatus,
    },
  });
}));
router.put('/plans/:id', action(async (req, res) => {
  const planId = id(req.params.id);
  const patch = pick(req.body, [
    'name',
    'tagline',
    'price',
    'annualPrice',
    'currency',
    'description',
    'features',
    'durationMonths',
    'isActive',
    'planLevel',
    'capabilities',
    'appleProductId',
    'googleProductId',
    'appleAnnualProductId',
    'googleAnnualProductId',
  ]);
  for (const key of ['price', 'annualPrice', 'durationMonths']) {
    if (
      patch[key] !== undefined &&
      (!Number.isFinite(patch[key]) || patch[key] < 0 || (key === 'durationMonths' && !Number.isInteger(patch[key])))
    ) {
      throw httpError(400, 'Enter a valid nonnegative price and whole-month duration.');
    }
  }
  if (patch.capabilities) {
    for (const key of BOOLEAN_CAPABILITY_KEYS) {
      if (patch.capabilities[key] !== undefined && typeof patch.capabilities[key] !== 'boolean') {
        throw httpError(400, 'Capability switches must be booleans.');
      }
    }
    if (![480, 720, 1080].includes(patch.capabilities.maxVideoHeight)) {
      throw httpError(400, 'Choose a supported video resolution.');
    }
  }
  const result = await audited(req, 'plan.update', planId, Object.keys(patch), async (session) => {
    const plan = (await Subscription.findById(planId).session(session)) || new Subscription({ _id: planId });
    Object.assign(plan, patch);
    return plan.save({ session });
  });
  res.json({ data: result });
}));
function buildOrdersFilter(queryParams = {}) {
  const { status, search } = queryParams;
  const filter = {};
  if (status && status !== 'all') {
    filter.status = status;
  }
  if (search && String(search).trim()) {
    const term = String(search).trim();
    if (mongoose.isValidObjectId(term)) {
      filter.$or = [{ _id: id(term) }, { user: id(term) }];
    } else {
      const safeRegex = new RegExp(escapeRegex(term), 'i');
      filter.$or = [
        { trackingNumber: safeRegex },
        { 'addressSnapshot.name': safeRegex },
        { 'addressSnapshot.city': safeRegex },
        { 'addressSnapshot.street': safeRegex },
      ];
    }
  }
  return filter;
}

router.get('/orders', action(async (req, res) => {
  const { limit = 100 } = req.query;
  const filter = buildOrdersFilter(req.query);

  const orders = await Order.find(filter)
    .populate('user', 'username email')
    .populate('items.product', 'name price images category stock')
    .sort({ createdAt: -1 })
    .limit(Math.min(parseInt(limit, 10) || 100, 200))
    .lean();

  res.json({ data: orders });
}));

router.get('/orders/export', action(async (req, res) => {
  const filter = buildOrdersFilter(req.query);
  const orders = await Order.find(filter)
    .populate('user', 'username email')
    .populate('items.product', 'name price')
    .sort({ createdAt: -1 })
    .limit(2000)
    .lean();

  const csv = formatOrdersCsv(orders);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="orders-export-${new Date().toISOString().slice(0, 10)}.csv"`
  );
  res.status(200).send(csv);
}));

router.get('/orders/:id', action(async (req, res) => {
  const order = await Order.findById(id(req.params.id))
    .populate('user', 'username email')
    .populate('items.product', 'name price images category stock')
    .lean();
  if (!order) throw httpError(404, 'Order not found.');
  res.json({ data: order });
}));

router.get('/orders/:id/invoice', action(async (req, res) => {
  const { invoice } = await getAdminOrderInvoice({ orderId: req.params.id });
  return sendInvoiceHttpResponse(res, invoice, {
    format: req.query.format || 'json',
    autoprint: req.query.autoprint === '1' || req.query.autoprint === 'true',
  });
}));

router.post('/orders/:id/send-invoice', action(async (req, res) => {
  const { order } = await getAdminOrderInvoice({ orderId: req.params.id });
  const result = await emailOrderInvoice({ order });
  res.json({ data: result, message: `Invoice sent to ${result.sentTo}` });
}));

router.patch('/orders/:id', action(async (req, res) => {
  const orderId = id(req.params.id);
  const {
    status,
    trackingNumber,
    carrier,
    trackingUrl,
    estimatedDeliveryAt,
    adminNotes,
    location,
    statusNote,
    courierProvider,
  } = req.body;
  const ALLOWED_STATUSES = ['paid', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'refunded'];
  if (!ALLOWED_STATUSES.includes(status)) {
    throw httpError(400, 'Invalid fulfillment status.');
  }
  if (
    ['shipped', 'out_for_delivery'].includes(status) &&
    trackingNumber !== undefined &&
    (typeof trackingNumber !== 'string' || trackingNumber.length > 200)
  ) {
    throw httpError(400, 'Invalid tracking number.');
  }

  const order = await audited(
    req,
    'order.fulfill',
    orderId,
    ['status', 'trackingNumber', 'carrier', 'trackingUrl', 'courierProvider'],
    async (session) => {
      const existing = await Order.findById(orderId).session(session);
      if (!existing) throw httpError(404, 'Order not found.');

      const resolvedTracking =
        trackingNumber !== undefined ? String(trackingNumber).trim() : existing.trackingNumber || '';
      if (status === 'shipped' && !resolvedTracking) {
        throw httpError(400, 'Tracking number is required when marking an order as shipped.');
      }

      if (status === 'cancelled') {
        await releaseInventory(orderId, 'cancelled', session);
      }

      const updateFields = { status };
      if (trackingNumber !== undefined) updateFields.trackingNumber = resolvedTracking;
      if (carrier !== undefined) updateFields.carrier = String(carrier).trim();
      if (courierProvider !== undefined) updateFields.courierProvider = String(courierProvider).trim().toLowerCase();
      if (adminNotes !== undefined) updateFields.adminNotes = String(adminNotes).slice(0, 2000);
      if (estimatedDeliveryAt !== undefined) {
        updateFields.estimatedDeliveryAt = estimatedDeliveryAt ? new Date(estimatedDeliveryAt) : null;
      }

      const resolvedCarrier =
        updateFields.carrier !== undefined ? updateFields.carrier : existing.carrier || 'USPS';
      if (trackingUrl !== undefined || resolvedTracking) {
        const providerDoc = await CourierIntegration.findOne({
          providerKey: updateFields.courierProvider || existing.courierProvider || 'manual',
        }).lean();
        updateFields.trackingUrl = buildCarrierTrackingUrl({
          carrier: resolvedCarrier,
          trackingNumber: resolvedTracking,
          explicitUrl: trackingUrl !== undefined ? trackingUrl : existing.trackingUrl,
          template: providerDoc?.config?.trackingUrlTemplate,
        });
      }

      const now = new Date();
      if (status === 'processing' && !existing.packedAt) updateFields.packedAt = now;
      if (status === 'shipped' && !existing.shippedAt) updateFields.shippedAt = now;
      if (status === 'out_for_delivery' && !existing.outForDeliveryAt) updateFields.outForDeliveryAt = now;
      if (status === 'delivered' && !existing.deliveredAt) updateFields.deliveredAt = now;
      if (status === 'cancelled' && !existing.cancelledAt) updateFields.cancelledAt = now;

      const STATUS_LABELS = {
        paid: 'Payment Confirmed',
        processing: 'Order Packed & Preparing Dispatch',
        shipped: `Shipped via ${resolvedCarrier || 'Courier'}`,
        out_for_delivery: 'Out for Delivery',
        delivered: 'Delivered',
        cancelled: 'Order Canceled',
        refunded: 'Order Refunded',
      };

      const timelineEvent = {
        status,
        title: STATUS_LABELS[status] || status,
        description:
          (typeof statusNote === 'string' && statusNote.trim()) ||
          (status === 'shipped' && resolvedTracking
            ? `Tracking #${resolvedTracking}${resolvedCarrier ? ` (${resolvedCarrier})` : ''}`
            : ''),
        location: typeof location === 'string' ? location.trim() : '',
        source: 'admin',
        timestamp: now,
      };

      const item = await Order.findByIdAndUpdate(
        orderId,
        {
          $set: updateFields,
          $push: { trackingEvents: timelineEvent },
        },
        { new: true, runValidators: true, session }
      )
        .populate('user', 'username email')
        .populate('items.product', 'name price images category');

      if (['processing', 'shipped', 'out_for_delivery', 'delivered'].includes(status) && existing.user) {
        const shortId = String(orderId).slice(-6).toUpperCase();
        const notifyTitles = {
          processing: 'Order Packed 📦',
          shipped: 'Order Shipped 🚚',
          out_for_delivery: 'Out for Delivery 📍',
          delivered: 'Order Delivered 🎉',
        };
        const notifyMessages = {
          processing: `Your order #${shortId} is packed and getting ready to ship.`,
          shipped: `Your order #${shortId} was shipped via ${resolvedCarrier}. Tracking: ${resolvedTracking}`,
          out_for_delivery: `Your order #${shortId} is out for delivery today.`,
          delivered: `Your order #${shortId} has been delivered!`,
        };
        await Notification.create({
          userId: existing.user,
          title: notifyTitles[status] || 'Order Update',
          message: notifyMessages[status],
          type: 'order',
          link: '/(tabs)/profile/orderHistory',
        }).catch(() => {});
      }

      return item;
    }
  );

  if (['processing', 'shipped', 'out_for_delivery', 'delivered'].includes(order?.status) && order?.user?.email) {
    void sendOrderFulfillmentEmail(order.user.email, {
      customerName: order.user.firstName || order.user.username || 'Listener',
      orderId: String(order._id),
      status: order.status,
      carrier: order.carrier || '',
      trackingNumber: order.trackingNumber || '',
      trackingUrl: order.trackingUrl || '',
      estimatedDeliveryAt: order.estimatedDeliveryAt,
      note: typeof statusNote === 'string' ? statusNote.trim() : '',
    });
  }

  res.json({ data: order });
}));

router.post('/orders/:id/tracking-event', action(async (req, res) => {
  const orderId = id(req.params.id);
  const { title, description = '', location = '', status } = req.body;
  if (typeof title !== 'string' || !title.trim()) {
    throw httpError(400, 'Checkpoint title is required.');
  }
  const existing = await Order.findById(orderId);
  if (!existing) throw httpError(404, 'Order not found.');

  const eventStatus = status && ['processing', 'shipped', 'out_for_delivery', 'delivered'].includes(status)
    ? status
    : existing.status;

  const updateFields = {};
  if (eventStatus !== existing.status) {
    updateFields.status = eventStatus;
    const now = new Date();
    if (eventStatus === 'shipped' && !existing.shippedAt) updateFields.shippedAt = now;
    if (eventStatus === 'out_for_delivery' && !existing.outForDeliveryAt) updateFields.outForDeliveryAt = now;
    if (eventStatus === 'delivered' && !existing.deliveredAt) updateFields.deliveredAt = now;
  }

  const order = await audited(req, 'order.tracking_event', orderId, ['trackingEvents'], async (session) => {
    return Order.findByIdAndUpdate(
      orderId,
      {
        ...(Object.keys(updateFields).length ? { $set: updateFields } : {}),
        $push: {
          trackingEvents: {
            status: eventStatus,
            title: title.trim().slice(0, 140),
            description: String(description || '').trim().slice(0, 500),
            location: String(location || '').trim().slice(0, 140),
            source: 'admin',
            timestamp: new Date(),
          },
        },
      },
      { new: true, session }
    )
      .populate('user', 'username email')
      .populate('items.product', 'name price images category');
  });

  res.json({ data: order });
}));

router.post('/orders/:id/dispatch-courier', action(async (req, res) => {
  const orderId = id(req.params.id);
  const { providerKey, carrier, trackingNumber, trackingUrl, estimatedDeliveryAt, note } = req.body;
  await ensureDefaultCouriers();

  const existing = await Order.findById(orderId).populate('user', 'username email');
  if (!existing) throw httpError(404, 'Order not found.');
  if (!['paid', 'processing', 'shipped'].includes(existing.status)) {
    throw httpError(409, `Order in status "${existing.status}" cannot be dispatched.`);
  }

  const integration = providerKey
    ? await CourierIntegration.findOne({ providerKey: String(providerKey).trim().toLowerCase() })
    : await CourierIntegration.findOne({ isDefault: true, isEnabled: true });

  if (!integration) {
    throw httpError(404, 'Selected courier integration was not found.');
  }
  if (!integration.isEnabled) {
    throw httpError(409, `${integration.displayName} is currently disabled. Enable it in Courier Integrations first.`);
  }

  const dispatchResult = await dispatchViaCourier({
    integration,
    order: existing,
    carrier,
    trackingNumber,
    trackingUrl,
  });

  if (!dispatchResult.trackingNumber) {
    throw httpError(400, 'Tracking number is required to complete shipment dispatch.');
  }

  const order = await audited(
    req,
    'order.dispatch_courier',
    orderId,
    ['status', 'courierProvider', 'carrier', 'trackingNumber', 'trackingUrl'],
    async (session) => {
      const now = new Date();
      const updated = await Order.findByIdAndUpdate(
        orderId,
        {
          $set: {
            status: 'shipped',
            shippedAt: existing.shippedAt || now,
            courierProvider: dispatchResult.providerKey,
            courierShipmentId: dispatchResult.shipmentId || existing.courierShipmentId,
            shippingLabelUrl: dispatchResult.labelUrl || existing.shippingLabelUrl,
            carrier: dispatchResult.carrier,
            trackingNumber: dispatchResult.trackingNumber,
            trackingUrl: dispatchResult.trackingUrl,
            ...(estimatedDeliveryAt !== undefined
              ? { estimatedDeliveryAt: estimatedDeliveryAt ? new Date(estimatedDeliveryAt) : null }
              : {}),
          },
          $push: {
            trackingEvents: {
              status: 'shipped',
              title: `Dispatched via ${dispatchResult.carrier}`,
              description:
                (typeof note === 'string' && note.trim()) ||
                `Tracking #${dispatchResult.trackingNumber} assigned (${integration.displayName}).`,
              source: dispatchResult.providerKey === 'manual' ? 'admin' : 'courier',
              timestamp: now,
            },
          },
        },
        { new: true, session }
      )
        .populate('user', 'username email')
        .populate('items.product', 'name price images category');

      if (existing.user) {
        await Notification.create({
          userId: existing.user._id || existing.user,
          title: 'Order Shipped 🚚',
          message: `Your order #${String(orderId).slice(-6).toUpperCase()} was dispatched via ${dispatchResult.carrier}. Tracking: ${dispatchResult.trackingNumber}`,
          type: 'order',
          link: '/(tabs)/profile/orderHistory',
        }).catch(() => {});
      }
      return updated;
    }
  );

  if (order?.user?.email) {
    void sendOrderFulfillmentEmail(order.user.email, {
      customerName: order.user.firstName || order.user.username || 'Listener',
      orderId: String(order._id),
      status: 'shipped',
      carrier: order.carrier || '',
      trackingNumber: order.trackingNumber || '',
      trackingUrl: order.trackingUrl || '',
      estimatedDeliveryAt: order.estimatedDeliveryAt,
      note: typeof note === 'string' ? note.trim() : '',
    });
  }

  res.json({ data: order });
}));

router.post('/orders/:id/refund', action(async (req, res) => {
  const orderId = id(req.params.id);
  const existing = await Order.findById(orderId);
  if (!existing) throw httpError(404, 'Order not found.');
  if (existing.status === 'refunded') throw httpError(400, 'Order has already been refunded.');

  const payment = await Payment.findOne({ orderId: existing._id });
  let refundData = null;
  if (payment && payment.stripePaymentIntentId && process.env.STRIPE_SECRET_KEY) {
    try {
      const { getStripe } = await import('../../config/stripe.js');
      const stripe = getStripe();
      const refund = await stripe.refunds.create(
        { payment_intent: payment.stripePaymentIntentId },
        { idempotencyKey: `admin-refund:${payment._id}` }
      );
      payment.refundStatus = 'succeeded';
      payment.stripeRefundId = refund.id;
      await payment.save();
      refundData = { refundId: refund.id, amount: refund.amount };
    } catch (err) {
      console.warn('Stripe refund warning:', err.message);
    }
  }

  const order = await audited(req, 'order.refund', orderId, ['status'], async (session) => {
    await releaseInventory(orderId, 'refunded', session);
    const item = await Order.findByIdAndUpdate(
      orderId,
      { $set: { status: 'refunded', refundReason: req.body.reason || 'Admin processed refund' } },
      { new: true, session }
    );
    if (existing.user) {
      await Notification.create({
        userId: existing.user,
        title: 'Refund Processed 💳',
        message: `Your refund for order #${String(orderId).slice(-6)} has been processed successfully.`,
        type: 'order',
        link: '/(tabs)/profile/orderHistory',
      }).catch(() => {});
    }
    return item;
  });

  if (existing.user) {
    const refundCustomer = await User.findById(existing.user).select('email username firstName').lean().catch(() => null);
    if (refundCustomer?.email) {
      void sendOrderRefundEmail(refundCustomer.email, {
        customerName: refundCustomer.firstName || refundCustomer.username || 'Listener',
        orderId: String(order?._id || orderId),
        refundAmountCents: refundData?.amount,
        refundAmountDollars: order?.totalAmount ?? existing.totalAmount,
        currency: order?.currency || existing.currency || 'usd',
        reason: order?.refundReason || req.body.reason || 'Admin processed refund',
        refundedAt: new Date(),
      });
    }
  }

  res.json({ data: order, refund: refundData });
}));
router.post('/orders/:id/notify', action(async (req, res) => {
  const order = await Order.findById(id(req.params.id));
  if (!order || !['processing', 'shipped', 'out_for_delivery', 'delivered'].includes(order.status)) {
    throw httpError(409, 'Order is not ready for a shipping update push.');
  }
  const eventKey = `order:${order.id}:${order.status}`;
  const subtitle = `Order ${order.status.replace(/_/g, ' ').toUpperCase()}`;
  const title = 'Order update';
  const body = `Order #${String(order.id).slice(-6).toUpperCase()} status updated to ${order.status.replace(/_/g, ' ')}.`;
  const ctaLabel = 'View Order';

  const result = await queuePush({
    eventKey,
    category: 'orders',
    subtitle,
    title,
    body,
    ctaLabel,
    data: { type: 'orders' },
    userId: order.user,
  });

  if (order.user) {
    await Notification.create({
      userId: order.user,
      title,
      message: body,
      type: 'order',
      link: '/(tabs)/profile/orderHistory',
      metadata: { subtitle, ctaLabel, eventKey, category: 'orders' },
    }).catch(() => {});
  }

  res.json({ data: result });
}));

router.post('/media/:id/announce', action(async (req, res) => {
  if (process.env.PUSH_ENABLED !== 'true') throw httpError(503, 'Notifications are awaiting developer setup.');
  const media = await Media.findOne({ _id: id(req.params.id), ...publicMedia() });
  if (!media) throw httpError(409, 'Publish an available title first.');

  const artistIds = (await ReleaseArtist.find({ media: media._id, isActive: true }).select('_id').lean()).map((x) => x._id);
  const eventKey = `release:${media.id}`;
  const subtitle = 'New Drop';
  const title = media.title || 'New release';
  const body = `${media.title || 'A new title'} is now streaming on Music Collision Radio.`;
  const imageUrl = media.thumbnailUrl || '';
  const ctaLabel = 'Listen Now';
  const data = { type: 'media', id: media.id };

  const result = await queuePush({
    artistIds,
    eventKey,
    category: 'releases',
    subtitle,
    title,
    body,
    imageUrl,
    ctaLabel,
    data,
  });

  const targetUserIds = artistIds.length
    ? await UserFollowArtist.distinct('userId', { artistId: { $in: artistIds }, isActive: true })
    : null;
  await distributeInAppBroadcast({
    title,
    subtitle,
    body,
    imageUrl,
    ctaLabel,
    category: 'releases',
    data,
    eventKey,
    targetUserIds,
  });

  res.json({ data: result });
}));
router.get('/users',action(async(req,res)=>{
 const users=await User.find({isDeleted:{$ne:true}}).select('username email role adminPermissions isEmailVerified isBan isDeactivated createdAt updatedAt').sort({createdAt:-1}).limit(150).lean();
 res.json({data:users});
}));

async function enrichAdminUsersList(users = []) {
  if (!users.length) return [];
  const userIds = users.map((u) => u._id);

  const [profiles, activeSubs, orderStats, artistLinks] = await Promise.all([
    UserProfile.find({ userId: { $in: userIds } })
      .select('userId avatarUrl status bio language')
      .lean(),
    UserSubscription.find({
      userId: { $in: userIds },
      status: { $in: ['active', 'grace'] },
    })
      .populate('subscriptionId', 'name planLevel')
      .sort({ createdAt: -1 })
      .lean(),
    Order.aggregate([
      {
        $match: {
          user: { $in: userIds },
          status: { $nin: ['pending', 'cancelled', 'failed'] },
        },
      },
      {
        $group: {
          _id: '$user',
          orderCount: { $sum: 1 },
          totalSpent: { $sum: { $ifNull: ['$totalAmount', 0] } },
          lastOrderAt: { $max: '$createdAt' },
        },
      },
    ]),
    ReleaseArtist.find({ ownerId: { $in: userIds } })
      .select('ownerId name isActive')
      .lean(),
  ]);

  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));
  const subMap = new Map();
  for (const s of activeSubs) {
    const key = String(s.userId);
    if (!subMap.has(key)) {
      subMap.set(key, {
        _id: s._id,
        status: s.status,
        planName: s.subscriptionId?.name || 'Member',
        planLevel: s.subscriptionId?.planLevel ?? 1,
        billingCycle: s.billingCycle || 'monthly',
        endDate: s.endDate,
      });
    }
  }
  const orderMap = new Map(orderStats.map((o) => [String(o._id), o]));
  const artistMap = new Map(artistLinks.map((a) => [String(a.ownerId), a]));

  return Promise.all(
    users.map(async (u) => {
      const uid = String(u._id);
      const prof = profileMap.get(uid);
      const ord = orderMap.get(uid);
      const art = artistMap.get(uid);
      const resolvedAvatar = prof?.avatarUrl
        ? await resolveAccessibleImageUrl(prof.avatarUrl, s3Client).catch(() => prof.avatarUrl)
        : '';

      return {
        ...u,
        avatarUrl: resolvedAvatar || '',
        profileStatus: prof?.status || 'active',
        subscription: subMap.get(uid) || null,
        orderCount: ord?.orderCount || 0,
        totalSpent: Number((ord?.totalSpent || 0).toFixed(2)),
        lastOrderAt: ord?.lastOrderAt || null,
        artistProfile: art
          ? { _id: art._id, name: art.name, isActive: Boolean(art.isActive) }
          : null,
      };
    })
  );
}

router.get('/users/directory', action(async (req, res) => {
  const filter = buildAdminUsersFilter(req.query);
  const sort = resolveUsersSort(req.query.sort);
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(10, parseInt(req.query.limit, 10) || 25));
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000);
  const baseNotDeleted = { isDeleted: { $ne: true } };

  const [
    rawUsers,
    total,
    totalUsers,
    verifiedUsers,
    bannedUsers,
    deactivatedUsers,
    deletedUsers,
    artistCount,
    adminCount,
    newLast7d,
  ] = await Promise.all([
    User.find(filter)
      .select(
        'username firstName lastName email countryCode phoneNumber role adminPermissions isEmailVerified isPhoneVerified isBan isDeactivated isDeleted deletedAt deletedBy deletedOriginalEmail deletedOriginalUsername purgeAfter isPiiPurged purgedAt tokenVersion createdAt updatedAt'
      )
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    User.countDocuments(filter),
    User.countDocuments(baseNotDeleted),
    User.countDocuments({ ...baseNotDeleted, isEmailVerified: true }),
    User.countDocuments({ ...baseNotDeleted, isBan: true }),
    User.countDocuments({ ...baseNotDeleted, isBan: { $ne: true }, isDeactivated: true }),
    User.countDocuments({ isDeleted: true }),
    User.countDocuments({ ...baseNotDeleted, role: 'artist' }),
    User.countDocuments({ ...baseNotDeleted, role: 'admin' }),
    User.countDocuments({ ...baseNotDeleted, createdAt: { $gte: sevenDaysAgo } }),
  ]);

  const items = await enrichAdminUsersList(rawUsers);

  res.json({
    data: {
      items,
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
      summary: {
        totalUsers,
        activeUsers: Math.max(0, totalUsers - bannedUsers - deactivatedUsers),
        verifiedUsers,
        unverifiedUsers: Math.max(0, totalUsers - verifiedUsers),
        bannedUsers,
        deactivatedUsers,
        deletedUsers,
        artistCount,
        adminCount,
        newLast7d,
      },
    },
  });
}));

router.get('/users/export', action(async (req, res) => {
  const filter = buildAdminUsersFilter(req.query);
  const sort = resolveUsersSort(req.query.sort);
  const rawUsers = await User.find(filter)
    .select(
      'username firstName lastName email countryCode phoneNumber role isEmailVerified isBan isDeactivated isDeleted deletedAt deletedOriginalEmail deletedOriginalUsername purgeAfter isPiiPurged purgedAt createdAt'
    )
    .sort(sort)
    .limit(2000)
    .lean();

  const enriched = await enrichAdminUsersList(rawUsers);
  const csv = formatUsersDirectoryCsv(enriched);
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="registered-users-${stamp}.csv"`);
  return res.send(csv);
}));

router.get('/users/:id', action(async (req, res) => {
  const userId = id(req.params.id);
  const user = await User.findOne({ _id: userId })
    .select(
      'username firstName lastName email countryCode phoneNumber role adminPermissions isEmailVerified isPhoneVerified isBan isDeactivated isDeleted deletedAt deletedBy deletedOriginalEmail deletedOriginalUsername purgeAfter isPiiPurged purgedAt tokenVersion createdAt updatedAt'
    )
    .lean();
  if (!user) throw httpError(404, 'User not found.');

  const [profile, artist, subscriptions, orders, orderTotals, playlists, sessions, devices, recentAudit] =
    await Promise.all([
      UserProfile.findOne({ userId }).lean(),
      ReleaseArtist.findOne({ ownerId: userId }).select('name isActive genres verifiedAt createdAt').lean(),
      UserSubscription.find({ userId })
        .populate('subscriptionId', 'name planLevel currency price annualPrice')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      Order.find({ user: userId })
        .select('totalAmount currency status items carrier trackingNumber createdAt')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      Order.aggregate([
        { $match: { user: user._id, status: { $nin: ['pending', 'cancelled', 'failed'] } } },
        { $group: { _id: null, count: { $sum: 1 }, totalSpent: { $sum: { $ifNull: ['$totalAmount', 0] } } } },
      ]),
      Playlist.find({ createdBy: userId, isActive: { $ne: false } })
        .select('name visibility mediaItems createdAt')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      Session.find({ userId, isActive: true })
        .select('deviceInfo ipAddress location createdAt updatedAt')
        .sort({ updatedAt: -1 })
        .limit(15)
        .lean(),
      Device.find({ userId })
        .select('platform deviceName appVersion updatedAt')
        .sort({ updatedAt: -1 })
        .limit(10)
        .lean(),
      Audit.find({ target: String(userId) })
        .populate('actor', 'username email')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
    ]);

  const resolvedAvatar = profile?.avatarUrl
    ? await resolveAccessibleImageUrl(profile.avatarUrl, s3Client).catch(() => profile.avatarUrl)
    : '';

  res.json({
    data: {
      user: { ...user, avatarUrl: resolvedAvatar || '' },
      profile: profile ? { ...profile, avatarUrl: resolvedAvatar || '' } : null,
      artist: artist || null,
      subscriptions,
      orders,
      orderSummary: {
        orderCount: orderTotals[0]?.count || 0,
        totalSpent: Number((orderTotals[0]?.totalSpent || 0).toFixed(2)),
      },
      playlists: (playlists || []).map((pl) => ({
        _id: pl._id,
        name: pl.name,
        visibility: pl.visibility,
        mediaCount: Array.isArray(pl.mediaItems) ? pl.mediaItems.length : 0,
        createdAt: pl.createdAt,
      })),
      sessions,
      devices,
      recentAudit,
    },
  });
}));

router.patch('/users/:id', action(async (req, res) => {
  const userId = id(req.params.id);
  const patch = pick(req.body, [
    'role',
    'isBan',
    'isDeactivated',
    'isEmailVerified',
    'firstName',
    'lastName',
  ]);
  if (patch.role !== undefined && !['user', 'artist', 'admin'].includes(patch.role)) {
    throw httpError(400, 'Invalid role. Supported roles: user, artist, admin.');
  }
  if (patch.firstName !== undefined) {
    patch.firstName = String(patch.firstName || '').trim().slice(0, 80);
  }
  if (patch.lastName !== undefined) {
    patch.lastName = String(patch.lastName || '').trim().slice(0, 80);
  }
  if (Object.keys(patch).length === 0) {
    throw httpError(400, 'No valid user fields provided to update.');
  }
  if (String(userId) === String(req.user.userId)) {
    if (patch.isBan === true || patch.isDeactivated === true) {
      throw httpError(400, 'You cannot ban or deactivate your own admin account.');
    }
    if (patch.role && patch.role !== 'admin') {
      throw httpError(400, 'You cannot remove your own admin role.');
    }
  }

  const revokeTokens = patch.isBan === true || patch.isDeactivated === true || Boolean(patch.role);
  const updateOps = {
    $set: patch,
    ...(revokeTokens ? { $inc: { tokenVersion: 1 } } : {}),
  };

  const item = await audited(req, 'user.update', userId, Object.keys(patch), async (session) => {
    const user = await User.findOneAndUpdate(
      { _id: userId, isDeleted: { $ne: true } },
      updateOps,
      { new: true, session }
    ).select(
      'username firstName lastName email role adminPermissions isEmailVerified isBan isDeactivated tokenVersion'
    );
    if (!user) throw httpError(404, 'User not found.');

    if (patch.isBan !== undefined || patch.isDeactivated !== undefined || patch.role !== undefined) {
      const profileSet = {};
      if (patch.role !== undefined) profileSet.role = patch.role;
      if (patch.isBan !== undefined || patch.isDeactivated !== undefined) {
        profileSet.status = user.isBan ? 'suspended' : user.isDeactivated ? 'deactivated' : 'active';
      }
      await UserProfile.findOneAndUpdate({ userId }, { $set: profileSet }, { session });
    }
    if (patch.isBan === true || patch.isDeactivated === true) {
      await Session.updateMany({ userId, isActive: true }, { $set: { isActive: false } }, { session });
    }
    return user;
  });

  res.json({ data: item });
}));

router.post('/users/:id/revoke-sessions', action(async (req, res) => {
  const userId = id(req.params.id);
  const result = await audited(
    req,
    'user.sessions.revoke',
    userId,
    ['tokenVersion', 'sessions'],
    async (session) => {
      const user = await User.findOneAndUpdate(
        { _id: userId, isDeleted: { $ne: true } },
        { $inc: { tokenVersion: 1 } },
        { new: true, session }
      ).select('username email tokenVersion');
      if (!user) throw httpError(404, 'User not found.');
      const sessRes = await Session.updateMany(
        { userId, isActive: true },
        { $set: { isActive: false } },
        { session }
      );
      return { user, deactivatedSessions: sessRes.modifiedCount || 0 };
    }
  );
  res.json({
    data: {
      revoked: true,
      tokenVersion: result.user.tokenVersion,
      deactivatedSessions: result.deactivatedSessions,
    },
  });
}));

router.delete('/users/:id', action(async (req, res) => {
  const userId = id(req.params.id);
  if (String(userId) === String(req.user.userId)) {
    throw httpError(400, 'You cannot delete your own admin account.');
  }
  const deletedUser = await audited(
    req,
    'user.delete',
    userId,
    ['isDeleted', 'isDeactivated', 'deletedAt', 'purgeAfter'],
    async (session) => {
      const existing = await User.findOne({ _id: userId, isDeleted: { $ne: true } })
        .select('username email deletedOriginalEmail deletedOriginalUsername')
        .session(session)
        .lean();
      if (!existing) throw httpError(404, 'User not found.');
      const archivedPatch = buildArchivedAccountPatch(userId, existing, { deletedBy: 'admin' });
      const user = await User.findByIdAndUpdate(
        userId,
        { $set: archivedPatch, $inc: { tokenVersion: 1 } },
        { new: true, session }
      ).select('username email isDeleted deletedAt purgeAfter deletedOriginalEmail');
      await UserProfile.findOneAndUpdate({ userId }, { $set: { status: 'deleted' } }, { session });
      await revokeUserAuthArtifacts(
        userId,
        { Session, EmailVerificationToken, PasswordResetToken, Device },
        session
      );
      return user;
    }
  );
  res.json({ data: { deleted: true, _id: deletedUser._id } });
}));

router.post('/users/:id/restore', action(async (req, res) => {
  const userId = id(req.params.id);
  const restored = await audited(
    req,
    'user.restore',
    userId,
    ['isDeleted', 'isDeactivated', 'email', 'username'],
    async (session) => {
      const deletedUser = await User.findOne({ _id: userId, isDeleted: true })
        .select(
          'username email isBan deletedOriginalEmail deletedOriginalUsername isPiiPurged'
        )
        .session(session)
        .lean();
      if (!deletedUser) throw httpError(404, 'Deleted user not found.');
      if (deletedUser.isPiiPurged || !deletedUser.deletedOriginalEmail) {
        throw httpError(
          400,
          'This account has already been PII-purged and cannot be restored.'
        );
      }

      const emailTaken = await User.findOne({
        _id: { $ne: userId },
        email: deletedUser.deletedOriginalEmail,
      })
        .select('_id isDeleted')
        .session(session)
        .lean();
      if (emailTaken) {
        throw httpError(
          409,
          'That email is already claimed by another account and cannot be restored.'
        );
      }

      const baseUsername =
        deletedUser.deletedOriginalUsername ||
        deletedUser.deletedOriginalEmail.split('@')[0];
      const restoredUsername = await resolveAvailableUsername(User, baseUsername);

      const user = await User.findByIdAndUpdate(
        userId,
        {
          $set: {
            email: deletedUser.deletedOriginalEmail,
            username: restoredUsername,
            isDeleted: false,
            isDeactivated: false,
            deletedAt: null,
            deletedBy: null,
            deletedOriginalEmail: null,
            deletedOriginalUsername: null,
            purgeAfter: null,
            isPiiPurged: false,
            purgedAt: null,
          },
          $inc: { tokenVersion: 1 },
        },
        { new: true, session }
      ).select('username email isDeleted isDeactivated isBan');

      await UserProfile.findOneAndUpdate(
        { userId },
        { $set: { status: deletedUser.isBan ? 'suspended' : 'active' } },
        { session }
      );

      return user;
    }
  );
  res.json({ data: { restored: true, user: restored } });
}));

router.post('/users/:id/purge', action(async (req, res) => {
  const userId = id(req.params.id);
  const purged = await audited(
    req,
    'user.purge',
    userId,
    ['isPiiPurged', 'purgedAt', 'deletedOriginalEmail'],
    async (session) => {
      const existing = await User.findById(userId)
        .select('_id username email deletedOriginalUsername isDeleted isPiiPurged')
        .session(session)
        .lean();
      if (!existing) throw httpError(404, 'User not found.');
      if (!existing.isDeleted) {
        throw httpError(400, 'Delete the account first before purging personal data.');
      }

      const result = await purgeDeletedUserPii(
        userId,
        {
          UserAuth: User,
          UserProfile,
          Address,
          Session,
          EmailVerificationToken,
          PasswordResetToken,
          Device,
        },
        { session }
      );
      return {
        _id: existing._id,
        username: existing.deletedOriginalUsername || existing.username,
        purgedAt: result.purgedAt,
      };
    }
  );
  res.json({ data: { purged: true, _id: purged._id, purgedAt: purged.purgedAt } });
}));
router.get('/audit', action(async (req, res) => {
  const {
    action: actionFilter,
    targetType,
    search,
    startDate,
    endDate,
    actor: actorFilter,
    limit = 50,
    page = 1,
  } = req.query;

  const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
  const skip = (parsedPage - 1) * parsedLimit;

  const query = {};

  if (actionFilter && actionFilter !== 'all') {
    query.action = new RegExp(`^${actionFilter}`, 'i');
  }

  if (targetType && targetType !== 'all') {
    query.targetType = targetType.toLowerCase();
  }

  if (actorFilter && mongoose.isValidObjectId(actorFilter)) {
    query.actor = actorFilter;
  }

  if (startDate || endDate) {
    query.createdAt = {};
    if (startDate) query.createdAt.$gte = new Date(startDate);
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      query.createdAt.$lte = end;
    }
  }

  if (search && search.trim()) {
    const s = search.trim();
    query.$or = [
      { action: new RegExp(s, 'i') },
      { target: new RegExp(s, 'i') },
      { targetTitle: new RegExp(s, 'i') },
      { 'details.note': new RegExp(s, 'i') },
      { ip: new RegExp(s, 'i') },
    ];
  }

  const [logs, total, categoryAgg, totalAllTime] = await Promise.all([
    Audit.find(query)
      .populate('actor', 'username email role firstName lastName')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .lean(),
    Audit.countDocuments(query),
    Audit.aggregate([
      {
        $group: {
          _id: { $arrayElemAt: [{ $split: ["$action", "."] }, 0] },
          count: { $sum: 1 },
        },
      },
    ]),
    Audit.countDocuments(),
  ]);

  const categories = Object.fromEntries(categoryAgg.map((c) => [c._id || 'other', c.count]));

  res.json({
    data: {
      logs,
      pagination: {
        total,
        page: parsedPage,
        limit: parsedLimit,
        pages: Math.ceil(total / parsedLimit) || 1,
      },
      stats: {
        totalAllTime,
        filteredTotal: total,
        categories,
      },
    },
  });
}));
router.get('/push-stats', action(async (req, res) => {
  const now = new Date();
  const [deviceCount, androidCount, iosCount, queuedCount, deliveredCount, failedCount, scheduledCount, openedAgg] =
    await Promise.all([
      Device.countDocuments({ expiresAt: { $gt: now } }),
      Device.countDocuments({ expiresAt: { $gt: now }, platform: 'android' }),
      Device.countDocuments({ expiresAt: { $gt: now }, platform: 'ios' }),
      Delivery.countDocuments({ status: 'queued' }),
      Delivery.countDocuments({ status: { $in: ['delivered', 'receipt'] } }),
      Delivery.countDocuments({ status: 'failed' }),
      ScheduledBroadcast.countDocuments({ status: 'scheduled' }),
      ScheduledBroadcast.aggregate([{ $group: { _id: null, openedCount: { $sum: '$openedCount' } } }]),
    ]);
  const openedCount = openedAgg[0]?.openedCount || 0;
  const openRate =
    deliveredCount > 0 ? Math.min(100, Number(((openedCount / deliveredCount) * 100).toFixed(1))) : 0;

  res.json({
    data: {
      deviceCount,
      androidCount,
      iosCount,
      queuedCount: queuedCount + scheduledCount,
      deliveredCount,
      failedCount,
      scheduledCount,
      openedCount,
      openRate,
      configured: process.env.PUSH_ENABLED === 'true',
    },
  });
}));

router.post('/push/estimate', action(async (req, res) => {
  const { segment = 'all', artistId, platform = 'all', testEmail = '' } = req.body || {};
  const artistIds = artistId && mongoose.isValidObjectId(artistId) ? [id(artistId)] : undefined;
  const reach = await estimateReach({
    segment: VALID_SEGMENTS.includes(segment) ? segment : 'all',
    artistIds,
    platform: VALID_PLATFORMS.includes(platform) ? platform : 'all',
    testEmail,
    fallbackUserId: req.user.userId,
  });
  res.json({ data: reach });
}));

router.get('/broadcasts', action(async (req, res) => {
  const [campaigns, deliveryAggs] = await Promise.all([
    ScheduledBroadcast.find().sort({ createdAt: -1 }).limit(50).lean(),
    Delivery.aggregate([
      {
        $group: {
          _id: '$eventKey',
          totalCount: { $sum: 1 },
          queuedCount: { $sum: { $cond: [{ $eq: ['$status', 'queued'] }, 1, 0] } },
          processingCount: { $sum: { $cond: [{ $eq: ['$status', 'processing'] }, 1, 0] } },
          deliveredCount: { $sum: { $cond: [{ $in: ['$status', ['delivered', 'receipt']] }, 1, 0] } },
          failedCount: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
          openedDeliveries: { $sum: { $cond: [{ $ifNull: ['$openedAt', false] }, 1, 0] } },
          sampleTitle: { $first: '$title' },
          sampleSubtitle: { $first: '$subtitle' },
          sampleBody: { $first: '$body' },
          sampleImageUrl: { $first: '$imageUrl' },
          sampleCategory: { $first: '$category' },
          latestAt: { $max: '$createdAt' },
        },
      },
      { $sort: { latestAt: -1 } },
      { $limit: 80 },
    ]),
  ]);

  const rows = summarizeCampaignRows(campaigns, deliveryAggs);
  const resolvedRows = await Promise.all(
    rows.map(async (row) =>
      row.imageUrl
        ? { ...row, imageUrl: await resolveAccessibleImageUrl(row.imageUrl, s3Client) }
        : row
    )
  );
  res.json({ data: resolvedRows });
}));

router.get('/broadcasts/:eventKey/details', action(async (req, res) => {
  const eventKey = decodeURIComponent(req.params.eventKey || '').trim();
  if (!eventKey) throw httpError(400, 'Event key is required.');

  const [campaign, deliveries] = await Promise.all([
    ScheduledBroadcast.findOne({ eventKey }).lean(),
    Delivery.find({ eventKey })
      .sort({ openedAt: -1, updatedAt: -1 })
      .limit(120)
      .select(
        'userId token status attempts ticketId lastErrorCode lastError openedAt createdAt updatedAt title subtitle body imageUrl ctaLabel category channelId categoryId data'
      )
      .lean(),
  ]);

  if (!campaign && deliveries.length === 0) {
    throw httpError(404, 'Campaign not found.');
  }

  const userIds = [...new Set(deliveries.map((d) => String(d.userId || '')).filter(Boolean))];
  const tokens = [...new Set(deliveries.map((d) => d.token).filter(Boolean))];

  const [users, devices, statusAgg] = await Promise.all([
    userIds.length
      ? User.find({ _id: { $in: userIds } })
          .select('username firstName lastName email')
          .lean()
      : [],
    tokens.length
      ? Device.find({ token: { $in: tokens } })
          .select('token platform deviceName appVersion')
          .lean()
      : [],
    Delivery.aggregate([
      { $match: { eventKey } },
      {
        $group: {
          _id: null,
          totalCount: { $sum: 1 },
          queuedCount: { $sum: { $cond: [{ $eq: ['$status', 'queued'] }, 1, 0] } },
          processingCount: { $sum: { $cond: [{ $eq: ['$status', 'processing'] }, 1, 0] } },
          receiptPendingCount: { $sum: { $cond: [{ $eq: ['$status', 'receipt'] }, 1, 0] } },
          confirmedDeliveredCount: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
          deliveredCount: { $sum: { $cond: [{ $in: ['$status', ['delivered', 'receipt']] }, 1, 0] } },
          failedCount: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
          openedDeliveries: { $sum: { $cond: [{ $ifNull: ['$openedAt', false] }, 1, 0] } },
        },
      },
    ]),
  ]);

  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const deviceMap = new Map(devices.map((d) => [d.token, d]));
  const agg = statusAgg[0] || {
    totalCount: 0,
    queuedCount: 0,
    processingCount: 0,
    receiptPendingCount: 0,
    confirmedDeliveredCount: 0,
    deliveredCount: 0,
    failedCount: 0,
    openedDeliveries: 0,
  };

  const allDeliveryTokens =
    deliveries.length === agg.totalCount
      ? deliveries.map((d) => ({ token: d.token, status: d.status, openedAt: d.openedAt }))
      : await Delivery.find({ eventKey }).select('token status openedAt').lean();
  const missingTokens = [
    ...new Set(allDeliveryTokens.map((d) => d.token).filter((t) => t && !deviceMap.has(t))),
  ];
  if (missingTokens.length) {
    const extraDevices = await Device.find({ token: { $in: missingTokens } })
      .select('token platform deviceName appVersion')
      .lean();
    for (const d of extraDevices) deviceMap.set(d.token, d);
  }

  const platformBreakdown = {
    android: { total: 0, delivered: 0, failed: 0, opened: 0 },
    ios: { total: 0, delivered: 0, failed: 0, opened: 0 },
    unknown: { total: 0, delivered: 0, failed: 0, opened: 0 },
  };
  for (const row of allDeliveryTokens) {
    const dev = deviceMap.get(row.token);
    const plat = ['android', 'ios'].includes(dev?.platform) ? dev.platform : 'unknown';
    platformBreakdown[plat].total += 1;
    if (row.status === 'delivered' || row.status === 'receipt') platformBreakdown[plat].delivered += 1;
    if (row.status === 'failed') platformBreakdown[plat].failed += 1;
    if (row.openedAt) platformBreakdown[plat].opened += 1;
  }

  const sentCount = agg.totalCount || campaign?.queuedCount || campaign?.targetedCount || 0;
  const targetedCount = campaign?.targetedCount || sentCount;
  const deliveredCount = agg.deliveredCount || 0;
  const failedCount = agg.failedCount || 0;
  const queuedCount = (agg.queuedCount || 0) + (agg.processingCount || 0);
  const openedCount = Math.max(campaign?.openedCount || 0, agg.openedDeliveries || 0);
  const deliveryRate =
    sentCount > 0 ? Math.min(100, Number(((deliveredCount / sentCount) * 100).toFixed(1))) : 0;
  const openDenominator = deliveredCount || sentCount;
  const openRate =
    openDenominator > 0 ? Math.min(100, Number(((openedCount / openDenominator) * 100).toFixed(1))) : 0;
  const failureRate =
    sentCount > 0 ? Math.min(100, Number(((failedCount / sentCount) * 100).toFixed(1))) : 0;

  let summaryRow = summarizeCampaignRows(
    campaign ? [campaign] : [],
    campaign
      ? [{ _id: eventKey, ...agg }]
      : [
          {
            _id: eventKey,
            ...agg,
            sampleTitle: deliveries[0]?.title || 'Notification Dispatch',
            sampleSubtitle: deliveries[0]?.subtitle || '',
            sampleBody: deliveries[0]?.body || '',
            sampleImageUrl: deliveries[0]?.imageUrl || '',
            sampleCategory: deliveries[0]?.category || 'broadcast',
            latestAt: deliveries[0]?.createdAt || null,
          },
        ]
  )[0];

  if (summaryRow && deliveries[0]) {
    summaryRow = {
      ...summaryRow,
      ctaLabel: summaryRow.ctaLabel || deliveries[0].ctaLabel || '',
      data: Object.keys(summaryRow.data || {}).length ? summaryRow.data : deliveries[0].data || {},
    };
  }
  if (summaryRow?.imageUrl) {
    summaryRow = {
      ...summaryRow,
      imageUrl: await resolveAccessibleImageUrl(summaryRow.imageUrl, s3Client),
    };
  }

  const recipientRows = deliveries.map((d) => {
    const user = userMap.get(String(d.userId || ''));
    const device = deviceMap.get(d.token);
    const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
    return {
      _id: d._id,
      userId: d.userId,
      username: user?.username || '',
      fullName,
      email: user?.email || '',
      platform: device?.platform || 'unknown',
      deviceName: device?.deviceName || 'Device',
      appVersion: device?.appVersion || '',
      tokenPreview: d.token ? `${d.token.slice(0, 22)}...${d.token.slice(-6)}` : '',
      status: d.status,
      attempts: d.attempts || 0,
      lastErrorCode: d.lastErrorCode || '',
      lastError: d.lastError || '',
      openedAt: d.openedAt || null,
      sentAt: d.updatedAt || d.createdAt,
      createdAt: d.createdAt,
    };
  });

  res.json({
    data: {
      campaign: summaryRow,
      metrics: {
        targetedCount,
        sentCount,
        deliveredCount,
        confirmedDeliveredCount: agg.confirmedDeliveredCount || 0,
        receiptPendingCount: agg.receiptPendingCount || 0,
        queuedCount,
        failedCount,
        openedCount,
        deliveryRate,
        openRate,
        failureRate,
      },
      platformBreakdown,
      deliveries: recipientRows,
      truncated: agg.totalCount > recipientRows.length,
    },
  });
}));

router.post('/broadcast', action(async (req, res) => {
  const {
    title,
    subtitle = '',
    body,
    imageUrl = '',
    ctaLabel = '',
    category = 'broadcast',
    segment,
    targetAudience,
    artistId,
    platform = 'all',
    testEmail = '',
    data,
    scheduledAt,
    isTest = false,
  } = req.body;

  if (!title || typeof title !== 'string' || !title.trim()) throw httpError(400, 'Title is required.');
  if (!body || typeof body !== 'string' || !body.trim()) throw httpError(400, 'Body message is required.');

  const pushCategory = VALID_CATEGORIES.includes(category) ? category : 'broadcast';
  const cleanSubtitle = typeof subtitle === 'string' ? subtitle.trim().slice(0, 80) : '';
  const cleanImageUrl = sanitizeHttpUrl(imageUrl || data?.imageUrl || '');
  const cleanCtaLabel = typeof ctaLabel === 'string' ? ctaLabel.trim().slice(0, 40) : '';
  const targetArtistIds = artistId && mongoose.isValidObjectId(artistId) ? [id(artistId)] : undefined;

  let resolvedSegment = VALID_SEGMENTS.includes(segment)
    ? segment
    : targetAudience === 'artist_followers'
    ? 'artist_followers'
    : 'all';
  if (isTest) {
    resolvedSegment = 'test_user';
  }
  const safePlatform = VALID_PLATFORMS.includes(platform) ? platform : 'all';

  if (resolvedSegment === 'artist_followers' && !targetArtistIds) {
    throw httpError(400, 'Select an artist for artist follower broadcasts.');
  }

  const eventKey = `${isTest ? 'test' : 'broadcast'}:${Date.now()}`;
  const payloadData = {
    type: 'broadcast',
    ...(data && typeof data === 'object' ? data : {}),
    eventKey,
    ...(cleanImageUrl ? { imageUrl: cleanImageUrl } : {}),
    ...(cleanCtaLabel ? { ctaLabel: cleanCtaLabel } : {}),
  };

  const { channelId, categoryId } = resolveChannelAndCategory(pushCategory, payloadData);
  const isScheduled =
    !isTest && scheduledAt && !isNaN(Date.parse(scheduledAt)) && new Date(scheduledAt) > new Date();

  const { targetUserIds } = await resolveAudience({
    segment: resolvedSegment,
    artistIds: targetArtistIds,
    platform: safePlatform,
    testEmail,
    fallbackUserId: req.user.userId,
  });

  if (isScheduled) {
    const scheduledDate = new Date(scheduledAt);
    const reach = await estimateReach({
      segment: resolvedSegment,
      artistIds: targetArtistIds,
      platform: safePlatform,
      testEmail,
      fallbackUserId: req.user.userId,
    });
    await ScheduledBroadcast.create({
      eventKey,
      category: pushCategory,
      segment: resolvedSegment,
      platform: safePlatform,
      channelId,
      categoryId,
      title: title.trim(),
      subtitle: cleanSubtitle,
      body: body.trim(),
      imageUrl: cleanImageUrl,
      ctaLabel: cleanCtaLabel,
      data: { ...payloadData, scheduledAt: scheduledDate.toISOString() },
      ...(targetArtistIds ? { artistIds: targetArtistIds } : {}),
      testEmail: typeof testEmail === 'string' ? testEmail.trim() : '',
      isTest: false,
      targetedCount: reach.deviceCount,
      scheduledAt: scheduledDate,
      createdBy: req.user.userId,
    });
    void import('../push/pushScheduler.js')
      .then(({ scheduleNextPushWakeup }) => scheduleNextPushWakeup())
      .catch(() => {});
    await audited(req, 'push.schedule', eventKey, ['title', 'body', 'scheduledAt', 'segment'], async () => {});
    return res.json({
      data: {
        success: true,
        eventKey,
        queued: reach.deviceCount,
        scheduled: true,
        scheduledAt: scheduledDate,
        message: `Broadcast scheduled for ${scheduledDate.toLocaleString()} (est. ${reach.deviceCount} device(s)).`,
      },
    });
  }

  let queued = 0;
  if (process.env.PUSH_ENABLED === 'true') {
    const queueResult = await queuePush({
      eventKey,
      category: pushCategory,
      title: title.trim(),
      subtitle: cleanSubtitle,
      body: body.trim(),
      imageUrl: cleanImageUrl,
      ctaLabel: cleanCtaLabel,
      data: payloadData,
      userIds: targetUserIds || undefined,
      artistIds: targetArtistIds,
      platform: safePlatform,
      channelId,
      categoryId,
    });
    queued = queueResult.queued;
    void deliverPushes().catch(() => {});
  }

  await ScheduledBroadcast.create({
    eventKey,
    category: pushCategory,
    segment: resolvedSegment,
    platform: safePlatform,
    channelId,
    categoryId,
    title: title.trim(),
    subtitle: cleanSubtitle,
    body: body.trim(),
    imageUrl: cleanImageUrl,
    ctaLabel: cleanCtaLabel,
    data: payloadData,
    ...(targetArtistIds ? { artistIds: targetArtistIds } : {}),
    testEmail: typeof testEmail === 'string' ? testEmail.trim() : '',
    isTest: Boolean(isTest),
    status: 'dispatched',
    scheduledAt: new Date(),
    dispatchedAt: new Date(),
    targetedCount: queued,
    queuedCount: queued,
    createdBy: req.user.userId,
  });

  await distributeInAppBroadcast({
    title: title.trim(),
    subtitle: cleanSubtitle,
    body: body.trim(),
    imageUrl: cleanImageUrl,
    ctaLabel: cleanCtaLabel,
    category: pushCategory,
    data: payloadData,
    eventKey,
    targetUserIds,
  });

  await audited(req, 'push.broadcast', eventKey, ['title', 'body', 'category', 'segment'], async () => {});
  res.json({
    data: {
      success: true,
      eventKey,
      queued,
      isTest: Boolean(isTest),
      configured: process.env.PUSH_ENABLED === 'true',
      message: isTest
        ? `Test broadcast queued for ${queued} matching device(s).`
        : process.env.PUSH_ENABLED === 'true'
        ? `Broadcast queued and dispatching to ${queued} registered device(s).`
        : `Broadcast recorded (Push is awaiting developer setup in environment).`,
    },
  });
}));

router.delete('/broadcasts/:id', action(async (req, res) => {
  const rawId = decodeURIComponent(req.params.id || '').trim();
  if (!rawId) throw httpError(400, 'Broadcast ID is required.');

  if (mongoose.isValidObjectId(rawId)) {
    const objId = id(rawId);
    const campaign = await ScheduledBroadcast.findByIdAndDelete(objId);
    if (campaign) {
      const [deliveryRes] = await Promise.all([
        Delivery.deleteMany({ eventKey: campaign.eventKey }),
        Notification.deleteMany({ 'metadata.eventKey': campaign.eventKey }),
      ]);
      void import('../push/pushScheduler.js')
        .then(({ scheduleNextPushWakeup }) => scheduleNextPushWakeup())
        .catch(() => {});
      const wasPending = campaign.status === 'scheduled';
      await audited(
        req,
        wasPending ? 'push.cancel' : 'push.delete',
        objId,
        ['status'],
        async () => campaign
      );
      return res.json({
        data: {
          deleted: true,
          cancelled: wasPending,
          deliveryId: objId,
          eventKey: campaign.eventKey,
          deletedDeliveries: deliveryRes.deletedCount || 0,
        },
      });
    }
    const delivery = await Delivery.findByIdAndDelete(objId);
    if (!delivery) throw httpError(404, 'Broadcast delivery not found.');
    await audited(req, 'push.delete', objId, ['status'], async () => delivery);
    return res.json({ data: { deleted: true, cancelled: false, deliveryId: objId } });
  }

  // Delete legacy delivery-only or eventKey-referenced campaigns completely
  const eventKey = String(rawId);
  const [deletedCampaigns, deletedDeliveries, deletedNotifications] = await Promise.all([
    ScheduledBroadcast.deleteMany({ eventKey }),
    Delivery.deleteMany({ eventKey }),
    Notification.deleteMany({ 'metadata.eventKey': eventKey }),
  ]);
  if (
    deletedCampaigns.deletedCount === 0 &&
    deletedDeliveries.deletedCount === 0 &&
    deletedNotifications.deletedCount === 0
  ) {
    throw httpError(404, 'Broadcast campaign not found.');
  }
  void import('../push/pushScheduler.js')
    .then(({ scheduleNextPushWakeup }) => scheduleNextPushWakeup())
    .catch(() => {});
  await audited(req, 'push.delete', eventKey, ['status'], async () => ({ eventKey }));
  res.json({
    data: {
      deleted: true,
      cancelled: false,
      deliveryId: eventKey,
      eventKey,
      deletedDeliveries: deletedDeliveries.deletedCount || 0,
    },
  });
}));

router.post('/broadcasts/image-presigned', action(async (req, res) => {
  const { filename, contentType } = req.body;
  if (!filename || typeof filename !== 'string') throw httpError(400, 'Filename is required.');
  const data = await createPublicImagePresignedUpload(s3Client, { folder: 'broadcasts', filename, contentType });
  res.json({ data });
}));

router.post('/hero-banners/image-presigned', action(async (req, res) => {
  const { filename, contentType } = req.body;
  if (!filename || typeof filename !== 'string') throw httpError(400, 'Filename is required.');
  const data = await createPublicImagePresignedUpload(s3Client, { folder: 'banners', filename, contentType });
  res.json({ data });
}));

router.get('/hero-banners', action(async (req, res) => {
  const banners = await HeroBanner.find().populate('mediaId', 'title type thumbnailUrl duration isPublished').sort({ order: 1, createdAt: -1 }).lean();
  const resolvedBanners = await Promise.all(
    banners.map(async (b) =>
      b.imageUrl ? { ...b, imageUrl: await resolveAccessibleImageUrl(b.imageUrl, s3Client) } : b
    )
  );
  res.json({ data: resolvedBanners });
}));

router.post('/hero-banners', action(async (req, res) => {
  const patch = pick(req.body, ['title', 'tagline', 'badgeText', 'imageUrl', 'mediaId', 'ctaText', 'customUrl', 'order', 'isActive']);
  if (!patch.title || typeof patch.title !== 'string' || !patch.title.trim()) throw httpError(400, 'Banner title is required.');
  if (!patch.imageUrl || typeof patch.imageUrl !== 'string' || !patch.imageUrl.trim()) throw httpError(400, 'Banner image URL is required.');
  if (patch.mediaId && !mongoose.isValidObjectId(patch.mediaId)) throw httpError(400, 'Invalid linked media ID.');

  const bannerId = new mongoose.Types.ObjectId();
  const banner = await audited(req, 'heroBanner.create', bannerId, Object.keys(patch), async session => {
    return (await HeroBanner.create([{ _id: bannerId, ...patch }], { session }))[0];
  });
  res.status(201).json({ data: banner });
}));

router.patch('/hero-banners/:id', action(async (req, res) => {
  const bannerId = id(req.params.id);
  const patch = pick(req.body, ['title', 'tagline', 'badgeText', 'imageUrl', 'mediaId', 'ctaText', 'customUrl', 'order', 'isActive']);
  if (patch.mediaId && !mongoose.isValidObjectId(patch.mediaId)) throw httpError(400, 'Invalid linked media ID.');

  const banner = await audited(req, 'heroBanner.update', bannerId, Object.keys(patch), async session => {
    const updated = await HeroBanner.findByIdAndUpdate(bannerId, { $set: patch }, { new: true, session });
    if (!updated) throw httpError(404, 'Hero banner not found.');
    return updated;
  });
  res.json({ data: banner });
}));

router.delete('/hero-banners/:id', action(async (req, res) => {
  const bannerId = id(req.params.id);
  await audited(req, 'heroBanner.delete', bannerId, ['deleted'], async session => {
    const deleted = await HeroBanner.findByIdAndDelete(bannerId).session(session);
    if (!deleted) throw httpError(404, 'Hero banner not found.');
    return deleted;
  });
  res.json({ data: { deleted: true, bannerId } });
}));

// Radio Stations Management
router.post('/radio-stations/image-presigned', action(async (req, res) => {
  const { filename, contentType } = req.body;
  if (!filename || typeof filename !== 'string') throw httpError(400, 'Filename is required.');
  const data = await createPublicImagePresignedUpload(s3Client, { folder: 'radio', filename, contentType });
  res.json({ data });
}));

router.get('/radio-stations', action(async (req, res) => {
  const stations = await RadioStation.find()
    .populate('curatedMediaIds', 'title type thumbnailUrl duration genres isPremium')
    .sort({ order: 1, createdAt: 1 })
    .lean();
  res.json({ data: stations });
}));

function sanitizeRadioStationPatch(body = {}) {
  const patch = pick(body, [
    'name',
    'frequency',
    'tagline',
    'genre',
    'color',
    'badge',
    'listeners',
    'streamUrl',
    'playbackMode',
    'isPremium',
    'coverImage',
    'playlistId',
    'curatedMediaIds',
    'isActive',
    'order',
    'autoRotateTracks',
  ]);
  if (patch.autoRotateTracks !== undefined) {
    patch.autoRotateTracks = Boolean(patch.autoRotateTracks);
  }
  if (patch.streamUrl !== undefined) {
    const trimmed = String(patch.streamUrl || '').trim();
    if (trimmed) {
      const clean = sanitizeStreamUrl(trimmed);
      if (!clean) throw httpError(400, 'Stream URL must be a valid http or https audio URL.');
      patch.streamUrl = clean;
    } else {
      patch.streamUrl = '';
    }
  }
  if (Array.isArray(body.schedules)) {
    patch.schedules = body.schedules
      .filter((s) => s && typeof s === 'object')
      .slice(0, 12)
      .map((s) => {
        const start = Math.max(0, Math.min(23, Math.round(Number(s.startHourUtc ?? 0))));
        const end = Math.max(0, Math.min(23, Math.round(Number(s.endHourUtc ?? 0))));
        return {
          name: String(s.name || '').trim().slice(0, 80),
          badge: String(s.badge || '').trim().slice(0, 30),
          genre: String(s.genre || '').trim().slice(0, 40),
          startHourUtc: Number.isFinite(start) ? start : 0,
          endHourUtc: Number.isFinite(end) ? end : 0,
          ...(s.playlistId && mongoose.isValidObjectId(s.playlistId) ? { playlistId: s.playlistId } : {}),
          ...(Array.isArray(s.curatedMediaIds)
            ? {
                curatedMediaIds: s.curatedMediaIds.filter((mid) => mongoose.isValidObjectId(mid)),
              }
            : {}),
        };
      });
  }
  return patch;
}

router.post('/radio-stations', action(async (req, res) => {
  const patch = sanitizeRadioStationPatch(req.body);
  if (!patch.name || typeof patch.name !== 'string' || !patch.name.trim()) {
    throw httpError(400, 'Station name is required.');
  }

  const stationId = new mongoose.Types.ObjectId();
  const station = await audited(req, 'radioStation.create', stationId, Object.keys(patch), async (session) => {
    return (await RadioStation.create([{ _id: stationId, ...patch }], { session }))[0];
  });
  res.status(201).json({ data: station });
}));

router.patch('/radio-stations/:id', action(async (req, res) => {
  const stationId = id(req.params.id);
  const patch = sanitizeRadioStationPatch(req.body);

  const station = await audited(req, 'radioStation.update', stationId, Object.keys(patch), async (session) => {
    const updated = await RadioStation.findByIdAndUpdate(stationId, { $set: patch }, { new: true, session });
    if (!updated) throw httpError(404, 'Radio station not found.');
    return updated;
  });
  res.json({ data: station });
}));

router.delete('/radio-stations/:id', action(async (req, res) => {
  const stationId = id(req.params.id);
  await audited(req, 'radioStation.delete', stationId, ['deleted'], async session => {
    const deleted = await RadioStation.findByIdAndDelete(stationId).session(session);
    if (!deleted) throw httpError(404, 'Radio station not found.');
    return deleted;
  });
  res.json({ data: { deleted: true, stationId } });
}));

// Coupons & Discounts Management
router.get('/coupons', action(async (req, res) => {
  const coupons = await Coupon.find().sort({ createdAt: -1 }).lean();
  res.json({ data: coupons });
}));

router.post('/coupons', action(async (req, res) => {
  const patch = pick(req.body, [
    'code',
    'description',
    'discountType',
    'discountValue',
    'minOrderAmount',
    'maxDiscountAmount',
    'usageLimit',
    'expiresAt',
    'isActive',
    'visibility',
  ]);
  if (patch.visibility !== undefined && !['public', 'private'].includes(patch.visibility)) {
    throw httpError(400, 'VALIDATION_ERROR', 'visibility must be either "public" or "private"');
  }
  if (!patch.code || typeof patch.code !== 'string' || !patch.code.trim()) {
    throw httpError(400, 'Coupon code is required.');
  }
  patch.code = patch.code.toUpperCase().trim();
  if (patch.discountValue === undefined || patch.discountValue < 0) {
    throw httpError(400, 'Valid discount value is required.');
  }

  const existing = await Coupon.findOne({ code: patch.code });
  if (existing) throw httpError(409, 'A coupon with this code already exists.');

  const couponId = new mongoose.Types.ObjectId();
  const coupon = await audited(req, 'coupon.create', couponId, Object.keys(patch), async session => {
    return (await Coupon.create([{ _id: couponId, ...patch }], { session }))[0];
  });
  res.status(201).json({ data: coupon });
}));

router.patch('/coupons/:id', action(async (req, res) => {
  const couponId = id(req.params.id);
  const patch = pick(req.body, [
    'code',
    'description',
    'discountType',
    'discountValue',
    'minOrderAmount',
    'maxDiscountAmount',
    'usageLimit',
    'expiresAt',
    'isActive',
    'visibility',
  ]);
  if (patch.visibility !== undefined && !['public', 'private'].includes(patch.visibility)) {
    throw httpError(400, 'VALIDATION_ERROR', 'visibility must be either "public" or "private"');
  }
  if (patch.code) {
    patch.code = patch.code.toUpperCase().trim();
    const clash = await Coupon.findOne({ code: patch.code, _id: { $ne: couponId } });
    if (clash) throw httpError(409, 'Another coupon with this code already exists.');
  }

  const coupon = await audited(req, 'coupon.update', couponId, Object.keys(patch), async session => {
    const updated = await Coupon.findByIdAndUpdate(couponId, { $set: patch }, { new: true, session });
    if (!updated) throw httpError(404, 'Coupon not found.');
    return updated;
  });
  res.json({ data: coupon });
}));

router.delete('/coupons/:id', action(async (req, res) => {
  const couponId = id(req.params.id);
  await audited(req, 'coupon.delete', couponId, ['deleted'], async session => {
    const deleted = await Coupon.findByIdAndDelete(couponId).session(session);
    if (!deleted) throw httpError(404, 'Coupon not found.');
    return deleted;
  });
  res.json({ data: { deleted: true, couponId } });
}));

// Pluggable Courier & Logistics Integrations
router.get('/couriers', action(async (_req, res) => {
  await ensureDefaultCouriers();
  const list = await CourierIntegration.find().sort({ isDefault: -1, isBuiltIn: -1, displayName: 1 }).lean();
  res.json({ data: list.map(formatCourierForAdmin) });
}));

router.put('/couriers/:providerKey', action(async (req, res) => {
  await ensureDefaultCouriers();
  const providerKey = String(req.params.providerKey || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  if (!providerKey || providerKey.length > 60) {
    throw httpError(400, 'Invalid provider key (letters, numbers, hyphens, underscores only).');
  }

  const existing = await CourierIntegration.findOne({ providerKey });
  const {
    displayName,
    description,
    isEnabled,
    isDefault,
    mode,
    config = {},
    credentials = {},
  } = req.body;

  if (!existing && (!displayName || !String(displayName).trim())) {
    throw httpError(400, 'Display name is required for a new courier integration.');
  }

  const cleanConfig = {
    endpointUrl:
      config.endpointUrl !== undefined
        ? sanitizeCourierEndpointUrl(config.endpointUrl)
        : existing?.config?.endpointUrl || '',
    authHeaderName:
      config.authHeaderName !== undefined
        ? String(config.authHeaderName).trim() || 'Authorization'
        : existing?.config?.authHeaderName || 'Authorization',
    authPrefix:
      config.authPrefix !== undefined
        ? String(config.authPrefix).trim()
        : existing?.config?.authPrefix ?? 'Bearer',
    trackingUrlTemplate:
      config.trackingUrlTemplate !== undefined
        ? String(config.trackingUrlTemplate).trim()
        : existing?.config?.trackingUrlTemplate || '',
    defaultCarrier:
      config.defaultCarrier !== undefined
        ? String(config.defaultCarrier).trim()
        : existing?.config?.defaultCarrier || '',
    accountNumber:
      config.accountNumber !== undefined
        ? String(config.accountNumber).trim()
        : existing?.config?.accountNumber || '',
  };

  const cleanCredentials = {
    apiKey:
      typeof credentials.apiKey === 'string' && credentials.apiKey.trim() && !credentials.apiKey.startsWith('••••')
        ? credentials.apiKey.trim()
        : credentials.clearApiKey
        ? ''
        : existing?.credentials?.apiKey || '',
    apiSecret:
      typeof credentials.apiSecret === 'string' && credentials.apiSecret.trim() && !credentials.apiSecret.startsWith('••••')
        ? credentials.apiSecret.trim()
        : credentials.clearApiSecret
        ? ''
        : existing?.credentials?.apiSecret || '',
    webhookSecret:
      typeof credentials.webhookSecret === 'string' && credentials.webhookSecret.trim() && !credentials.webhookSecret.startsWith('••••')
        ? credentials.webhookSecret.trim()
        : credentials.clearWebhookSecret
        ? ''
        : existing?.credentials?.webhookSecret || '',
  };

  const nextEnabled = isEnabled !== undefined ? Boolean(isEnabled) : existing ? existing.isEnabled : true;
  const nextDefault = isDefault !== undefined ? Boolean(isDefault) && nextEnabled : existing?.isDefault || false;

  if (nextDefault) {
    await CourierIntegration.updateMany({ providerKey: { $ne: providerKey } }, { $set: { isDefault: false } });
  }

  const saved = await CourierIntegration.findOneAndUpdate(
    { providerKey },
    {
      $set: {
        displayName: displayName ? String(displayName).trim() : existing?.displayName || providerKey,
        description: description !== undefined ? String(description).trim() : existing?.description || '',
        isEnabled: nextEnabled,
        isDefault: nextDefault,
        mode: mode === 'live' ? 'live' : 'sandbox',
        config: cleanConfig,
        credentials: cleanCredentials,
      },
      $setOnInsert: { isBuiltIn: false },
    },
    { upsert: true, new: true, runValidators: true }
  );

  res.json({ data: formatCourierForAdmin(saved) });
}));

router.post('/couriers/:providerKey/test', action(async (req, res) => {
  await ensureDefaultCouriers();
  const providerKey = String(req.params.providerKey || '').trim().toLowerCase();
  const integration = await CourierIntegration.findOne({ providerKey });
  if (!integration) throw httpError(404, 'Courier integration not found.');

  const result = await testCourierConnection(integration);
  integration.lastTestedAt = new Date();
  integration.lastTestStatus = result.ok ? 'ok' : 'failed';
  integration.lastTestMessage = result.message;
  await integration.save();

  res.json({ data: { ...result, courier: formatCourierForAdmin(integration) } });
}));

router.delete('/couriers/:providerKey', action(async (req, res) => {
  const providerKey = String(req.params.providerKey || '').trim().toLowerCase();
  const existing = await CourierIntegration.findOne({ providerKey });
  if (!existing) throw httpError(404, 'Courier integration not found.');
  if (existing.isBuiltIn) {
    throw httpError(400, 'Built-in courier templates cannot be deleted; disable them instead.');
  }
  await CourierIntegration.deleteOne({ _id: existing._id });
  res.json({ data: { deleted: true, providerKey } });
}));

// Admin-controlled Store Shipping & Sales Tax Settings
router.get('/store-settings', action(async (_req, res) => {
  const settings = await loadStoreSettings();
  res.json({ data: settings });
}));

router.put('/store-settings', action(async (req, res) => {
  const current = await loadStoreSettings();
  const {
    shippingEnabled,
    shippingLabel,
    shippingFlatRateCents,
    freeShippingThresholdCents,
    taxEnabled,
    taxLabel,
    taxMode,
    taxRatePercent,
    storePaused,
    storePauseMessage,
    orderReservationMinutes,
    lowStockThreshold,
    customerSelfCancelEnabled,
    selfCancelWindowMinutes,
  } = req.body;

  const patch = {};
  if (shippingEnabled !== undefined) patch.shippingEnabled = Boolean(shippingEnabled);
  if (shippingLabel !== undefined) {
    const clean = String(shippingLabel).trim().slice(0, 80);
    if (!clean) throw httpError(400, 'Shipping label cannot be empty.');
    patch.shippingLabel = clean;
  }
  if (shippingFlatRateCents !== undefined) {
    const centsVal = Math.round(Number(shippingFlatRateCents));
    if (!Number.isFinite(centsVal) || centsVal < 0 || centsVal > 1_000_000) {
      throw httpError(400, 'Invalid shipping flat rate.');
    }
    patch.shippingFlatRateCents = centsVal;
  }
  if (freeShippingThresholdCents !== undefined) {
    const thresholdVal = Math.round(Number(freeShippingThresholdCents));
    if (!Number.isFinite(thresholdVal) || thresholdVal < 0 || thresholdVal > 10_000_000) {
      throw httpError(400, 'Invalid free shipping threshold.');
    }
    patch.freeShippingThresholdCents = thresholdVal;
  }
  if (taxEnabled !== undefined) patch.taxEnabled = Boolean(taxEnabled);
  if (taxLabel !== undefined) {
    const cleanTax = String(taxLabel).trim().slice(0, 80);
    if (!cleanTax) throw httpError(400, 'Tax label cannot be empty.');
    patch.taxLabel = cleanTax;
  }
  if (taxMode !== undefined) {
    if (!['stripe_tax', 'flat_rate'].includes(taxMode)) {
      throw httpError(400, 'Tax mode must be stripe_tax or flat_rate.');
    }
    patch.taxMode = taxMode;
  }
  if (taxRatePercent !== undefined) {
    const rateVal = Number(taxRatePercent);
    if (!Number.isFinite(rateVal) || rateVal < 0 || rateVal > 50) {
      throw httpError(400, 'Tax rate must be between 0% and 50%.');
    }
    patch.taxRatePercent = Number(rateVal.toFixed(3));
  }
  if (storePaused !== undefined) patch.storePaused = Boolean(storePaused);
  if (storePauseMessage !== undefined) {
    patch.storePauseMessage = String(storePauseMessage || '').trim().slice(0, 300);
  }
  if (orderReservationMinutes !== undefined) {
    const mins = Math.round(Number(orderReservationMinutes));
    if (!Number.isFinite(mins) || mins < 5 || mins > 180) {
      throw httpError(400, 'Order reservation timeout must be between 5 and 180 minutes.');
    }
    patch.orderReservationMinutes = mins;
  }
  if (lowStockThreshold !== undefined) {
    const low = Math.round(Number(lowStockThreshold));
    if (!Number.isFinite(low) || low < 0 || low > 500) {
      throw httpError(400, 'Low-stock threshold must be between 0 and 500.');
    }
    patch.lowStockThreshold = low;
  }
  if (customerSelfCancelEnabled !== undefined) {
    patch.customerSelfCancelEnabled = Boolean(customerSelfCancelEnabled);
  }
  if (selfCancelWindowMinutes !== undefined) {
    const cancelMins = Math.round(Number(selfCancelWindowMinutes));
    if (!Number.isFinite(cancelMins) || cancelMins < 0 || cancelMins > 10080) {
      throw httpError(400, 'Self-cancel window must be between 0 and 10080 minutes.');
    }
    patch.selfCancelWindowMinutes = cancelMins;
  }

  if (req.body.autoPromoRules && typeof req.body.autoPromoRules === 'object') {
    const cur = current.autoPromoRules || {};
    const rules = req.body.autoPromoRules;
    const clampPct = (v, fallback) => {
      const n = Number(v ?? fallback);
      return Math.max(0, Math.min(50, Number.isFinite(n) ? Number(n.toFixed(2)) : fallback));
    };
    const thresholdVal = Math.round(Number(rules.cartThresholdCents ?? cur.cartThresholdCents ?? 0));
    patch.autoPromoRules = {
      subscriberPerksEnabled:
        rules.subscriberPerksEnabled !== undefined
          ? Boolean(rules.subscriberPerksEnabled)
          : Boolean(cur.subscriberPerksEnabled),
      tierDiscountPercent: {
        gold: clampPct(rules.tierDiscountPercent?.gold, cur.tierDiscountPercent?.gold ?? 5),
        platinum: clampPct(rules.tierDiscountPercent?.platinum, cur.tierDiscountPercent?.platinum ?? 10),
        diamond: clampPct(rules.tierDiscountPercent?.diamond, cur.tierDiscountPercent?.diamond ?? 15),
      },
      subscriberFreeShipping:
        rules.subscriberFreeShipping !== undefined
          ? Boolean(rules.subscriberFreeShipping)
          : Boolean(cur.subscriberFreeShipping),
      cartThresholdCents: Math.max(0, Math.min(10_000_000, Number.isFinite(thresholdVal) ? thresholdVal : 0)),
      cartThresholdDiscountPercent: clampPct(
        rules.cartThresholdDiscountPercent,
        cur.cartThresholdDiscountPercent ?? 0
      ),
    };
  }

  const updated = await audited(
    req,
    'store_settings.update',
    current._id || new mongoose.Types.ObjectId(),
    Object.keys(patch),
    async (session) => {
      return StoreSettings.findOneAndUpdate(
        { key: 'default' },
        { $set: patch },
        { upsert: true, new: true, runValidators: true, session }
      );
    }
  );

  res.json({ data: updated });
}));

// Platform Settings (Maintenance, App Version Gate, Feature Flags, Legal, Content/Radio Policies)
router.get('/platform-settings', action(async (_req, res) => {
  const settings = await loadPlatformSettings();
  res.json({ data: settings });
}));

router.patch('/platform-settings', action(async (req, res) => {
  const current = await loadPlatformSettings();
  const updated = await audited(
    req,
    'platform_settings.update',
    current._id || new mongoose.Types.ObjectId(),
    Object.keys(req.body || {}),
    async () => updatePlatformSettings(req.body)
  );
  res.json({ data: updated });
}));

// Service Diagnostics & Self-Testing
router.get('/diagnostics', action(async (_req, res) => {
  const diagnostics = await getSystemDiagnostics();
  res.json({ data: diagnostics });
}));

router.post('/diagnostics/test-email', action(async (req, res) => {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
    throw httpError(503, 'SMTP credentials (EMAIL_USER / EMAIL_PASS) are not configured.');
  }
  const adminUser = await User.findById(req.user.userId).select('email username').lean();
  const recipient = String(req.body?.email || adminUser?.email || '').trim();
  if (!recipient || !recipient.includes('@')) {
    throw httpError(400, 'Valid recipient email is required.');
  }
  const settings = await loadPlatformSettings().catch(() => ({}));
  const rendered = renderDiagnosticTestEmail({
    recipient,
    adminName: adminUser?.username || 'Admin',
    brandName: settings?.legal?.brandName || 'Music Collision Radio',
  });
  await transporter.sendMail({
    from: getSenderAddress(),
    to: recipient,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
  });
  res.json({ data: { sent: true, recipient } });
}));

router.get('/emails/registry', action(async (_req, res) => {
  const settings = await loadPlatformSettings().catch(() => ({}));
  res.json({ data: buildAdminEmailRegistry({ settings, env: process.env }) });
}));

router.post('/emails/preview-test', action(async (req, res) => {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
    throw httpError(503, 'SMTP credentials (EMAIL_USER / EMAIL_PASS) are not configured.');
  }
  const templateId = String(req.body?.templateId || '').trim();
  if (!templateId) {
    throw httpError(400, 'Select an email template to send.');
  }
  const adminUser = await User.findById(req.user.userId).select('email username').lean();
  const recipient = String(req.body?.email || adminUser?.email || '').trim();
  if (!recipient || !recipient.includes('@')) {
    throw httpError(400, 'Valid recipient email is required.');
  }
  const settings = await loadPlatformSettings().catch(() => ({}));
  const scenario = getEmailScenarioById(templateId, { settings, env: process.env });
  if (!scenario) {
    throw httpError(404, 'Email scenario not found.');
  }
  if (scenario.status !== 'configured' || !scenario.preview?.html) {
    throw httpError(400, 'This scenario does not have a configured email template yet.');
  }
  await transporter.sendMail({
    from: getSenderAddress(),
    to: recipient,
    subject: `[TEST PREVIEW] ${scenario.preview.subject}`,
    text: scenario.preview.text,
    html: scenario.preview.html,
  });
  res.json({ data: { sent: true, recipient, templateId } });
}));

function buildBackendLogFilter(query = {}) {
  const filter = {};
  const level = String(query.level || 'all').trim().toLowerCase();
  if (level && level !== 'all' && ['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'].includes(level)) {
    filter.level = level;
  }

  const method = String(query.method || 'all').trim().toUpperCase();
  if (method && method !== 'ALL' && ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    filter.method = method;
  }

  const statusGroup = String(query.statusGroup || 'all').trim().toLowerCase();
  if (statusGroup === '2xx') filter.status = { $gte: 200, $lt: 300 };
  else if (statusGroup === '4xx') filter.status = { $gte: 400, $lt: 500 };
  else if (statusGroup === '5xx') filter.status = { $gte: 500, $lt: 600 };

  const instanceId = String(query.instanceId || '').trim();
  if (instanceId && instanceId !== 'all') {
    filter.instanceId = instanceId;
  }

  const requestId = String(query.requestId || '').trim();
  if (requestId) {
    filter.requestId = requestId;
  }

  const hours = Number(query.hours);
  if (Number.isFinite(hours) && hours > 0) {
    filter.timestamp = { $gte: new Date(Date.now() - hours * 3600 * 1000) };
  }

  const search = String(query.search || '').trim();
  if (search) {
    const safeRe = new RegExp(escapeRegex(search.slice(0, 120)), 'i');
    filter.$or = [
      { message: safeRe },
      { path: safeRe },
      { requestId: safeRe },
      { stack: safeRe },
      { userId: safeRe },
      { instanceId: safeRe },
    ];
  }

  return filter;
}

router.get('/logs/backend', action(async (req, res) => {
  await mongoLogTransport.flush().catch(() => 0);
  const filter = buildBackendLogFilter(req.query);
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(200, Math.max(10, parseInt(req.query.limit, 10) || 50));
  const now = Date.now();
  const since24h = new Date(now - 24 * 3600 * 1000);
  const since1h = new Date(now - 3600 * 1000);
  const since7d = new Date(now - 7 * 24 * 3600 * 1000);

  const [
    items,
    total,
    last24hTotal,
    last24hErrors,
    last24hWarnings,
    last1hErrors,
    instances,
  ] = await Promise.all([
    ServerLog.find(filter)
      .sort({ timestamp: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ServerLog.countDocuments(filter),
    ServerLog.countDocuments({ timestamp: { $gte: since24h } }),
    ServerLog.countDocuments({ level: 'error', timestamp: { $gte: since24h } }),
    ServerLog.countDocuments({ level: 'warn', timestamp: { $gte: since24h } }),
    ServerLog.countDocuments({ level: 'error', timestamp: { $gte: since1h } }),
    ServerLog.distinct('instanceId', { timestamp: { $gte: since7d }, instanceId: { $ne: '' } }),
  ]);

  res.json({
    data: {
      items,
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
      instances: (instances || []).filter(Boolean).sort(),
      transport: {
        enabled: !mongoLogTransport.silent,
        level: mongoLogTransport.level || 'info',
        bufferedCount: mongoLogTransport.getBufferLength(),
        currentInstance: mongoLogTransport.instanceId,
        retentionDays: 14,
      },
      summary: {
        last24hTotal,
        last24hErrors,
        last24hWarnings,
        last1hErrors,
        activeInstances: (instances || []).filter(Boolean).length,
      },
    },
  });
}));

router.get('/logs/backend/export', action(async (req, res) => {
  await mongoLogTransport.flush().catch(() => 0);
  const filter = buildBackendLogFilter(req.query);
  const format = String(req.query.format || 'txt').toLowerCase() === 'json' ? 'json' : 'txt';
  const rows = await ServerLog.find(filter)
    .sort({ timestamp: -1, _id: -1 })
    .limit(2000)
    .lean();

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="pe_backend-logs-${stamp}.json"`);
    return res.send(JSON.stringify(rows, null, 2));
  }

  const lines = rows.map((row) => {
    const ts = row.timestamp ? new Date(row.timestamp).toISOString() : '';
    const lvl = String(row.level || 'info').toUpperCase();
    const httpPart = row.method ? ` ${row.method} ${row.path || ''} (${row.status ?? '-'}, ${row.durationMs ?? '-'}ms)` : '';
    const reqPart = row.requestId ? ` [req:${row.requestId}]` : '';
    const instPart = row.instanceId ? ` [${row.instanceId}]` : '';
    const stackPart = row.stack ? `\n  ${row.stack}` : '';
    return `${ts} [${lvl}]${instPart}${reqPart}${httpPart} — ${row.message || ''}${stackPart}`;
  });
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="pe_backend-logs-${stamp}.log"`);
  return res.send(lines.join('\n'));
}));

router.delete('/logs/backend', action(async (req, res) => {
  const rawDays = req.body?.olderThanDays ?? req.query?.olderThanDays;
  const olderThanDays = rawDays === undefined ? 7 : Math.max(0, parseInt(rawDays, 10) || 0);
  const deleteFilter =
    olderThanDays > 0
      ? { timestamp: { $lt: new Date(Date.now() - olderThanDays * 24 * 3600 * 1000) } }
      : {};

  const result = await ServerLog.deleteMany(deleteFilter);
  await Audit.create({
    actor: req.user.userId,
    action: 'server_logs.purge',
    target: 'ServerLog',
    targetType: 'system',
    targetTitle: `Purged ${result.deletedCount || 0} backend log(s)`,
    fields: ['olderThanDays'],
    details: { olderThanDays, deletedCount: result.deletedCount || 0 },
  }).catch(() => {});

  res.json({
    data: {
      deletedCount: result.deletedCount || 0,
      olderThanDays,
    },
  });
}));

router.post('/diagnostics/test-push', action(async (req, res) => {
  if (process.env.PUSH_ENABLED !== 'true') {
    throw httpError(503, 'Push notifications are disabled on the backend (PUSH_ENABLED != true).');
  }
  const targetUserId = req.body?.userId && mongoose.isValidObjectId(req.body.userId)
    ? req.body.userId
    : req.user.userId;
  const queued = await queuePush({
    eventKey: `diag:${targetUserId}:${Date.now()}`,
    category: 'system',
    subtitle: 'Diagnostic Test',
    title: 'Admin Push Test',
    body: 'Push delivery from Music Collision Radio Admin Portal succeeded.',
    ctaLabel: 'Open App',
    data: { type: 'home' },
    userId: targetUserId,
  });
  await deliverPushes();
  res.json({ data: { dispatched: true, queuedCount: queued?.queued || 0 } });
}));

// Product Reviews Moderation
router.get('/reviews', action(async (req, res) => {
  const { filter = 'all', search = '', limit = 100 } = req.query;
  const query = {};
  if (filter === 'hidden') query.isHidden = true;
  if (filter === 'visible') query.isHidden = { $ne: true };
  if (search && String(search).trim()) {
    const safeRegex = new RegExp(escapeRegex(String(search).trim()), 'i');
    query.$or = [{ comment: safeRegex }, { userName: safeRegex }, { adminReply: safeRegex }];
  }
  const reviews = await ProductReview.find(query)
    .populate('productId', 'name images category')
    .sort({ createdAt: -1 })
    .limit(Math.min(parseInt(limit, 10) || 100, 200))
    .lean();
  res.json({ data: reviews });
}));

router.patch('/reviews/:id', action(async (req, res) => {
  const reviewId = id(req.params.id);
  const patch = {};
  if (req.body.isHidden !== undefined) patch.isHidden = Boolean(req.body.isHidden);
  if (req.body.moderationNote !== undefined) {
    patch.moderationNote = String(req.body.moderationNote || '').trim().slice(0, 500);
  }
  if (req.body.adminReply !== undefined) {
    const cleanReply = String(req.body.adminReply || '').trim().slice(0, 1000);
    patch.adminReply = cleanReply;
    patch.adminRepliedAt = cleanReply ? new Date() : null;
  }

  const updated = await audited(
    req,
    'review.moderate',
    reviewId,
    Object.keys(patch),
    async (session) => {
      const doc = await ProductReview.findByIdAndUpdate(
        reviewId,
        { $set: patch },
        { new: true, runValidators: true, session }
      ).populate('productId', 'name images category');
      if (!doc) throw httpError(404, 'Review not found.');
      return doc;
    },
    { targetType: 'review' }
  );

  if (updated?.productId?._id || updated?.productId) {
    await recalculateProductRating(updated.productId._id || updated.productId);
  }
  res.json({ data: updated });
}));

router.delete('/reviews/:id', action(async (req, res) => {
  const reviewId = id(req.params.id);
  const removed = await audited(
    req,
    'review.delete',
    reviewId,
    ['deleted'],
    async (session) => {
      const doc = await ProductReview.findByIdAndDelete(reviewId, { session });
      if (!doc) throw httpError(404, 'Review not found.');
      return doc;
    },
    { targetType: 'review' }
  );
  if (removed?.productId) {
    await recalculateProductRating(removed.productId);
  }
  res.json({ data: { deleted: true, _id: reviewId } });
}));

// Admin Team Permissions & Account Security
router.patch('/users/:id/permissions', action(async (req, res) => {
  const targetUserId = id(req.params.id);
  const rawPerms = Array.isArray(req.body?.adminPermissions) ? req.body.adminPermissions : null;
  if (!rawPerms) throw httpError(400, 'adminPermissions array is required.');
  const cleanPerms = [
    ...new Set(rawPerms.filter((p) => ALLOWED_ADMIN_PERMISSIONS.includes(p))),
  ];
  if (cleanPerms.length === 0) {
    throw httpError(400, 'Select at least one valid admin permission.');
  }

  const updated = await audited(
    req,
    'user.permissions.update',
    targetUserId,
    ['adminPermissions'],
    async (session) => {
      const user = await User.findOneAndUpdate(
        { _id: targetUserId, role: 'admin', isDeleted: { $ne: true } },
        { $set: { adminPermissions: cleanPerms } },
        { new: true, session }
      ).select('username email role adminPermissions');
      if (!user) throw httpError(404, 'Admin user not found.');
      return user;
    }
  );
  res.json({ data: updated });
}));

router.post('/account/change-password', action(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || !currentPassword) {
    throw httpError(400, 'Current password is required.');
  }
  if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
    throw httpError(400, 'New password must be between 8 and 128 characters.');
  }
  const user = await User.findById(req.user.userId);
  if (!user) throw httpError(404, 'Admin account not found.');
  const valid = await user.matchPassword(currentPassword);
  if (!valid) throw httpError(401, 'Current password is incorrect.');

  user.password = newPassword;
  await user.save();
  res.json({ data: { changed: true } });
}));

router.get('/account/sessions', action(async (req, res) => {
  const sessions = await Session.find({ userId: req.user.userId, isActive: true })
    .select('deviceInfo ipAddress location createdAt updatedAt')
    .sort({ updatedAt: -1 })
    .limit(20)
    .lean();
  res.json({ data: sessions });
}));

router.delete('/account/sessions/:sessionId', action(async (req, res) => {
  const sessionId = id(req.params.sessionId);
  const removed = await Session.findOneAndUpdate(
    { _id: sessionId, userId: req.user.userId },
    { $set: { isActive: false } },
    { new: true }
  );
  if (!removed) throw httpError(404, 'Session not found.');
  res.json({ data: { revoked: true, _id: sessionId } });
}));

// Content & Review Moderation Reports
router.get('/reports', action(async (req, res) => {
  const { status = 'all', targetType = 'all', reason = 'all', search = '' } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(10, parseInt(req.query.limit, 10) || 25));

  const query = {};
  if (status && status !== 'all' && REPORT_STATUSES.includes(status)) {
    query.status = status;
  }
  if (targetType && targetType !== 'all' && ['media', 'review', 'artist', 'user'].includes(targetType)) {
    query.targetType = targetType;
  }
  if (reason && reason !== 'all') {
    query.reason = String(reason);
  }
  if (search && String(search).trim()) {
    const safeRegex = new RegExp(escapeRegex(String(search).trim().slice(0, 120)), 'i');
    query.$or = [
      { details: safeRegex },
      { 'snapshot.title': safeRegex },
      { 'snapshot.comment': safeRegex },
      { 'snapshot.authorName': safeRegex },
    ];
  }

  const [items, total, openCount, underReviewCount, resolvedCount, dismissedCount] =
    await Promise.all([
      ContentReport.find(query)
        .populate('reporterId', 'username email firstName lastName')
        .populate('reportedUserId', 'username email isBan isDeactivated isDeleted role')
        .populate('reportedArtistId', 'name isActive')
        .populate('reviewedBy', 'username email')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ContentReport.countDocuments(query),
      ContentReport.countDocuments({ status: 'open' }),
      ContentReport.countDocuments({ status: 'under_review' }),
      ContentReport.countDocuments({
        status: { $in: ['resolved_removed', 'resolved_suspended'] },
      }),
      ContentReport.countDocuments({ status: 'dismissed' }),
    ]);

  res.json({
    data: {
      items,
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
      summary: {
        openCount,
        underReviewCount,
        resolvedCount,
        dismissedCount,
      },
    },
  });
}));

router.get('/reports/:id', action(async (req, res) => {
  const reportId = id(req.params.id);
  const report = await ContentReport.findById(reportId)
    .populate('reporterId', 'username email firstName lastName')
    .populate('reportedUserId', 'username email firstName lastName role isBan isDeactivated isDeleted createdAt')
    .populate('reportedArtistId', 'name bio profilePicture isActive')
    .populate('reviewedBy', 'username email')
    .lean();
  if (!report) throw httpError(404, 'Report not found.');

  let liveTarget = null;
  if (report.targetType === 'media') {
    liveTarget = await Media.findById(report.targetId)
      .select('title type description isActive isPublished visibility reviewStatus thumbnailUrl createdAt')
      .lean();
  } else if (report.targetType === 'review') {
    liveTarget = await ProductReview.findById(report.targetId)
      .populate('productId', 'name images category')
      .lean();
  } else if (report.targetType === 'artist') {
    liveTarget = await ReleaseArtist.findById(report.targetId)
      .select('name bio profilePicture isActive ownerId createdAt')
      .lean();
  }

  const [priorReportsOnTarget, priorReportsOnUser] = await Promise.all([
    ContentReport.countDocuments({ targetType: report.targetType, targetId: report.targetId }),
    report.reportedUserId?._id
      ? ContentReport.countDocuments({ reportedUserId: report.reportedUserId._id })
      : Promise.resolve(0),
  ]);

  res.json({
    data: {
      report,
      liveTarget,
      counts: {
        priorReportsOnTarget,
        priorReportsOnUser,
      },
    },
  });
}));

router.patch('/reports/:id', action(async (req, res) => {
  const reportId = id(req.params.id);
  const {
    status,
    removeContent = false,
    suspendUser = false,
    suspendMode = 'ban',
    resolutionNote = '',
  } = req.body || {};

  const cleanNote = String(resolutionNote || '').trim().slice(0, 2000);
  let productToRecalc = null;

  const updated = await audited(
    req,
    'moderation.report.resolve',
    reportId,
    ['status', 'resolutionAction', 'removeContent', 'suspendUser'],
    async (session) => {
      const report = await ContentReport.findById(reportId).session(session);
      if (!report) throw httpError(404, 'Report not found.');

      let actionTaken = 'none';
      const wantRemove = Boolean(removeContent);
      const wantSuspend = Boolean(suspendUser);

      if (wantRemove) {
        if (report.targetType === 'media') {
          await Media.findByIdAndUpdate(
            report.targetId,
            {
              $set: {
                isActive: false,
                isPublished: false,
                visibility: 'private',
                reviewStatus: 'rejected',
                reviewNote: cleanNote || 'Removed following user report investigation',
              },
              $inc: { reviewRevision: 1 },
            },
            { session }
          );
          actionTaken = 'remove_content';
        } else if (report.targetType === 'review') {
          const rev = await ProductReview.findByIdAndUpdate(
            report.targetId,
            {
              $set: {
                isHidden: true,
                moderationNote: cleanNote || 'Hidden following user report investigation',
              },
            },
            { new: true, session }
          );
          if (rev?.productId) productToRecalc = rev.productId;
          actionTaken = 'hide_review';
        } else if (report.targetType === 'artist') {
          await ReleaseArtist.findByIdAndUpdate(
            report.targetId,
            { $set: { isActive: false } },
            { session }
          );
          actionTaken = 'deactivate_artist';
        }
      }

      if (wantSuspend) {
        const offenderId = report.reportedUserId || (report.targetType === 'user' ? report.targetId : null);
        if (!offenderId) {
          throw httpError(400, 'No linked user account found to suspend for this report.');
        }
        if (String(offenderId) === String(req.user.userId)) {
          throw httpError(400, 'You cannot suspend your own admin account.');
        }

        const isBan = suspendMode !== 'deactivate';
        await User.findOneAndUpdate(
          { _id: offenderId, isDeleted: { $ne: true } },
          {
            $set: isBan ? { isBan: true } : { isDeactivated: true },
            $inc: { tokenVersion: 1 },
          },
          { session }
        );
        await UserProfile.findOneAndUpdate(
          { userId: offenderId },
          { $set: { status: isBan ? 'suspended' : 'deactivated' } },
          { session }
        );
        await Session.updateMany(
          { userId: offenderId, isActive: true },
          { $set: { isActive: false } },
          { session }
        );

        if (isBan) {
          await ReleaseArtist.updateMany(
            { ownerId: offenderId },
            { $set: { isActive: false } },
            { session }
          );
        }

        actionTaken = wantRemove ? 'remove_and_suspend' : 'suspend_user';
      }

      const nextStatus =
        status && REPORT_STATUSES.includes(status)
          ? status
          : wantSuspend
            ? 'resolved_suspended'
            : wantRemove
              ? 'resolved_removed'
              : 'under_review';

      report.status = nextStatus;
      report.resolutionAction = actionTaken;
      if (cleanNote) report.resolutionNote = cleanNote;
      report.reviewedBy = req.user.userId;
      report.reviewedAt = new Date();
      await report.save({ session });

      // Close sibling open reports on the same target when enforcement resolves it
      if (['resolved_removed', 'resolved_suspended'].includes(nextStatus)) {
        await ContentReport.updateMany(
          {
            _id: { $ne: report._id },
            targetType: report.targetType,
            targetId: report.targetId,
            status: { $in: ['open', 'under_review'] },
          },
          {
            $set: {
              status: nextStatus,
              resolutionAction: actionTaken,
              resolutionNote: cleanNote || 'Resolved alongside primary moderation report',
              reviewedBy: req.user.userId,
              reviewedAt: new Date(),
            },
          },
          { session }
        );
      }

      return report;
    },
    { targetType: 'report' }
  );

  if (productToRecalc) {
    await recalculateProductRating(productToRecalc);
  }
  if (removeContent) {
    await invalidateCache('media:*', 'store:product*', 'artist:*').catch(() => {});
  }

  res.json({ data: updated });
}));

// In-App Contact Us / Support Messages Inbox
router.get('/support-messages', action(async (req, res) => {
  const { status = 'all', search = '' } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(10, parseInt(req.query.limit, 10) || 25));

  const query = {};
  if (status && status !== 'all' && ['open', 'in_progress', 'resolved'].includes(status)) {
    query.status = status;
  }
  if (search && String(search).trim()) {
    const safeRegex = new RegExp(escapeRegex(String(search).trim().slice(0, 120)), 'i');
    query.$or = [
      { email: safeRegex },
      { name: safeRegex },
      { topic: safeRegex },
      { subject: safeRegex },
      { message: safeRegex },
    ];
  }

  const [items, total, openCount] = await Promise.all([
    SupportMessage.find(query)
      .populate('userId', 'username email role')
      .populate('reviewedBy', 'username email')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    SupportMessage.countDocuments(query),
    SupportMessage.countDocuments({ status: { $in: ['open', 'in_progress'] } }),
  ]);

  res.json({
    data: {
      items,
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
      openCount,
    },
  });
}));

router.patch('/support-messages/:id', action(async (req, res) => {
  const msgId = id(req.params.id);
  const { status, adminNote } = req.body || {};
  const patch = {};
  if (status !== undefined) {
    if (!['open', 'in_progress', 'resolved'].includes(status)) {
      throw httpError(400, 'Invalid support message status.');
    }
    patch.status = status;
    patch.resolvedAt = status === 'resolved' ? new Date() : null;
  }
  if (adminNote !== undefined) {
    patch.adminNote = String(adminNote || '').trim().slice(0, 2000);
  }
  patch.reviewedBy = req.user.userId;

  const doc = await SupportMessage.findByIdAndUpdate(
    msgId,
    { $set: patch },
    { new: true }
  )
    .populate('userId', 'username email role')
    .populate('reviewedBy', 'username email');
  if (!doc) throw httpError(404, 'Support message not found.');

  res.json({ data: doc });
}));

// Bulk Store Fulfillment & Smart Inventory Alert Center
router.get('/store/inventory-alerts', action(async (_req, res) => {
  const data = await getStoreInventoryAlerts();
  res.json({ data });
}));

router.get('/store/abandoned-carts', action(async (req, res) => {
  const data = await getAbandonedCarts({
    minIdleHours: req.query.minIdleHours ?? 2,
    maxAgeDays: req.query.maxAgeDays ?? 14,
  });
  res.json({ data });
}));

router.post('/store/abandoned-carts/:cartId/recover', action(async (req, res) => {
  const data = await sendCartRecovery({
    cartId: req.params.cartId,
    couponCode: req.body?.couponCode || '',
  });
  await Audit.create({
    actor: req.user.userId,
    action: 'store.cart_recovery',
    target: String(req.params.cartId),
    targetType: 'store',
    targetTitle: data.email || String(req.params.cartId),
    after: data,
  }).catch(() => {});
  res.json({ data });
}));

router.post('/store/bulk-stock', action(async (req, res) => {
  const data = await bulkUpdateProductStock({
    rows: req.body?.rows,
    csvText: req.body?.csvText,
  });
  await Audit.create({
    actor: req.user.userId,
    action: 'store.bulk_stock',
    target: 'products',
    targetType: 'store',
    targetTitle: `Bulk stock update (${data.updatedCount} updated)`,
    fields: ['stock', 'variantStock', 'price'],
    after: { updatedCount: data.updatedCount, skippedCount: data.skippedCount },
  }).catch(() => {});
  res.json({ data });
}));

router.post('/orders/bulk-fulfill', action(async (req, res) => {
  const data = await bulkFulfillOrders({
    rows: req.body?.rows,
    csvText: req.body?.csvText,
  });
  await Audit.create({
    actor: req.user.userId,
    action: 'order.bulk_fulfill',
    target: 'orders',
    targetType: 'order',
    targetTitle: `Bulk fulfillment (${data.updatedCount} updated)`,
    fields: ['status', 'carrier', 'trackingNumber', 'trackingUrl'],
    after: { updatedCount: data.updatedCount, skippedCount: data.skippedCount },
  }).catch(() => {});
  res.json({ data });
}));

// Automated Ops Jobs & Queue Control Center
router.get('/ops/overview', action(async (_req, res) => {
  const data = await getOpsOverview();
  res.json({ data });
}));

router.post('/ops/run', action(async (req, res) => {
  const job = String(req.body?.job || '').trim();
  const data = await runOpsJob(job);
  await Audit.create({
    actor: req.user.userId,
    action: `ops.run.${job}`,
    target: job || 'ops',
    targetType: 'system',
    targetTitle: data?.summary || job,
    after: data,
  }).catch(() => {});
  res.json({ data });
}));

router.post('/ops/test-alert', action(async (req, res) => {
  const data = await sendTestOpsAlert(req.user?.email || '');
  res.json({ data });
}));

// Dynamic Merchandising & Editorial Controls
router.get('/merchandising', action(async (req, res) => {
  const data = await getEditorialMerchandisingOverview({
    search: req.query.search || '',
  });
  res.json({ data });
}));

router.patch('/merchandising/:entityType/:id', action(async (req, res) => {
  const { entityType, id: targetId } = req.params;
  const data = await updateEditorialPlacement({
    entityType,
    id: targetId,
    editorialPriority: req.body?.editorialPriority,
    isFeatured: req.body?.isFeatured,
    scheduledPublishAt: req.body?.scheduledPublishAt,
  });
  await Audit.create({
    actor: req.user.userId,
    action: `merchandising.update.${entityType}`,
    target: String(targetId),
    targetType: entityType,
    targetTitle: data?.title || data?.name || entityType,
    fields: Object.keys(req.body || {}),
    after: {
      editorialPriority: data?.editorialPriority,
      isFeatured: data?.isFeatured,
      scheduledPublishAt: data?.scheduledPublishAt,
    },
  }).catch(() => {});
  res.json({ data });
}));

export default router;
