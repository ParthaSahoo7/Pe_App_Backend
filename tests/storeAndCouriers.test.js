import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCouponDiscountCents,
  isPublicRedeemableCoupon,
  orderLines,
  resolveProductStock,
  resolveVariantKey,
} from '../src/domain/commerce.js';
import {
  BUILT_IN_COURIERS,
  buildCarrierTrackingUrl,
  formatCourierForAdmin,
  normalizeExternalOrderStatus,
  sanitizeCourierEndpointUrl,
} from '../src/modules/store/courierService.js';
import {
  computeFlatTaxCents,
  computeShippingFromSettings,
} from '../src/modules/store/taxService.js';

test('commerce resolves variant-specific stock and keeps default orderLines shape intact', () => {
  const simpleProduct = { _id: 'p1', name: 'Tour Tee', price: 29.99, stock: 5 };
  assert.deepEqual(orderLines([{ product: simpleProduct, quantity: 2 }]), [
    { product: 'p1', title: 'Tour Tee', quantity: 2, unitPriceCents: 2999 },
  ]);

  const variantProduct = {
    _id: 'p2',
    name: 'Hoodie',
    price: 59.99,
    stock: 20,
    variantStock: { Black_M: 1, Black_L: 8 },
  };
  assert.equal(resolveVariantKey('M', 'Black'), 'Black_M');
  assert.equal(resolveProductStock(variantProduct, 'M', 'Black'), 1);
  assert.throws(() => orderLines([{ product: variantProduct, quantity: 2, size: 'M', color: 'Black' }]));
  assert.deepEqual(
    orderLines([{ product: variantProduct, quantity: 2, size: 'L', color: 'Black' }]),
    [
      {
        product: 'p2',
        title: 'Hoodie',
        quantity: 2,
        unitPriceCents: 5999,
        size: 'L',
        color: 'Black',
        variantKey: 'Black_L',
      },
    ]
  );
});

test('calculateCouponDiscountCents respects minOrderAmount, percentage cap, and fixed limits', () => {
  const pct = { discountType: 'percentage', discountValue: 20, minOrderAmount: 40, maxDiscountAmount: 15 };
  assert.equal(calculateCouponDiscountCents(pct, 3000), 0);
  assert.equal(calculateCouponDiscountCents(pct, 10000), 1500);
  const fixed = { discountType: 'fixed', discountValue: 10, minOrderAmount: 0 };
  assert.equal(calculateCouponDiscountCents(fixed, 750), 750);
});

test('courierService includes manual default plus pluggable providers and masks credentials', () => {
  assert.ok(BUILT_IN_COURIERS.some((c) => c.providerKey === 'manual' && c.isDefault));
  assert.ok(BUILT_IN_COURIERS.some((c) => c.providerKey === 'custom_webhook'));
  const formatted = formatCourierForAdmin({
    _id: 'c1',
    providerKey: 'shippo',
    displayName: 'Shippo',
    isBuiltIn: true,
    isEnabled: true,
    isDefault: false,
    mode: 'live',
    config: { endpointUrl: 'https://api.goshippo.com/shipments/', trackingUrlTemplate: 'https://track.test/{trackingNumber}' },
    credentials: { apiKey: 'shippo_live_1234567890', webhookSecret: 'whsec_abcdef' },
  });
  assert.equal(formatted.credentialsMeta.apiKeyMasked, '••••7890');
  assert.equal(formatted.credentialsMeta.webhookSecretMasked, '••••cdef');
  assert.equal('credentials' in formatted, false);
});

test('buildCarrierTrackingUrl, sanitizeCourierEndpointUrl, and normalizeExternalOrderStatus validate cleanly', () => {
  assert.equal(
    buildCarrierTrackingUrl({ carrier: 'FedEx', trackingNumber: '123456' }),
    'https://www.fedex.com/fedextrack/?trknbr=123456'
  );
  assert.equal(
    buildCarrierTrackingUrl({ trackingNumber: 'XYZ', template: 'https://track.example.com/{trackingNumber}' }),
    'https://track.example.com/XYZ'
  );
  assert.throws(() => sanitizeCourierEndpointUrl('http://localhost:3003/hook'));
  assert.throws(() => sanitizeCourierEndpointUrl('https://192.168.1.5/hook'));
  assert.equal(normalizeExternalOrderStatus('Out For Delivery'), 'out_for_delivery');
  assert.equal(normalizeExternalOrderStatus('label_created'), 'processing');
  assert.equal(normalizeExternalOrderStatus('in_transit'), 'shipped');
});

test('computeShippingFromSettings and computeFlatTaxCents obey admin enable toggles, labels, and thresholds', () => {
  assert.deepEqual(
    computeShippingFromSettings(5000, {
      shippingEnabled: false,
      shippingLabel: 'US Standard Shipping',
      shippingFlatRateCents: 750,
    }),
    {
      shippingEnabled: false,
      shippingLabel: 'US Standard Shipping',
      shippingCents: 0,
      freeShippingApplied: false,
      freeShippingThresholdCents: 0,
    }
  );

  assert.equal(
    computeShippingFromSettings(8000, {
      shippingEnabled: true,
      shippingFlatRateCents: 750,
      freeShippingThresholdCents: 7500,
    }).freeShippingApplied,
    true
  );

  assert.equal(computeFlatTaxCents(5000, { taxEnabled: false, taxRatePercent: 8.25 }), 0);
  assert.equal(computeFlatTaxCents(5000, { taxEnabled: true, taxRatePercent: 8.25 }), 413);
});

test('isPublicRedeemableCoupon hides private, expired, disabled, and exhausted coupons while allowing legacy public defaults', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  assert.equal(
    isPublicRedeemableCoupon({ code: 'PUBLIC10', isActive: true, visibility: 'public' }, now),
    true
  );
  assert.equal(
    isPublicRedeemableCoupon({ code: 'LEGACY10', isActive: true }, now),
    true
  );
  assert.equal(
    isPublicRedeemableCoupon({ code: 'SECRET50', isActive: true, visibility: 'private' }, now),
    false
  );
  assert.equal(
    isPublicRedeemableCoupon({ code: 'OFF20', isActive: false, visibility: 'public' }, now),
    false
  );
  assert.equal(
    isPublicRedeemableCoupon(
      { code: 'OLD', isActive: true, visibility: 'public', expiresAt: '2026-12-01T00:00:00Z' },
      now
    ),
    false
  );
  assert.equal(
    isPublicRedeemableCoupon(
      { code: 'MAXED', isActive: true, visibility: 'public', usageLimit: 5, usedCount: 5 },
      now
    ),
    false
  );
});
