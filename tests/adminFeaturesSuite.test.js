import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateFinanceLedger,
  formatFinanceTaxCsv,
} from '../src/modules/admin/financeService.js';
import {
  parseCsvRows,
  scanVariantInventoryAlerts,
  summarizeAbandonedCartRow,
} from '../src/modules/admin/storeOpsService.js';
import { formatRetentionDaysRemaining } from '../src/modules/admin/opsScheduler.js';
import { clampEditorialPriority } from '../src/modules/admin/merchandisingService.js';
import {
  computeShippingFromSettings,
  resolveAutomaticCartPerk,
} from '../src/modules/store/taxService.js';
import {
  buildDailyDigestText,
  buildWebhookBody,
} from '../src/modules/admin/opsAlertService.js';
import {
  enrichStationPayload,
  resolveActiveRadioSchedule,
  rotateTracksByHour,
} from '../src/domain/radioCatalog.js';

test('aggregateFinanceLedger calculates channel net revenue, state sales tax, and coupon ROI', () => {
  const ledger = aggregateFinanceLedger({
    paidOrders: [
      {
        totalAmount: 108.5,
        subtotalCents: 10000,
        shippingCents: 1000,
        taxCents: 850,
        discountCents: 1000,
        couponCode: 'VIP10',
        addressSnapshot: { state: 'tx', country: 'US' },
      },
      {
        totalAmount: 55,
        subtotalCents: 5000,
        shippingCents: 500,
        taxCents: 0,
        discountCents: 0,
        couponCode: '',
        addressSnapshot: { state: 'OR', country: 'US' },
      },
    ],
    refundedOrders: [{ totalAmount: 25 }],
    subscriptionTxRows: [
      { provider: 'apple', amount: 14.99, status: 'completed' },
      { provider: 'google', amount: 9.99, status: 'completed' },
      { provider: 'admin', amount: 0, status: 'completed' },
      { provider: 'apple', amount: 99, status: 'failed' },
    ],
    activeSubscribers: 12,
    couponDocs: [
      { code: 'VIP10', discountType: 'percent', discountValue: 10, isActive: true, usedCount: 1 },
    ],
  });

  assert.equal(ledger.summary.merchGrossDollars, 163.5);
  assert.equal(ledger.summary.merchRefundedDollars, 25);
  assert.equal(ledger.summary.merchNetDollars, 138.5);
  assert.equal(ledger.summary.merchTaxDollars, 8.5);
  assert.equal(ledger.summary.appleRevenueDollars, 14.99);
  assert.equal(ledger.summary.googleRevenueDollars, 9.99);
  assert.equal(ledger.summary.totalNetRevenueDollars, 163.48);
  assert.equal(ledger.summary.taxableStatesCount, 1);

  assert.equal(ledger.taxByState[0].state, 'TX');
  assert.equal(ledger.taxByState[0].taxDollars, 8.5);

  const vipCoupon = ledger.couponRoi.find((c) => c.code === 'VIP10');
  assert.equal(vipCoupon.orderCount, 1);
  assert.equal(vipCoupon.discountCostDollars, 10);
  assert.equal(vipCoupon.netOrderDollars, 108.5);
  assert.equal(vipCoupon.roiMultiple, 10.85);

  const csv = formatFinanceTaxCsv(ledger);
  assert.match(csv, /Stripe Merchandise/);
  assert.match(csv, /US - TX/);
  assert.match(csv, /VIP10/);
});

test('parseCsvRows handles quoted commas and CRLF cleanly', () => {
  const rows = parseCsvRows(
    'orderId,carrier,trackingNumber,statusNote\r\n' +
      '675000000000000000000001,USPS,94001234,"Packed, ready for pickup"\r\n'
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].carrier, 'USPS');
  assert.equal(rows[0].statusNote, 'Packed, ready for pickup');
});

test('scanVariantInventoryAlerts flags variant out-of-stock, low-stock, and skips inactive products', () => {
  const alerts = scanVariantInventoryAlerts(
    [
      {
        _id: 'prod_1',
        name: 'Tour Hoodie',
        category: 'Apparel',
        isActive: true,
        stock: 20,
        price: 49.99,
        variantStock: { 'S|Black': 15, 'M|Black': 3, 'L|Black': 0 },
      },
      {
        _id: 'prod_2',
        name: 'Vinyl Cap',
        category: 'Accessories',
        isActive: true,
        stock: 2,
        price: 25,
        variantStock: {},
      },
      {
        _id: 'prod_3',
        name: 'Archived Tee',
        category: 'Apparel',
        isActive: false,
        stock: 0,
        price: 20,
      },
    ],
    5
  );

  assert.equal(alerts.length, 3);
  assert.equal(alerts[0].variantKey, 'L|Black');
  assert.equal(alerts[0].severity, 'out_of_stock');
  assert.equal(alerts[1].productName, 'Vinyl Cap');
  assert.equal(alerts[1].severity, 'low_stock');
  assert.equal(alerts[2].variantKey, 'M|Black');
  assert.equal(alerts[2].severity, 'low_stock');
});

