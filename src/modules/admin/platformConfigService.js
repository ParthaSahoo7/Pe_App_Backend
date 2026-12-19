import mongoose from 'mongoose';
import PlatformSettings from '../../models/PlatformSettings.js';
import WebhookEvent from '../../models/WebhookEvent.js';
import Media from '../../models/Media.js';
import PushDelivery from '../../models/PushDelivery.js';
import AuditEvent from '../../models/AuditEvent.js';
import { sanitizeCsvCell } from './analyticsHelpers.js';
import { sanitizeHttpUrl } from '../push/pushHelpers.js';

export const DEFAULT_HOME_SECTION_ORDER = [
  'continueWatching',
  'radio',
  'trending',
  'newlyAdded',
  'music',
  'albums',
  'movies',
  'podcasts',
  'playlists',
  'artists',
];

export const ALLOWED_ADMIN_PERMISSIONS = [
  'super_admin',
  'orders',
  'store',
  'media',
  'users',
  'analytics',
  'broadcast',
  'settings',
];

export function compareSemver(current = '1.0.0', target = '1.0.0') {
  const parse = (v) =>
    String(v || '0.0.0')
      .replace(/[^0-9.]/g, '')
      .split('.')
      .slice(0, 3)
      .map((n) => parseInt(n, 10) || 0);
  const a = parse(current);
  const b = parse(target);
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] || 0) < (b[i] || 0)) return -1;
    if ((a[i] || 0) > (b[i] || 0)) return 1;
  }
  return 0;
}

/**
 * Extracts the Stripe account segment (first 16 chars after pk_test_/sk_test_ or pk_live_/sk_live_)
 * so Admin diagnostics can verify whether the publishable & secret keys match without exposing secrets.
 */
export function stripeKeyAccountPrefix(key = '') {
  const match = String(key || '')
    .trim()
    .match(/^(?:pk|sk)_(?:test|live)_([A-Za-z0-9]{12,})/);
  return match ? match[1].slice(0, 16) : '';
}

export function buildDefaultPlatformSettings() {
  return {
    key: 'default',
    maintenanceMode: false,
    maintenanceTitle: 'Scheduled Maintenance',
    maintenanceMessage:
      'Music Collision Radio is performing scheduled upgrades. We will be right back shortly.',
    maintenanceEta: '',
    minAndroidVersion: '1.0.0',
    latestAndroidVersion: '1.0.0',
    androidStoreUrl: '',
    minIosVersion: '1.0.0',
    latestIosVersion: '1.0.0',
    iosStoreUrl: '',
    forceUpdate: false,
    features: {
      merchStore: true,
      liveRadio: true,
      creatorStudio: true,
      subscriptions: true,
      shareLinks: true,
    },
    legal: {
      brandName: 'Music Collision Radio',
      operatorName: 'Music Collision Entertainment LLC',
      supportEmail: 'jamezbrooks@gmail.com',
      legalEmail: 'legal@musiccollisionradio.com',
      privacyEmail: 'privacy@musiccollisionradio.com',
      businessAddress: 'Washington, DC, USA',
      copyrightAgent: 'DMCA Copyright Agent — Music Collision Radio',
      websiteUrl: 'https://www.musiccollisionradio.com',
      termsUrl: '',
      privacyUrl: '',
      refundPolicySummary:
        'Unshipped merchandise orders can be cancelled according to checkout policy; defective or damaged items qualify for replacement or refund within 14 days of delivery.',
      instagramUrl: '',
      youtubeUrl: '',
      tiktokUrl: '',
    },
    mediaAutoApprove: false,
    maxUploadSizeMb: 500,
    allowedGenres: ['Go-Go', 'Hip-Hop', 'R&B', 'Pop', 'Soul', 'Podcast', 'Instrumental', 'Afrobeats'],
    homeSectionOrder: [...DEFAULT_HOME_SECTION_ORDER],
    hiddenHomeSections: [],
    radioFallbackStreamUrl: '',
    broadcastQuietHours: {
      enabled: false,
      startHourUtc: 23,
      endHourUtc: 7,
      maxDailyPromos: 3,
    },
    creatorRevenueSplit: {
      enabled: false,
      streamArtistSharePercent: 70,
      merchArtistSharePercent: 80,
      minimumPayoutUsd: 50,
    },
    opsAlerts: {
      enabled: false,
      webhookUrl: '',
      alertEmail: '',
      notifyOnReport: true,
      notifyOnTranscodeFail: true,
      notifyOnOutOfStock: true,
      dailyDigestEnabled: false,
      dailyDigestHourUtc: 14,
      lastDigestDate: '',
    },
  };
}

