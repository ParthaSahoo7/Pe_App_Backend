import Order from '../../models/Order.js';
import SubscriptionTransaction from '../../models/SubscriptionTransaction.js';
import UserSubscription from '../../models/UserSubscription.js';
import Coupon from '../../models/Coupon.js';
import { parseAnalyticsWindow, sanitizeCsvCell } from './analyticsHelpers.js';

const COMPLETED_ORDER_STATUSES = ['paid', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'completed'];

function centsToDollars(cents) {
  return Number((Number(cents || 0) / 100).toFixed(2));
}

function roundDollars(val) {
  return Number(Number(val || 0).toFixed(2));
}

function normalizeStateKey(address = {}) {
  const country = String(address?.country || 'US').trim().toUpperCase() || 'US';
  const rawState = String(address?.state || address?.province || 'Unspecified').trim();
  const state = rawState ? rawState.toUpperCase() : 'UNSPECIFIED';
  return { country, state, key: `${country}:${state}` };
}

/**
 * Pure finance, sales tax, and coupon ROI aggregation over order & subscription ledgers.
 */
export function aggregateFinanceLedger({
  paidOrders = [],
  refundedOrders = [],
  subscriptionTxRows = [],
  activeSubscribers = 0,
  couponDocs = [],
} = {}) {
  let merchSubtotalCents = 0;
  let merchShippingCents = 0;
  let merchTaxCents = 0;
  let merchDiscountCents = 0;
  let merchGrossDollars = 0;

  const stateMap = new Map();
  const couponMap = new Map();

  for (const c of couponDocs) {
    const code = String(c.code || '').trim().toUpperCase();
    if (!code) continue;
    couponMap.set(code, {
      code,
      discountType: c.discountType || 'percent',
      discountValue: Number(c.discountValue || 0),
      isActive: c.isActive !== false,
      usesCount: Number(c.usedCount || 0),
      orderCount: 0,
      grossOrderDollars: 0,
      discountCostCents: 0,
    });
  }

  for (const order of paidOrders) {
    const total = Number(order.totalAmount || 0);
    const subtotalCents =
      Number.isFinite(Number(order.subtotalCents))
        ? Number(order.subtotalCents)
        : Math.round(total * 100);
    const shippingCents = Number(order.shippingCents || 0);
    const taxCents = Number(order.taxCents || 0);
    const discountCents = Number(order.discountCents || 0);

    merchGrossDollars += total;
    merchSubtotalCents += subtotalCents;
    merchShippingCents += shippingCents;
    merchTaxCents += taxCents;
    merchDiscountCents += discountCents;

    const { country, state, key } = normalizeStateKey(order.addressSnapshot);
    const existingState = stateMap.get(key) || {
      country,
      state,
      orderCount: 0,
      subtotalCents: 0,
      shippingCents: 0,
      discountCents: 0,
      taxCents: 0,
      totalDollars: 0,
    };
    existingState.orderCount += 1;
    existingState.subtotalCents += subtotalCents;
    existingState.shippingCents += shippingCents;
    existingState.discountCents += discountCents;
    existingState.taxCents += taxCents;
    existingState.totalDollars += total;
    stateMap.set(key, existingState);

    const code = String(order.couponCode || '').trim().toUpperCase();
    if (code) {
      const couponEntry = couponMap.get(code) || {
        code,
        discountType: 'percent',
        discountValue: 0,
        isActive: true,
        usesCount: 0,
        orderCount: 0,
        grossOrderDollars: 0,
        discountCostCents: 0,
      };
      couponEntry.orderCount += 1;
      couponEntry.grossOrderDollars += total;
      couponEntry.discountCostCents += discountCents;
      couponMap.set(code, couponEntry);
    }
  }

  let merchRefundedDollars = 0;
  for (const r of refundedOrders) {
    merchRefundedDollars += Number(r.totalAmount || 0);
  }

  const channelTotals = {
    apple: { count: 0, amount: 0 },
    google: { count: 0, amount: 0 },
    admin: { count: 0, amount: 0 },
  };

  for (const tx of subscriptionTxRows) {
    if (tx.status !== 'completed') continue;
    const provider = ['apple', 'google', 'admin'].includes(tx.provider) ? tx.provider : 'admin';
    channelTotals[provider].count += 1;
    channelTotals[provider].amount += Number(tx.amount || 0);
  }

  const subscriptionRevenueDollars = roundDollars(
    channelTotals.apple.amount + channelTotals.google.amount + channelTotals.admin.amount
  );
  const merchNetDollars = roundDollars(merchGrossDollars - merchRefundedDollars);
  const totalNetRevenueDollars = roundDollars(merchNetDollars + subscriptionRevenueDollars);

  const taxByState = [...stateMap.values()]
    .map((row) => ({
      country: row.country,
      state: row.state,
      orderCount: row.orderCount,
      subtotalDollars: centsToDollars(row.subtotalCents),
      shippingDollars: centsToDollars(row.shippingCents),
      discountDollars: centsToDollars(row.discountCents),
      taxDollars: centsToDollars(row.taxCents),
      totalDollars: roundDollars(row.totalDollars),
    }))
    .sort((a, b) => b.taxDollars - a.taxDollars || b.totalDollars - a.totalDollars);

  let couponAttributedGrossDollars = 0;
  let couponDiscountCostCents = 0;
  const couponRoi = [...couponMap.values()]
    .map((c) => {
      const discountCostDollars = centsToDollars(c.discountCostCents);
      const netOrderDollars = roundDollars(c.grossOrderDollars);
      couponAttributedGrossDollars += netOrderDollars;
      couponDiscountCostCents += c.discountCostCents;
      return {
        code: c.code,
        discountType: c.discountType,
        discountValue: c.discountValue,
        isActive: c.isActive,
        usesCount: Math.max(c.usesCount, c.orderCount),
        orderCount: c.orderCount,
        grossOrderDollars: roundDollars(c.grossOrderDollars + discountCostDollars),
        discountCostDollars,
        netOrderDollars,
        aovDollars: c.orderCount > 0 ? roundDollars(netOrderDollars / c.orderCount) : 0,
        roiMultiple:
          discountCostDollars > 0
            ? Number((netOrderDollars / discountCostDollars).toFixed(2))
            : netOrderDollars > 0
            ? null
            : 0,
      };
    })
    .sort((a, b) => b.netOrderDollars - a.netOrderDollars || b.orderCount - a.orderCount);

  const channelBreakdown = [
    {
      channel: 'Stripe Merchandise',
      provider: 'stripe',
      transactions: paidOrders.length,
      grossDollars: roundDollars(merchGrossDollars),
      refundsOrDiscountsDollars: roundDollars(merchRefundedDollars + centsToDollars(merchDiscountCents)),
      taxDollars: centsToDollars(merchTaxCents),
      netDollars: merchNetDollars,
    },
    {
      channel: 'Apple App Store',
      provider: 'apple',
      transactions: channelTotals.apple.count,
      grossDollars: roundDollars(channelTotals.apple.amount),
      refundsOrDiscountsDollars: 0,
      taxDollars: 0,
      netDollars: roundDollars(channelTotals.apple.amount),
    },
    {
      channel: 'Google Play',
      provider: 'google',
      transactions: channelTotals.google.count,
      grossDollars: roundDollars(channelTotals.google.amount),
      refundsOrDiscountsDollars: 0,
      taxDollars: 0,
      netDollars: roundDollars(channelTotals.google.amount),
    },
    {
      channel: 'Admin / Promotional Grants',
      provider: 'admin',
      transactions: channelTotals.admin.count,
      grossDollars: roundDollars(channelTotals.admin.amount),
      refundsOrDiscountsDollars: 0,
      taxDollars: 0,
      netDollars: roundDollars(channelTotals.admin.amount),
    },
  ];

  return {
    summary: {
      merchGrossDollars: roundDollars(merchGrossDollars),
      merchSubtotalDollars: centsToDollars(merchSubtotalCents),
      merchShippingDollars: centsToDollars(merchShippingCents),
      merchTaxDollars: centsToDollars(merchTaxCents),
      merchDiscountDollars: centsToDollars(merchDiscountCents),
      merchRefundedDollars: roundDollars(merchRefundedDollars),
      merchNetDollars,
      subscriptionRevenueDollars,
      appleRevenueDollars: roundDollars(channelTotals.apple.amount),
      googleRevenueDollars: roundDollars(channelTotals.google.amount),
      adminRevenueDollars: roundDollars(channelTotals.admin.amount),
      totalNetRevenueDollars,
      paidOrderCount: paidOrders.length,
      refundedOrderCount: refundedOrders.length,
      activeSubscribers,
      taxableStatesCount: taxByState.filter((s) => s.taxDollars > 0).length,
      couponDiscountCostDollars: centsToDollars(couponDiscountCostCents),
      couponAttributedGrossDollars: roundDollars(couponAttributedGrossDollars),
    },
    channelBreakdown,
    taxByState,
    couponRoi,
  };
}

