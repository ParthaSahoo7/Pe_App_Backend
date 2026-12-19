import StoreSettings from '../../models/StoreSettings.js';
import { getStripe } from '../../config/stripe.js';

export function buildDefaultStoreSettings() {
  const envShipping = Number(process.env.US_SHIPPING_CENTS);
  return {
    key: 'default',
    shippingEnabled: true,
    shippingLabel: 'US Standard Shipping',
    shippingFlatRateCents:
      Number.isInteger(envShipping) && envShipping >= 0 ? envShipping : 500,
    freeShippingThresholdCents: 0,
    taxEnabled: true,
    taxLabel: 'Estimated Sales Tax',
    taxMode: 'stripe_tax',
    taxRatePercent: 7.5,
    storePaused: false,
    storePauseMessage: 'Store checkout is temporarily paused for inventory updates.',
    orderReservationMinutes: 30,
    lowStockThreshold: 5,
    customerSelfCancelEnabled: true,
    selfCancelWindowMinutes: 60,
    autoPromoRules: {
      subscriberPerksEnabled: false,
      tierDiscountPercent: { gold: 5, platinum: 10, diamond: 15 },
      subscriberFreeShipping: false,
      cartThresholdCents: 0,
      cartThresholdDiscountPercent: 0,
    },
  };
}

export async function loadStoreSettings() {
  const defaults = buildDefaultStoreSettings();
  const doc = await StoreSettings.findOneAndUpdate(
    { key: 'default' },
    { $setOnInsert: defaults },
    { upsert: true, new: true }
  ).lean();
  return doc || defaults;
}

/**
 * Computes automatic subscriber tier and cart-threshold merch discounts/shipping perks.
 */
export function resolveAutomaticCartPerk({
  subtotalCents = 0,
  storeSettings = {},
  activePlanName = '',
} = {}) {
  const cleanSubtotal = Math.max(0, Number(subtotalCents) || 0);
  const rules = storeSettings?.autoPromoRules || {};

  let tierPercent = 0;
  let tierLabel = '';
  const planKey = String(activePlanName || '').trim().toLowerCase();
  const isPaidSubscriber = Boolean(planKey && planKey !== 'free');

  if (rules.subscriberPerksEnabled && isPaidSubscriber) {
    const tierMap = rules.tierDiscountPercent || {};
    const matched = Math.max(0, Math.min(50, Number(tierMap[planKey] ?? 0)));
    if (matched > 0) {
      tierPercent = matched;
      tierLabel = `${activePlanName} Member Perk (${matched}% off)`;
    }
  }

  let thresholdPercent = 0;
  let thresholdLabel = '';
  const thresholdCents = Math.max(0, Number(rules.cartThresholdCents) || 0);
  const rawThresholdPct = Math.max(0, Math.min(50, Number(rules.cartThresholdDiscountPercent) || 0));
  if (thresholdCents > 0 && rawThresholdPct > 0 && cleanSubtotal >= thresholdCents) {
    thresholdPercent = rawThresholdPct;
    thresholdLabel = `Spend $${(thresholdCents / 100).toFixed(0)}+ Bonus (${rawThresholdPct}% off)`;
  }

  const bestPercent = Math.max(tierPercent, thresholdPercent);
  const autoDiscountLabel =
    bestPercent <= 0 ? '' : tierPercent >= thresholdPercent ? tierLabel : thresholdLabel;
  const autoDiscountCents =
    bestPercent > 0 ? Math.round((cleanSubtotal * bestPercent) / 100) : 0;

  const subscriberFreeShippingApplied = Boolean(
    rules.subscriberPerksEnabled && rules.subscriberFreeShipping && isPaidSubscriber
  );

  return {
    autoDiscountCents,
    autoDiscountPercent: bestPercent,
    autoDiscountLabel,
    subscriberFreeShippingApplied,
  };
}