function cleanStr(val, max = 300) {
  return String(val ?? '').trim().slice(0, max);
}

function cleanUrl(val) {
  const raw = String(val ?? '').trim();
  if (!raw) return '';
  const sanitized = sanitizeHttpUrl(raw);
  if (!sanitized) {
    throw Object.assign(new Error('Invalid URL. Use http:// or https://.'), { status: 400 });
  }
  return sanitized;
}

export function sanitizePlatformSettingsPatch(body = {}, current = buildDefaultPlatformSettings()) {
  const patch = {};

  if (body.maintenanceMode !== undefined) patch.maintenanceMode = Boolean(body.maintenanceMode);
  if (body.maintenanceTitle !== undefined) {
    patch.maintenanceTitle = cleanStr(body.maintenanceTitle, 120) || 'Scheduled Maintenance';
  }
  if (body.maintenanceMessage !== undefined) {
    patch.maintenanceMessage = cleanStr(body.maintenanceMessage, 500);
  }
  if (body.maintenanceEta !== undefined) {
    patch.maintenanceEta = cleanStr(body.maintenanceEta, 120);
  }

  for (const field of ['minAndroidVersion', 'latestAndroidVersion', 'minIosVersion', 'latestIosVersion']) {
    if (body[field] !== undefined) {
      patch[field] = cleanStr(body[field], 32) || '1.0.0';
    }
  }
  if (body.androidStoreUrl !== undefined) patch.androidStoreUrl = cleanUrl(body.androidStoreUrl);
  if (body.iosStoreUrl !== undefined) patch.iosStoreUrl = cleanUrl(body.iosStoreUrl);
  if (body.forceUpdate !== undefined) patch.forceUpdate = Boolean(body.forceUpdate);

  if (body.features && typeof body.features === 'object') {
    const nextFeatures = { ...(current.features || {}) };
    for (const k of ['merchStore', 'liveRadio', 'creatorStudio', 'subscriptions', 'shareLinks']) {
      if (body.features[k] !== undefined) nextFeatures[k] = Boolean(body.features[k]);
    }
    patch.features = nextFeatures;
  }

  if (body.legal && typeof body.legal === 'object') {
    const nextLegal = { ...(current.legal || {}) };
    for (const k of [
      'brandName',
      'operatorName',
      'supportEmail',
      'legalEmail',
      'privacyEmail',
      'businessAddress',
      'copyrightAgent',
    ]) {
      if (body.legal[k] !== undefined) nextLegal[k] = cleanStr(body.legal[k], 200);
    }
    if (body.legal.refundPolicySummary !== undefined) {
      nextLegal.refundPolicySummary = cleanStr(body.legal.refundPolicySummary, 1000);
    }
    for (const urlKey of ['websiteUrl', 'termsUrl', 'privacyUrl', 'instagramUrl', 'youtubeUrl', 'tiktokUrl']) {
      if (body.legal[urlKey] !== undefined) {
        nextLegal[urlKey] = cleanUrl(body.legal[urlKey]);
      }
    }
    patch.legal = nextLegal;
  }

  if (body.mediaAutoApprove !== undefined) patch.mediaAutoApprove = Boolean(body.mediaAutoApprove);
  if (body.maxUploadSizeMb !== undefined) {
    const mb = Number(body.maxUploadSizeMb);
    if (Number.isFinite(mb) && mb >= 10 && mb <= 5120) patch.maxUploadSizeMb = Math.round(mb);
  }
  if (Array.isArray(body.allowedGenres)) {
    const genres = [
      ...new Set(
        body.allowedGenres
          .map((g) => cleanStr(g, 40))
          .filter(Boolean)
      ),
    ];
    if (genres.length > 0) patch.allowedGenres = genres;
  }

  if (Array.isArray(body.homeSectionOrder)) {
    const valid = body.homeSectionOrder.filter((k) => DEFAULT_HOME_SECTION_ORDER.includes(k));
    const missing = DEFAULT_HOME_SECTION_ORDER.filter((k) => !valid.includes(k));
    patch.homeSectionOrder = [...new Set([...valid, ...missing])];
  }
  if (Array.isArray(body.hiddenHomeSections)) {
    patch.hiddenHomeSections = [
      ...new Set(body.hiddenHomeSections.filter((k) => DEFAULT_HOME_SECTION_ORDER.includes(k))),
    ];
  }
  if (body.radioFallbackStreamUrl !== undefined) {
    patch.radioFallbackStreamUrl = cleanUrl(body.radioFallbackStreamUrl);
  }

  if (body.broadcastQuietHours && typeof body.broadcastQuietHours === 'object') {
    const cur = current.broadcastQuietHours || {};
    const startH = Number(body.broadcastQuietHours.startHourUtc ?? cur.startHourUtc ?? 23);
    const endH = Number(body.broadcastQuietHours.endHourUtc ?? cur.endHourUtc ?? 7);
    const maxPromos = Number(body.broadcastQuietHours.maxDailyPromos ?? cur.maxDailyPromos ?? 3);
    patch.broadcastQuietHours = {
      enabled:
        body.broadcastQuietHours.enabled !== undefined
          ? Boolean(body.broadcastQuietHours.enabled)
          : Boolean(cur.enabled),
      startHourUtc: Math.max(0, Math.min(23, Math.round(Number.isFinite(startH) ? startH : 23))),
      endHourUtc: Math.max(0, Math.min(23, Math.round(Number.isFinite(endH) ? endH : 7))),
      maxDailyPromos: Math.max(1, Math.min(25, Math.round(Number.isFinite(maxPromos) ? maxPromos : 3))),
    };
  }

  if (body.creatorRevenueSplit && typeof body.creatorRevenueSplit === 'object') {
    const cur = current.creatorRevenueSplit || {};
    const streamPct = Number(
      body.creatorRevenueSplit.streamArtistSharePercent ?? cur.streamArtistSharePercent ?? 70
    );
    const merchPct = Number(
      body.creatorRevenueSplit.merchArtistSharePercent ?? cur.merchArtistSharePercent ?? 80
    );
    const minPay = Number(body.creatorRevenueSplit.minimumPayoutUsd ?? cur.minimumPayoutUsd ?? 50);
    patch.creatorRevenueSplit = {
      enabled:
        body.creatorRevenueSplit.enabled !== undefined
          ? Boolean(body.creatorRevenueSplit.enabled)
          : Boolean(cur.enabled),
      streamArtistSharePercent: Math.max(0, Math.min(100, Number.isFinite(streamPct) ? streamPct : 70)),
      merchArtistSharePercent: Math.max(0, Math.min(100, Number.isFinite(merchPct) ? merchPct : 80)),
      minimumPayoutUsd: Math.max(0, Math.min(10000, Number.isFinite(minPay) ? minPay : 50)),
    };
  }

  if (body.opsAlerts && typeof body.opsAlerts === 'object') {
    const cur = current.opsAlerts || {};
    const digestHour = Number(body.opsAlerts.dailyDigestHourUtc ?? cur.dailyDigestHourUtc ?? 14);
    patch.opsAlerts = {
      enabled:
        body.opsAlerts.enabled !== undefined
          ? Boolean(body.opsAlerts.enabled)
          : Boolean(cur.enabled),
      webhookUrl:
        body.opsAlerts.webhookUrl !== undefined
          ? cleanUrl(body.opsAlerts.webhookUrl)
          : cur.webhookUrl || '',
      alertEmail:
        body.opsAlerts.alertEmail !== undefined
          ? cleanStr(body.opsAlerts.alertEmail, 180)
          : cur.alertEmail || '',
      notifyOnReport:
        body.opsAlerts.notifyOnReport !== undefined
          ? Boolean(body.opsAlerts.notifyOnReport)
          : cur.notifyOnReport !== false,
      notifyOnTranscodeFail:
        body.opsAlerts.notifyOnTranscodeFail !== undefined
          ? Boolean(body.opsAlerts.notifyOnTranscodeFail)
          : cur.notifyOnTranscodeFail !== false,
      notifyOnOutOfStock:
        body.opsAlerts.notifyOnOutOfStock !== undefined
          ? Boolean(body.opsAlerts.notifyOnOutOfStock)
          : cur.notifyOnOutOfStock !== false,
      dailyDigestEnabled:
        body.opsAlerts.dailyDigestEnabled !== undefined
          ? Boolean(body.opsAlerts.dailyDigestEnabled)
          : Boolean(cur.dailyDigestEnabled),
      dailyDigestHourUtc: Math.max(
        0,
        Math.min(23, Math.round(Number.isFinite(digestHour) ? digestHour : 14))
      ),
      lastDigestDate: cur.lastDigestDate || '',
    };
  }

  return patch;
}

