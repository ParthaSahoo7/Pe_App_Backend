import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_HOME_SECTION_ORDER,
  buildDefaultPlatformSettings,
  buildPublicConfig,
  compareSemver,
  formatOrdersCsv,
  sanitizePlatformSettingsPatch,
  stripeKeyAccountPrefix,
} from '../src/modules/admin/platformConfigService.js';

test('compareSemver accurately compares patch, minor, and major mobile app versions', () => {
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('1.0.0', '1.0.1'), -1);
  assert.equal(compareSemver('1.2.0', '1.1.9'), 1);
  assert.equal(compareSemver('2.0.0', '1.99.99'), 1);
  assert.equal(compareSemver('v1.0.5', '1.1.0'), -1);
});

test('stripeKeyAccountPrefix verifies whether Stripe publishable and secret keys belong to the same account', () => {
  const pk = 'pk_test_51UcJyk9zrVZ0LN6dI5EVMkzkXv2q8YxXdv4upMqCJ';
  const skMatch = 'sk_test_51UcJyk9zrVZ0LN6dJ9UL3Krslp4WJJxdxdJmijL7tW';
  const skMismatch = 'sk_test_51RNv8VQMHY98cw5sbaiT9JDPSw1P7WklCS6uFKJjt';

  assert.equal(stripeKeyAccountPrefix(pk), stripeKeyAccountPrefix(skMatch));
  assert.notEqual(stripeKeyAccountPrefix(pk), stripeKeyAccountPrefix(skMismatch));
  assert.equal(stripeKeyAccountPrefix(''), '');
});

test('sanitizePlatformSettingsPatch guards URLs, bounds upload/quiet hours, and preserves valid section order', () => {
  const defaults = buildDefaultPlatformSettings();
  const patch = sanitizePlatformSettingsPatch(
    {
      maintenanceMode: true,
      maintenanceTitle: 'Nightly Upgrade',
      maxUploadSizeMb: 2048,
      androidStoreUrl: 'https://play.google.com/store/apps/details?id=com.example',
      homeSectionOrder: ['radio', 'trending'],
      hiddenHomeSections: ['artists', 'unknown_key'],
      broadcastQuietHours: { enabled: true, startHourUtc: 22, endHourUtc: 6, maxDailyPromos: 5 },
      legal: {
        supportEmail: 'help@musiccollisionradio.com',
        websiteUrl: 'https://musiccollisionradio.com',
      },
    },
    defaults
  );

  assert.equal(patch.maintenanceMode, true);
  assert.equal(patch.maintenanceTitle, 'Nightly Upgrade');
  assert.equal(patch.maxUploadSizeMb, 2048);
  assert.equal(patch.homeSectionOrder[0], 'radio');
  assert.equal(patch.homeSectionOrder.length, DEFAULT_HOME_SECTION_ORDER.length);
  assert.deepEqual(patch.hiddenHomeSections, ['artists']);
  assert.equal(patch.broadcastQuietHours.startHourUtc, 22);
  assert.equal(patch.legal.supportEmail, 'help@musiccollisionradio.com');

  assert.throws(() =>
    sanitizePlatformSettingsPatch({ androidStoreUrl: 'javascript:alert(1)' }, defaults)
  );
});

test('buildPublicConfig exposes safe client fields while omitting private operational secrets', () => {
  const platform = buildDefaultPlatformSettings();
  platform.maintenanceMode = true;
  const pub = buildPublicConfig(
    platform,
    { storePaused: true, storePauseMessage: 'Restocking', lowStockThreshold: 8 },
    'pk_test_51UcJyk9zrVZ0LN6d123'
  );
  assert.equal(pub.maintenance.enabled, true);
  assert.equal(pub.store.storePaused, true);
  assert.equal(pub.stripePublishableKey, 'pk_test_51UcJyk9zrVZ0LN6d123');
  assert.equal('broadcastQuietHours' in pub, false);
});

test('formatOrdersCsv escapes formula injection payloads cleanly', () => {
  const csv = formatOrdersCsv([
    {
      _id: 'ord_1',
      createdAt: '2026-12-03T00:00:00Z',
      status: 'paid',
      addressSnapshot: { name: '=SUM(A1:A2)', city: 'Austin', state: 'TX' },
      user: { email: 'fan@example.com' },
      items: [{ title: 'Hoodie', quantity: 2 }],
      subtotalCents: 6000,
      discountCents: 0,
      shippingCents: 500,
      taxCents: 450,
      totalAmount: 69.5,
      carrier: 'USPS',
      trackingNumber: '94001234',
    },
  ]);
  assert.ok(csv.includes('Order ID'));
  assert.ok(csv.includes('"\'=SUM(A1:A2)"'));
  assert.ok(csv.includes('"Hoodie x2"'));
});
