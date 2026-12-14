import crypto from 'crypto';

export const ADMIN_OPS_ROOM = 'admin:ops';

export function userRoom(userId) {
  if (!userId) return null;
  return `user:${String(userId)}`;
}

export function radioRoom(stationId) {
  if (!stationId) return null;
  return `radio:${String(stationId)}`;
}

export function verifyWebhookSecret(headers = {}, expectedSecret = '') {
  const expected = typeof expectedSecret === 'string' ? expectedSecret.trim() : '';
  if (!expected) return false;

  const rawHeader =
    (typeof headers['x-webhook-secret'] === 'string' && headers['x-webhook-secret'].trim()) ||
    (typeof headers.authorization === 'string' && headers.authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()) ||
    '';

  if (!rawHeader) return false;

  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  const actualDigest = crypto.createHash('sha256').update(rawHeader).digest();
  return crypto.timingSafeEqual(expectedDigest, actualDigest);
}

const MEDIACONVERT_STATUS_MAP = {
  COMPLETE: 'completed',
  COMPLETED: 'completed',
  ERROR: 'failed',
  FAILED: 'failed',
  CANCELED: 'failed',
  CANCELLED: 'failed',
  SUBMITTED: 'processing',
  PROGRESSING: 'processing',
  PROCESSING: 'processing',
};

export function normalizeMediaConvertWebhookPayload(body) {
  if (!body || typeof body !== 'object') return null;
  const detail = body.detail && typeof body.detail === 'object' ? body.detail : body;
  const jobId =
    typeof detail.jobId === 'string'
      ? detail.jobId.trim()
      : typeof detail.Id === 'string'
      ? detail.Id.trim()
      : '';
  const rawStatus = typeof detail.status === 'string' ? detail.status.trim().toUpperCase() : '';
  const status = MEDIACONVERT_STATUS_MAP[rawStatus] || null;
  if (!jobId || !status) return null;

  return {
    jobId,
    status,
    rawStatus,
    errorMessage: typeof detail.errorMessage === 'string' ? detail.errorMessage.trim() : '',
  };
}

function toTimestampMs(value) {
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function computeNextPushDelayMs({
  nextDeliveryAt = null,
  nextBroadcastAt = null,
  expiredLeaseAt = null,
  now = Date.now(),
  minDelayMs = 500,
  maxDelayMs = 15 * 60 * 1000,
} = {}) {
  const candidates = [nextDeliveryAt, nextBroadcastAt, expiredLeaseAt]
    .map(toTimestampMs)
    .filter((ms) => ms !== null);

  if (candidates.length === 0) return null;
  const earliest = Math.min(...candidates);
  return Math.max(minDelayMs, Math.min(maxDelayMs, earliest - now));
}