test('formatRetentionDaysRemaining and clampEditorialPriority enforce bounds safely', () => {
  const now = new Date('2026-12-19T00:00:00.000Z');
  assert.equal(formatRetentionDaysRemaining('2026-12-24T00:00:00.000Z', now), 5);
  assert.equal(formatRetentionDaysRemaining('2026-12-10T00:00:00.000Z', now), 0);

  assert.equal(clampEditorialPriority(2000), 1000);
  assert.equal(clampEditorialPriority(-500), -100);
  assert.equal(clampEditorialPriority('42.6'), 43);
  assert.throws(() => clampEditorialPriority('not-a-number'));
});

test('resolveAutomaticCartPerk applies higher subscriber or threshold perk and subscriber free shipping', () => {
  const settings = {
    shippingEnabled: true,
    shippingLabel: 'US Standard Shipping',
    shippingFlatRateCents: 500,
    freeShippingThresholdCents: 10000,
    autoPromoRules: {
      subscriberPerksEnabled: true,
      tierDiscountPercent: { gold: 5, platinum: 10, diamond: 15 },
      subscriberFreeShipping: true,
      cartThresholdCents: 8000,
      cartThresholdDiscountPercent: 20,
    },
  };

  const platSmall = resolveAutomaticCartPerk({
    subtotalCents: 5000,
    storeSettings: settings,
    activePlanName: 'Platinum',
  });
  assert.equal(platSmall.autoDiscountCents, 500);
  assert.equal(platSmall.autoDiscountPercent, 10);
  assert.equal(platSmall.subscriberFreeShippingApplied, true);

  const shipPerk = computeShippingFromSettings(4500, settings, {
    subscriberFreeShippingApplied: platSmall.subscriberFreeShippingApplied,
  });
  assert.equal(shipPerk.shippingCents, 0);
  assert.equal(shipPerk.freeShippingApplied, true);

  const bigCart = resolveAutomaticCartPerk({
    subtotalCents: 9000,
    storeSettings: settings,
    activePlanName: 'Gold',
  });
  assert.equal(bigCart.autoDiscountPercent, 20);
  assert.equal(bigCart.autoDiscountCents, 1800);
});

test('summarizeAbandonedCartRow skips inactive/out-of-stock items cleanly', () => {
  const now = new Date('2026-12-19T12:00:00.000Z');
  const summary = summarizeAbandonedCartRow(
    {
      _id: 'cart_1',
      updatedAt: new Date('2026-12-19T08:00:00.000Z'),
      user: { _id: 'u_1', username: 'partha', email: 'fan@example.com' },
      items: [
        { quantity: 2, product: { _id: 'p1', name: 'Hoodie', price: 40, stock: 5, isActive: true } },
        { quantity: 1, product: { _id: 'p2', name: 'Sold Out', price: 25, stock: 0, isActive: true } },
      ],
    },
    now
  );
  assert.equal(summary.itemCount, 2);
  assert.equal(summary.subtotalDollars, 80);
  assert.equal(summary.idleHours, 4);
});

test('buildWebhookBody formats Discord vs Slack and buildDailyDigestText summarizes KPIs', () => {
  const discordPayload = buildWebhookBody('https://discord.com/api/webhooks/123/abc', {
    title: 'New Report',
    details: 'Item reported',
    severity: 'critical',
  });
  assert.match(discordPayload.content, /\[ALERT\] New Report/);

  const slackPayload = buildWebhookBody('https://hooks.slack.com/services/T/B/X', {
    title: 'Test',
    details: 'OK',
    severity: 'info',
  });
  assert.match(slackPayload.text, /\[INFO\] Test/);

  const digest = buildDailyDigestText({
    dateLabel: '2026-12-19',
    newUsers24h: 14,
    orders24h: 3,
    merchRevenue24h: 120.5,
  });
  assert.match(digest, /New Users \(24h\): 14/);
  assert.match(digest, /\$120\.50/);
});

test('resolveActiveRadioSchedule supports overnight slots and rotateTracksByHour shifts tracks deterministically', () => {
  const station = {
    name: 'MCR Radio',
    genre: 'pop',
    badge: 'LIVE',
    autoRotateTracks: true,
    curatedMediaIds: [{ _id: 't1', duration: 120 }, { _id: 't2', duration: 120 }, { _id: 't3', duration: 120 }],
    schedules: [
      { name: 'Morning Mix', badge: 'AM', genre: 'lofi', startHourUtc: 6, endHourUtc: 12 },
      { name: 'Late Night', badge: 'NIGHT', genre: 'hip-hop', startHourUtc: 22, endHourUtc: 4 },
    ],
  };

  const morning = resolveActiveRadioSchedule(station, Date.UTC(2026, 11, 19, 8, 30));
  assert.equal(morning.name, 'Morning Mix');

  const overnight = resolveActiveRadioSchedule(station, Date.UTC(2026, 11, 19, 2, 15));
  assert.equal(overnight.name, 'Late Night');

  const rotated = rotateTracksByHour(['a', 'b', 'c'], 3_600_000 * 1);
  assert.deepEqual(rotated, ['b', 'c', 'a']);

  const enriched = enrichStationPayload(station, [], Date.UTC(2026, 11, 19, 8, 30));
  assert.equal(enriched.activeShowName, 'Morning Mix');
  assert.equal(enriched.badge, 'AM');
});
