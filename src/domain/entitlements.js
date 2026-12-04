import { BOOLEAN_CAPABILITY_KEYS } from './membershipCatalog.js';

export const FREE_CAPABILITIES = {
  musicStream: false,
  movieStream: false,
  audioDownload: false,
  videoDownload: false,
  maxVideoHeight: 480,
  adFree: false,
  premiumRadio: false,
  premiumPodcasts: false,
  highQualityAudio: false,
  highestQualityAudio: false,
  earlyAccess: false,
  vipOffers: false,
};

export function entitlementFromSubscriptions(records, now = Date.now()) {
  const valid = records.filter(
    (r) =>
      ['active', 'grace'].includes(r.status) &&
      ['completed', 'none'].includes(r.paymentStatus) &&
      r.subscriptionId?.isActive &&
      (!r.endDate ? r.subscriptionId.price === 0 : new Date(r.endDate).getTime() > now)
  );
  const capabilities = { ...FREE_CAPABILITIES };
  let tierLevel = 0;
  let tierName = 'Free';

  for (const r of valid) {
    const plan = r.subscriptionId;
    const c = plan.capabilities || {};
    for (const key of BOOLEAN_CAPABILITY_KEYS) {
      capabilities[key] ||= c[key] === true;
    }
    if (Number.isFinite(c.maxVideoHeight)) {
      capabilities.maxVideoHeight = Math.max(capabilities.maxVideoHeight, c.maxVideoHeight);
    }
    const level = Number(plan.planLevel ?? 0);
    if (level >= tierLevel) {
      tierLevel = level;
      tierName = plan.name || tierName;
    }
  }
  const dates = valid.map((r) => r.endDate && new Date(r.endDate).getTime()).filter(Boolean);
  return {
    capabilities,
    tierLevel,
    tierName,
    validUntil: dates.length ? new Date(Math.min(...dates)).toISOString() : null,
  };
}

export function mediaAccess(media, entitlement, { download = false, now = Date.now() } = {}) {
  if (
    !media ||
    media.reviewStatus !== 'approved' ||
    !media.isActive ||
    !media.isPublished ||
    media.visibility !== 'public' ||
    media.transcodingStatus !== 'completed'
  ) {
    return 'CONTENT_UNAVAILABLE';
  }
  if (media.availableFrom && new Date(media.availableFrom).getTime() > now) return 'CONTENT_UNAVAILABLE';
  if (media.availableUntil && new Date(media.availableUntil).getTime() <= now) return 'CONTENT_UNAVAILABLE';
  const movie = media.type === 'movie';
  if (media.isPremium && !entitlement.capabilities[movie ? 'movieStream' : 'musicStream']) return 'SUBSCRIPTION_REQUIRED';
  if (download) {
    if (!entitlement.capabilities[movie ? 'videoDownload' : 'audioDownload']) return 'DOWNLOAD_NOT_ALLOWED';
    if (!media.downloadEnabled) return 'DOWNLOAD_DISABLED';
  }
  return null;
}
