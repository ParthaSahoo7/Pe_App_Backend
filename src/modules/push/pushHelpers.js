export const VALID_CATEGORIES = ['broadcast', 'releases', 'orders'];
export const VALID_SEGMENTS = [
  'all',
  'artist_followers',
  'subscribers',
  'free_users',
  'recently_active',
  'dormant',
  'test_user',
];
export const VALID_PLATFORMS = ['all', 'android', 'ios'];

/**
 * Validate optional http/https URLs before attaching rich media to push payloads.
 */
export function sanitizeHttpUrl(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * Pick Android notification channel and interactive category identifier for a push job.
 */
export function resolveChannelAndCategory(category, data = {}, customChannelId = '') {
  if (customChannelId && ['broadcasts', 'releases', 'orders', 'radio', 'updates'].includes(customChannelId)) {
    const categoryId =
      customChannelId === 'releases'
        ? 'promo_media'
        : data?.path?.includes('/store')
        ? 'promo_store'
        : 'promo_general';
    return { channelId: customChannelId, categoryId };
  }

  if (category === 'orders' || data?.type === 'orders') {
    return { channelId: 'orders', categoryId: 'promo_general' };
  }
  if (typeof data?.path === 'string' && data.path.includes('/radio')) {
    return { channelId: 'radio', categoryId: 'promo_general' };
  }
  if (typeof data?.path === 'string' && data.path.includes('/store')) {
    return { channelId: 'broadcasts', categoryId: 'promo_store' };
  }
  if (category === 'releases' || data?.type === 'media') {
    return {
      channelId: category === 'releases' ? 'releases' : 'broadcasts',
      categoryId: 'promo_media',
    };
  }
  return { channelId: 'broadcasts', categoryId: 'promo_general' };
}

/**
 * Format an Expo Push API message with optional subtitle, rich image artwork, and interactive category.
 */
export function buildExpoPushMessage(job) {
  const { channelId, categoryId } = resolveChannelAndCategory(
    job.category,
    job.data,
    job.channelId || ''
  );
  const imageUrl = sanitizeHttpUrl(job.imageUrl || job.data?.imageUrl || '');
  const payloadData = {
    ...(job.data && typeof job.data === 'object' ? job.data : {}),
    ...(job.eventKey ? { eventKey: job.eventKey } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(job.ctaLabel ? { ctaLabel: job.ctaLabel } : {}),
  };

  const message = {
    to: job.token,
    title: job.title,
    body: job.body,
    data: payloadData,
    sound: 'default',
    priority: 'high',
    channelId,
    categoryId: job.categoryId || categoryId,
  };

  if (typeof job.subtitle === 'string' && job.subtitle.trim()) {
    message.subtitle = job.subtitle.trim();
  }
  if (imageUrl) {
    message.richContent = { image: imageUrl };
    message.mutableContent = true;
  }

  return message;
}

const PERMANENT_EXPO_ERRORS = new Set([
  'DeviceNotRegistered',
  'InvalidCredentials',
  'MismatchSenderId',
  'MessageTooBig',
]);

/**
 * Extract structured error code and human-readable message from an Expo Push ticket or receipt.
 */
export function extractExpoFailure(receipt) {
  if (!receipt || receipt.status === 'ok') {
    return { code: '', message: '' };
  }
  const code = String(receipt?.details?.error || '').trim();
  const message = String(receipt?.message || code || 'Push delivery rejected').trim().slice(0, 500);
  return { code, message };
}

export function isPermanentPushErrorCode(code = '') {
  return PERMANENT_EXPO_ERRORS.has(String(code || '').trim());
}

/**
 * Merge persisted broadcast campaigns with live delivery telemetry into compact campaign analytics rows.
 */
export function summarizeCampaignRows(campaigns = [], deliveryAggs = []) {
  const statsByKey = new Map();
  for (const row of deliveryAggs) {
    if (!row?._id) continue;
    statsByKey.set(row._id, {
      queuedCount: row.queuedCount || 0,
      processingCount: row.processingCount || 0,
      deliveredCount: row.deliveredCount || 0,
      failedCount: row.failedCount || 0,
      openedDeliveries: row.openedDeliveries || 0,
      totalCount: row.totalCount || 0,
      sampleTitle: row.sampleTitle || '',
      sampleBody: row.sampleBody || '',
      sampleSubtitle: row.sampleSubtitle || '',
      sampleImageUrl: row.sampleImageUrl || '',
      sampleCategory: row.sampleCategory || 'broadcast',
      latestAt: row.latestAt || null,
    });
  }

  const seenKeys = new Set();
  const summarized = [];

  for (const camp of campaigns) {
    seenKeys.add(camp.eventKey);
    const agg = statsByKey.get(camp.eventKey);
    const sentCount = agg ? agg.totalCount : camp.queuedCount || camp.targetedCount || 0;
    const deliveredCount = agg ? agg.deliveredCount : 0;
    const failedCount = agg ? agg.failedCount : 0;
    const queuedCount = agg ? agg.queuedCount + agg.processingCount : 0;
    const openedCount = Math.max(camp.openedCount || 0, agg?.openedDeliveries || 0);
    const denominator = deliveredCount || sentCount;
    const deliveryRate = sentCount > 0 ? Math.min(100, Number(((deliveredCount / sentCount) * 100).toFixed(1))) : 0;
    const openRate = denominator > 0 ? Math.min(100, Number(((openedCount / denominator) * 100).toFixed(1))) : 0;

    let derivedStatus = camp.status || 'dispatched';
    if (derivedStatus === 'dispatched' && agg) {
      if (queuedCount > 0 && deliveredCount === 0) derivedStatus = 'queued';
      else if (deliveredCount > 0) derivedStatus = 'delivered';
      else if (failedCount > 0 && queuedCount === 0) derivedStatus = 'failed';
    }

    summarized.push({
      _id: camp._id,
      eventKey: camp.eventKey,
      title: camp.title,
      subtitle: camp.subtitle || '',
      body: camp.body,
      imageUrl: camp.imageUrl || '',
      ctaLabel: camp.ctaLabel || '',
      category: camp.category || 'broadcast',
      segment: camp.segment || (camp.artistIds?.length ? 'artist_followers' : 'all'),
      platform: camp.platform || 'all',
      isTest: Boolean(camp.isTest),
      testEmail: camp.testEmail || '',
      data: camp.data || {},
      scheduledAt: camp.scheduledAt,
      dispatchedAt: camp.dispatchedAt,
      createdAt: camp.createdAt || camp.scheduledAt,
      status: derivedStatus,
      targetedCount: camp.targetedCount || sentCount,
      sentCount,
      deliveredCount,
      failedCount,
      queuedCount,
      openedCount,
      deliveryRate,
      openRate,
    });
  }

  // Include legacy delivery-only eventKeys (before campaigns tracked immediate sends)
  for (const [eventKey, agg] of statsByKey.entries()) {
    if (seenKeys.has(eventKey)) continue;
    const denominator = agg.deliveredCount || agg.totalCount;
    const deliveryRate =
      agg.totalCount > 0 ? Math.min(100, Number(((agg.deliveredCount / agg.totalCount) * 100).toFixed(1))) : 0;
    const openRate =
      denominator > 0 ? Math.min(100, Number(((agg.openedDeliveries / denominator) * 100).toFixed(1))) : 0;
    let status = 'delivered';
    if (agg.queuedCount + agg.processingCount > 0 && agg.deliveredCount === 0) status = 'queued';
    else if (agg.deliveredCount === 0 && agg.failedCount > 0) status = 'failed';

    summarized.push({
      _id: eventKey,
      eventKey,
      title: agg.sampleTitle || 'Notification Dispatch',
      subtitle: agg.sampleSubtitle || '',
      body: agg.sampleBody || '',
      imageUrl: agg.sampleImageUrl || '',
      ctaLabel: '',
      category: agg.sampleCategory || 'broadcast',
      segment: 'all',
      platform: 'all',
      isTest: false,
      scheduledAt: null,
      createdAt: agg.latestAt,
      status,
      targetedCount: agg.totalCount,
      sentCount: agg.totalCount,
      deliveredCount: agg.deliveredCount,
      failedCount: agg.failedCount,
      queuedCount: agg.queuedCount + agg.processingCount,
      openedCount: agg.openedDeliveries,
      deliveryRate,
      openRate,
    });
  }

  return summarized.sort((a, b) => new Date(b.createdAt || b.scheduledAt) - new Date(a.createdAt || a.scheduledAt));
}