export function computeShippingFromSettings(
  taxableSubtotalCents,
  settings,
  { subscriberFreeShippingApplied = false } = {}
) {
  const shippingLabel = (settings?.shippingLabel || 'US Standard Shipping').trim();
  if (!settings?.shippingEnabled) {
    return {
      shippingEnabled: false,
      shippingLabel,
      shippingCents: 0,
      freeShippingApplied: false,
      freeShippingThresholdCents: 0,
    };
  }

  const threshold = Math.max(0, Number(settings.freeShippingThresholdCents) || 0);
  const flatRate = Math.max(0, Number(settings.shippingFlatRateCents) || 0);
  const freeShippingApplied =
    Boolean(subscriberFreeShippingApplied) || (threshold > 0 && taxableSubtotalCents >= threshold);

  return {
    shippingEnabled: true,
    shippingLabel: subscriberFreeShippingApplied
      ? `${shippingLabel} (Member Free)`
      : shippingLabel,
    shippingCents: freeShippingApplied ? 0 : flatRate,
    freeShippingApplied,
    freeShippingThresholdCents: threshold,
  };
}

export function computeFlatTaxCents(taxableSubtotalCents, settings) {
  if (!settings?.taxEnabled) return 0;
  const rate = Math.max(0, Math.min(50, Number(settings.taxRatePercent) || 0));
  return Math.round((Math.max(0, taxableSubtotalCents) * rate) / 100);
}

export async function quoteOrder(
  items,
  address,
  { discountCents = 0, subscriberFreeShippingApplied = false } = {}
) {
  const settings = await loadStoreSettings();
  const subtotalCents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
  const taxableSubtotalCents = Math.max(0, subtotalCents - Math.max(0, Number(discountCents) || 0));

  const shippingQuote = computeShippingFromSettings(taxableSubtotalCents, settings, {
    subscriberFreeShippingApplied,
  });
  const taxLabel = (settings.taxLabel || 'Estimated Sales Tax').trim();
  const taxRatePercent = Math.max(0, Math.min(50, Number(settings.taxRatePercent) || 0));

  if (!settings.taxEnabled) {
    return {
      ...shippingQuote,
      taxEnabled: false,
      taxLabel,
      taxRatePercent: 0,
      taxCents: 0,
      calculationId: null,
    };
  }

  if (settings.taxMode === 'flat_rate' || !address?.postalCode || !process.env.STRIPE_SECRET_KEY) {
    return {
      ...shippingQuote,
      taxEnabled: true,
      taxLabel,
      taxRatePercent,
      taxCents: computeFlatTaxCents(taxableSubtotalCents, settings),
      calculationId: null,
    };
  }

  let taxCents = 0;
  let calculationId = null;
  try {
    const discountedRatio = subtotalCents > 0 ? taxableSubtotalCents / subtotalCents : 1;
    const calculation = await getStripe().tax.calculations.create({
      currency: 'usd',
      line_items: items.map((item, i) => ({
        amount: Math.max(0, Math.round(item.unitPriceCents * item.quantity * discountedRatio)),
        reference: String(i),
        tax_behavior: 'exclusive',
        tax_code: process.env.STRIPE_MERCHANDISE_TAX_CODE || 'txcd_99999999',
      })),
      ...(shippingQuote.shippingCents > 0
        ? { shipping_cost: { amount: shippingQuote.shippingCents, tax_behavior: 'exclusive' } }
        : {}),
      customer_details: {
        address: {
          line1: address.street || '',
          line2: address.street2 || '',
          city: address.city || '',
          state: address.state || '',
          postal_code: address.postalCode,
          country: 'US',
        },
        address_source: 'shipping',
      },
    });
    taxCents = calculation.tax_amount_exclusive || 0;
    calculationId = calculation.id;
  } catch (taxErr) {
    console.warn('Stripe Tax calculation notice (using Admin taxRatePercent):', taxErr.message);
    taxCents = computeFlatTaxCents(taxableSubtotalCents, settings);
  }

  return {
    ...shippingQuote,
    taxEnabled: true,
    taxLabel,
    taxRatePercent,
    taxCents,
    calculationId,
  };
}