export async function loadPlatformSettings() {
  const defaults = buildDefaultPlatformSettings();
  const doc = await PlatformSettings.findOneAndUpdate(
    { key: 'default' },
    { $setOnInsert: defaults },
    { upsert: true, new: true }
  ).lean();
  return doc || defaults;
}

export async function updatePlatformSettings(body = {}) {
  const current = await loadPlatformSettings();
  const patch = sanitizePlatformSettingsPatch(body, current);
  const updated = await PlatformSettings.findOneAndUpdate(
    { key: 'default' },
    { $set: patch },
    { upsert: true, new: true, runValidators: true }
  ).lean();
  return updated;
}

export function buildPublicConfig(platform, store, stripePublishableKey = '') {
  const p = platform || buildDefaultPlatformSettings();
  const s = store || {};
  const pk = String(stripePublishableKey || '').trim();
  return {
    maintenance: {
      enabled: Boolean(p.maintenanceMode),
      title: p.maintenanceTitle || 'Scheduled Maintenance',
      message: p.maintenanceMessage || '',
      eta: p.maintenanceEta || '',
    },
    versionGate: {
      minAndroidVersion: p.minAndroidVersion || '1.0.0',
      latestAndroidVersion: p.latestAndroidVersion || '1.0.0',
      androidStoreUrl: p.androidStoreUrl || '',
      minIosVersion: p.minIosVersion || '1.0.0',
      latestIosVersion: p.latestIosVersion || '1.0.0',
      iosStoreUrl: p.iosStoreUrl || '',
      forceUpdate: Boolean(p.forceUpdate),
    },
    features: {
      merchStore: p.features?.merchStore !== false,
      liveRadio: p.features?.liveRadio !== false,
      creatorStudio: p.features?.creatorStudio !== false,
      subscriptions: p.features?.subscriptions !== false,
      shareLinks: p.features?.shareLinks !== false,
    },
    legal: { ...(p.legal || buildDefaultPlatformSettings().legal) },
    home: {
      sectionOrder:
        Array.isArray(p.homeSectionOrder) && p.homeSectionOrder.length
          ? p.homeSectionOrder
          : [...DEFAULT_HOME_SECTION_ORDER],
      hiddenSections: Array.isArray(p.hiddenHomeSections) ? p.hiddenHomeSections : [],
    },
    media: {
      allowedGenres: Array.isArray(p.allowedGenres) ? p.allowedGenres : [],
      maxUploadSizeMb: Number(p.maxUploadSizeMb) || 500,
    },
    store: {
      storePaused: Boolean(s.storePaused),
      storePauseMessage: s.storePauseMessage || '',
      shippingEnabled: s.shippingEnabled !== false,
      shippingLabel: s.shippingLabel || 'US Standard Shipping',
      taxEnabled: s.taxEnabled !== false,
      taxLabel: s.taxLabel || 'Estimated Sales Tax',
      customerSelfCancelEnabled: s.customerSelfCancelEnabled !== false,
      selfCancelWindowMinutes: Number(s.selfCancelWindowMinutes ?? 60),
      orderReservationMinutes: Number(s.orderReservationMinutes ?? 30),
    },
    ...(pk.startsWith('pk_') ? { stripePublishableKey: pk } : {}),
  };
}

