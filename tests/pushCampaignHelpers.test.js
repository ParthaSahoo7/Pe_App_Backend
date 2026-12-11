import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeHttpUrl,
  resolveChannelAndCategory,
  buildExpoPushMessage,
  summarizeCampaignRows,
  extractExpoFailure,
  isPermanentPushErrorCode,
} from '../src/modules/push/pushHelpers.js';

test('sanitizeHttpUrl accepts http/https and rejects unsafe schemes', () => {
  assert.equal(sanitizeHttpUrl('https://cdn.example.com/cover.jpg'), 'https://cdn.example.com/cover.jpg');
  assert.equal(sanitizeHttpUrl('  http://localhost:3003/a.png  '), 'http://localhost:3003/a.png');
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeHttpUrl('ftp://example.com/x'), '');
  assert.equal(sanitizeHttpUrl(''), '');
});

test('resolveChannelAndCategory routes categories and deep links cleanly', () => {
  assert.deepEqual(resolveChannelAndCategory('releases', { type: 'media', id: '123' }), {
    channelId: 'releases',
    categoryId: 'promo_media',
  });
  assert.deepEqual(resolveChannelAndCategory('orders', { type: 'orders' }), {
    channelId: 'orders',
    categoryId: 'promo_general',
  });
  assert.deepEqual(resolveChannelAndCategory('broadcast', { path: '/(tabs)/store' }), {
    channelId: 'broadcasts',
    categoryId: 'promo_store',
  });
  assert.deepEqual(resolveChannelAndCategory('broadcast', { path: '/(tabs)/radio' }), {
    channelId: 'radio',
    categoryId: 'promo_general',
  });
});

test('buildExpoPushMessage attaches subtitle, rich image, CTA, and eventKey', () => {
  const msg = buildExpoPushMessage({
    token: 'ExponentPushToken[test-token-123456]',
    eventKey: 'broadcast:12345',
    category: 'broadcast',
    title: 'Midnight Vinyl Drop',
    subtitle: 'NEW DROP',
    body: 'Stream the exclusive session now.',
    imageUrl: 'https://cdn.example.com/art.png',
    ctaLabel: 'Listen Now',
    data: { type: 'media', id: 'abcdef0123456789abcdef01' },
  });

  assert.equal(msg.subtitle, 'NEW DROP');
  assert.equal(msg.channelId, 'broadcasts');
  assert.equal(msg.categoryId, 'promo_media');
  assert.equal(msg.mutableContent, true);
  assert.deepEqual(msg.richContent, { image: 'https://cdn.example.com/art.png' });
  assert.equal(msg.data.eventKey, 'broadcast:12345');
  assert.equal(msg.data.ctaLabel, 'Listen Now');
});

test('summarizeCampaignRows aggregates open rate and status accurately', () => {
  const rows = summarizeCampaignRows(
    [
      {
        _id: 'camp1',
        eventKey: 'broadcast:1',
        title: 'Promo',
        body: 'Body',
        category: 'broadcast',
        segment: 'subscribers',
        platform: 'android',
        status: 'dispatched',
        openedCount: 3,
        targetedCount: 4,
        queuedCount: 4,
        createdAt: new Date('2026-11-28T10:00:00Z'),
      },
    ],
    [
      {
        _id: 'broadcast:1',
        totalCount: 4,
        queuedCount: 0,
        processingCount: 0,
        deliveredCount: 4,
        failedCount: 0,
        openedDeliveries: 2,
      },
    ]
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'delivered');
  assert.equal(rows[0].deliveredCount, 4);
  assert.equal(rows[0].deliveryRate, 100);
  assert.equal(rows[0].openedCount, 3);
  assert.equal(rows[0].openRate, 75);
});

test('summarizeCampaignRows computes partial deliveryRate for legacy dispatches', () => {
  const rows = summarizeCampaignRows(
    [],
    [
      {
        _id: 'legacy:drop:1',
        totalCount: 5,
        queuedCount: 0,
        processingCount: 0,
        deliveredCount: 4,
        failedCount: 1,
        openedDeliveries: 2,
        sampleTitle: 'Legacy Drop',
        sampleBody: 'Out now',
        latestAt: new Date('2026-11-29T12:00:00Z'),
      },
    ]
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].deliveryRate, 80);
  assert.equal(rows[0].openRate, 50);
  assert.equal(rows[0].failedCount, 1);
});

test('extractExpoFailure and isPermanentPushErrorCode extract APNs/Expo failure diagnostics cleanly', () => {
  assert.deepEqual(
    extractExpoFailure({
      status: 'error',
      message: 'Your push notification credentials for this project are invalid.',
      details: { error: 'InvalidCredentials' },
    }),
    {
      code: 'InvalidCredentials',
      message: 'Your push notification credentials for this project are invalid.',
    }
  );
  assert.equal(isPermanentPushErrorCode('InvalidCredentials'), true);
  assert.equal(isPermanentPushErrorCode('DeviceNotRegistered'), true);
  assert.equal(isPermanentPushErrorCode('MessageRateExceeded'), false);
  assert.deepEqual(extractExpoFailure({ status: 'ok', id: 'ticket-1' }), { code: '', message: '' });
});