export async function queryFinanceAnalytics({ windowParam = '28d' } = {}) {
  const { windowKey, currentStart } = parseAnalyticsWindow(windowParam);
  const createdMatch = currentStart ? { createdAt: { $gte: currentStart } } : {};

  const [paidOrders, refundedOrders, subscriptionTxRows, activeSubscribers, couponDocs] =
    await Promise.all([
      Order.find({ status: { $in: COMPLETED_ORDER_STATUSES }, ...createdMatch })
        .select('totalAmount subtotalCents shippingCents taxCents discountCents couponCode addressSnapshot createdAt')
        .lean(),
      Order.find({ status: 'refunded', ...createdMatch }).select('totalAmount createdAt').lean(),
      SubscriptionTransaction.find({ status: 'completed', ...createdMatch })
        .select('provider amount status billingCycle eventType createdAt')
        .lean(),
      UserSubscription.countDocuments({ status: { $in: ['active', 'grace'] } }),
      Coupon.find().select('code discountType discountValue isActive usedCount').lean(),
    ]);

  const ledger = aggregateFinanceLedger({
    paidOrders,
    refundedOrders,
    subscriptionTxRows,
    activeSubscribers,
    couponDocs,
  });

  return {
    window: windowKey,
    ...ledger,
  };
}

export function formatFinanceTaxCsv(ledger = {}) {
  const sections = [];

  sections.push(['Section', 'Label / Jurisdiction', 'Count', 'Subtotal ($)', 'Shipping ($)', 'Discounts / Refunds ($)', 'Tax Collected ($)', 'Net Total ($)'].map(sanitizeCsvCell).join(','));

  for (const ch of ledger.channelBreakdown || []) {
    sections.push(
      ['Channel', ch.channel, ch.transactions, ch.grossDollars, 0, ch.refundsOrDiscountsDollars, ch.taxDollars, ch.netDollars]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }

  for (const row of ledger.taxByState || []) {
    sections.push(
      ['Tax Jurisdiction', `${row.country} - ${row.state}`, row.orderCount, row.subtotalDollars, row.shippingDollars, row.discountDollars, row.taxDollars, row.totalDollars]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }

  for (const c of ledger.couponRoi || []) {
    sections.push(
      ['Coupon ROI', c.code, c.orderCount, c.grossOrderDollars, 0, c.discountCostDollars, 0, c.netOrderDollars]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }

  return sections.join('\n');
}