export async function getSystemDiagnostics() {
  const sk = String(process.env.STRIPE_SECRET_KEY || '').trim();
  const pk = String(process.env.STRIPE_PUBLISHABLE_KEY || '').trim();
  const wh = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  const skPrefix = stripeKeyAccountPrefix(sk);
  const pkPrefix = stripeKeyAccountPrefix(pk);
  const stripeMode = sk.startsWith('sk_live_')
    ? 'live'
    : sk.startsWith('sk_test_')
    ? 'test'
    : 'unconfigured';

  const dbStates = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  const dbState = dbStates[mongoose.connection.readyState] || 'unknown';

  const [failedMediaCount, processingMediaCount, recentWebhooks, recentPushErrors, recentAuditCount] =
    await Promise.all([
      Media.countDocuments({ transcodingStatus: 'failed', isDeleted: { $ne: true } }),
      Media.countDocuments({ transcodingStatus: 'processing', isDeleted: { $ne: true } }),
      WebhookEvent.find().sort({ processedAt: -1 }).limit(15).lean(),
      PushDelivery.countDocuments({ status: 'failed' }),
      AuditEvent.countDocuments(),
    ]);

  return {
    database: {
      status: dbState,
      healthy: mongoose.connection.readyState === 1,
    },
    stripe: {
      configured: Boolean(sk),
      mode: stripeMode,
      publishableKeySet: pk.startsWith('pk_'),
      webhookSecretSet: Boolean(wh),
      keysMatch: Boolean(skPrefix && pkPrefix && skPrefix === pkPrefix),
    },
    aws: {
      region: process.env.AWS_REGION || 'us-east-2',
      bucketConfigured: Boolean(process.env.AWS_S3_BUCKET && process.env.AWS_ACCESS_KEY_ID),
      bucketName: process.env.AWS_S3_BUCKET || '',
      mediaConvertConfigured: Boolean(process.env.AWS_MEDIACONVERT_ENDPOINT),
      failedTranscodes: failedMediaCount,
      processingTranscodes: processingMediaCount,
    },
    notifications: {
      pushEnabled: process.env.PUSH_ENABLED === 'true',
      emailConfigured: Boolean(process.env.EMAIL_USER && process.env.EMAIL_PASS),
      emailSender: process.env.EMAIL_USER || '',
      failedPushDeliveries: recentPushErrors,
    },
    audit: {
      totalEvents: recentAuditCount,
    },
    recentWebhooks,
  };
}

