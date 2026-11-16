export const FREE_CAPABILITIES = { musicStream: false, movieStream: false, audioDownload: false, videoDownload: false, maxVideoHeight: 480 };
export function entitlementFromSubscriptions(records, now = Date.now()) {
  const valid = records.filter(r => ['active', 'grace'].includes(r.status) &&
    ['completed', 'none'].includes(r.paymentStatus) && r.subscriptionId?.isActive &&
    (!r.endDate ? r.subscriptionId.price === 0 : new Date(r.endDate).getTime() > now));
  const capabilities = { ...FREE_CAPABILITIES };
  for (const r of valid) {
    const c = r.subscriptionId.capabilities || {};
    for (const key of ['musicStream', 'movieStream', 'audioDownload', 'videoDownload']) capabilities[key] ||= c[key] === true;
    if (Number.isFinite(c.maxVideoHeight)) capabilities.maxVideoHeight = Math.max(capabilities.maxVideoHeight, c.maxVideoHeight);
  }
  const dates = valid.map(r => r.endDate && new Date(r.endDate).getTime()).filter(Boolean);
  return { capabilities, validUntil: dates.length ? new Date(Math.min(...dates)).toISOString() : null };
}
export function mediaAccess(media, entitlement, { download = false, now = Date.now() } = {}) {
  if (!media || media.reviewStatus!=='approved' || !media.isActive || !media.isPublished || media.visibility !== 'public' || media.transcodingStatus !== 'completed') return 'CONTENT_UNAVAILABLE';
  if (media.availableFrom && new Date(media.availableFrom).getTime() > now) return 'CONTENT_UNAVAILABLE';
  if (media.availableUntil && new Date(media.availableUntil).getTime() <= now) return 'CONTENT_UNAVAILABLE';
  const movie = media.type === 'movie';
  if (media.isPremium && !entitlement.capabilities[movie ? 'movieStream' : 'musicStream']) return 'SUBSCRIPTION_REQUIRED';
  if (download && (!media.downloadEnabled || !entitlement.capabilities[movie ? 'videoDownload' : 'audioDownload'])) return 'DOWNLOAD_NOT_ALLOWED';
  return null;
}
