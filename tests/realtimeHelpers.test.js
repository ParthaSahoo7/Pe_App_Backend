import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_OPS_ROOM,
  userRoom,
  radioRoom,
  verifyWebhookSecret,
  normalizeMediaConvertWebhookPayload,
  computeNextPushDelayMs,
} from '../src/realtime/realtimeHelpers.js';

test('room helpers format user, radio, and admin rooms safely', () => {
  assert.equal(ADMIN_OPS_ROOM, 'admin:ops');
  assert.equal(userRoom('65f0a1b2c3d4e5f6a7b8c9d0'), 'user:65f0a1b2c3d4e5f6a7b8c9d0');
  assert.equal(radioRoom('station-123'), 'radio:station-123');
  assert.equal(userRoom(''), null);
  assert.equal(radioRoom(null), null);
});

test('verifyWebhookSecret accepts matching header or bearer token and fails closed', () => {
  assert.equal(verifyWebhookSecret({ 'x-webhook-secret': 'super-secret-value' }, 'super-secret-value'), true);
  assert.equal(
    verifyWebhookSecret({ authorization: 'Bearer super-secret-value' }, 'super-secret-value'),
    true
  );
  assert.equal(verifyWebhookSecret({ 'x-webhook-secret': 'wrong-secret' }, 'super-secret-value'), false);
  assert.equal(verifyWebhookSecret({ 'x-webhook-secret': 'super-secret-value' }, ''), false);
  assert.equal(verifyWebhookSecret({}, 'super-secret-value'), false);
});

test('normalizeMediaConvertWebhookPayload handles EventBridge and direct formats', () => {
  const complete = normalizeMediaConvertWebhookPayload({
    source: 'aws.mediaconvert',
    detail: {
      jobId: '1700000000-abc123',
      status: 'COMPLETE',
    },
  });
  assert.deepEqual(complete, {
    jobId: '1700000000-abc123',
    status: 'completed',
    rawStatus: 'COMPLETE',
    errorMessage: '',
  });

  const errored = normalizeMediaConvertWebhookPayload({
    jobId: '1700000000-xyz999',
    status: 'ERROR',
    errorMessage: 'Input codec unsupported',
  });
  assert.deepEqual(errored, {
    jobId: '1700000000-xyz999',
    status: 'failed',
    rawStatus: 'ERROR',
    errorMessage: 'Input codec unsupported',
  });

  assert.equal(normalizeMediaConvertWebhookPayload({ detail: { status: 'UNKNOWN', jobId: '123' } }), null);
  assert.equal(normalizeMediaConvertWebhookPayload({ detail: { status: 'COMPLETE' } }), null);
  assert.equal(normalizeMediaConvertWebhookPayload(null), null);
});

test('computeNextPushDelayMs returns null when idle and exact clamped delay when scheduled', () => {
  const now = 1_700_000_000_000;
  assert.equal(computeNextPushDelayMs({ now }), null);

  assert.equal(
    computeNextPushDelayMs({
      now,
      nextDeliveryAt: new Date(now + 4500),
      nextBroadcastAt: new Date(now + 12000),
    }),
    4500
  );

  // Overdue items wake quickly at minDelayMs
  assert.equal(
    computeNextPushDelayMs({
      now,
      nextDeliveryAt: new Date(now - 30000),
      minDelayMs: 500,
    }),
    500
  );

  // Far-future scheduled campaigns cap at maxDelayMs
  assert.equal(
    computeNextPushDelayMs({
      now,
      nextBroadcastAt: new Date(now + 7 * 86400_000),
      maxDelayMs: 900_000,
    }),
    900_000
  );
});