export function formatOrdersCsv(orders = []) {
  const headers = [
    'Order ID',
    'Created At',
    'Status',
    'Customer Name',
    'Customer Email',
    'Shipping City',
    'Shipping State',
    'Items Summary',
    'Subtotal USD',
    'Discount USD',
    'Coupon Code',
    'Shipping USD',
    'Tax USD',
    'Total USD',
    'Carrier',
    'Tracking Number',
  ];

  const rows = orders.map((ord) => {
    const itemsSummary = (ord.items || [])
      .map((it) => `${it.title || it.product?.name || 'Item'} x${it.quantity || 1}`)
      .join(' | ');
    return [
      ord._id,
      ord.createdAt ? new Date(ord.createdAt).toISOString() : '',
      ord.status || '',
      ord.addressSnapshot?.name || ord.user?.username || '',
      ord.user?.email || '',
      ord.addressSnapshot?.city || '',
      ord.addressSnapshot?.state || '',
      itemsSummary,
      ((ord.subtotalCents || 0) / 100).toFixed(2),
      ((ord.discountCents || 0) / 100).toFixed(2),
      ord.couponCode || '',
      ((ord.shippingCents || 0) / 100).toFixed(2),
      ((ord.taxCents || 0) / 100).toFixed(2),
      Number(ord.totalAmount || 0).toFixed(2),
      ord.carrier || '',
      ord.trackingNumber || '',
    ]
      .map(sanitizeCsvCell)
      .join(',');
  });

  return [headers.map(sanitizeCsvCell).join(','), ...rows].join('\n');
}
