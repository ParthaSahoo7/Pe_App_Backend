import mongoose from 'mongoose';
import Product from '../../models/Products.js';
import Cart from '../../models/Cart.js';
import Order from '../../models/Order.js';
import Notification from '../../models/Notification.js';
import CourierIntegration from '../../models/CourierIntegration.js';
import transporter from '../../utils/emailTransporter.js';
import { getSenderAddress } from '../../utils/emailServices.js';
import { queuePush } from '../push/pushService.js';
import { loadStoreSettings } from '../store/taxService.js';
import { buildCarrierTrackingUrl } from '../store/courierService.js';
import { sendOrderFulfillmentEmail } from '../../utils/emailServices.js';
import { httpError } from '../../utils/security.js';

/**
 * Parses CSV text with quoted-field support into normalized lowercase-keyed row objects.
 */
export function parseCsvRows(csvText = '') {
  const clean = String(csvText || '').replace(/^\uFEFF/, '').trim();
  if (!clean) return [];

  const matrix = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (ch === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (ch === ',' && !inQuotes) {
      row.push(cell.trim());
      cell = '';
      continue;
    }

    if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((v) => v !== '')) matrix.push(row);
      row = [];
      cell = '';
      continue;
    }

    cell += ch;
  }

  row.push(cell.trim());
  if (row.some((v) => v !== '')) matrix.push(row);

  if (matrix.length < 2) return [];

  const headers = matrix[0].map((h) => h.replace(/[^a-zA-Z0-9_]/g, '').trim());
  const rows = [];

  for (let idx = 1; idx < matrix.length; idx += 1) {
    const values = matrix[idx];
    const obj = {};
    headers.forEach((header, colIdx) => {
      if (header) {
        obj[header] = values[colIdx] ?? '';
      }
    });
    rows.push(obj);
  }

  return rows;
}

function getRowField(row = {}, candidates = []) {
  const entries = Object.entries(row);
  for (const key of candidates) {
    const lower = key.toLowerCase();
    const match = entries.find(([k]) => k.toLowerCase() === lower);
    if (match && match[1] !== undefined && String(match[1]).trim() !== '') {
      return String(match[1]).trim();
    }
  }
  return '';
}

/**
 * Scans products and individual size/color variants for out-of-stock or low-stock alerts.
 */
export function scanVariantInventoryAlerts(products = [], threshold = 5) {
  const maxLow = Math.max(0, Number(threshold ?? 5));
  const alerts = [];

  for (const prod of products) {
    if (!prod || prod.isActive === false) continue;
    const productId = String(prod._id);
    const variantStock =
      prod.variantStock && typeof prod.variantStock === 'object' ? prod.variantStock : {};
    const variantEntries = Object.entries(variantStock).filter(
      ([key, qty]) => String(key).trim() !== '' && qty !== null && qty !== undefined && Number.isFinite(Number(qty))
    );

    if (variantEntries.length > 0) {
      for (const [variantKey, rawQty] of variantEntries) {
        const qty = Math.max(0, Number(rawQty));
        if (qty <= maxLow) {
          alerts.push({
            productId,
            productName: prod.name || 'Product',
            category: prod.category || '',
            imageUrl: Array.isArray(prod.images) ? prod.images[0] || '' : '',
            variantKey,
            stock: qty,
            productTotalStock: Number(prod.stock || 0),
            price: Number(prod.price || 0),
            severity: qty <= 0 ? 'out_of_stock' : 'low_stock',
          });
        }
      }
    } else {
      const qty = Math.max(0, Number(prod.stock || 0));
      if (qty <= maxLow) {
        alerts.push({
          productId,
          productName: prod.name || 'Product',
          category: prod.category || '',
          imageUrl: Array.isArray(prod.images) ? prod.images[0] || '' : '',
          variantKey: '',
          stock: qty,
          productTotalStock: qty,
          price: Number(prod.price || 0),
          severity: qty <= 0 ? 'out_of_stock' : 'low_stock',
        });
      }
    }
  }

  return alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'out_of_stock' ? -1 : 1;
    return a.stock - b.stock || a.productName.localeCompare(b.productName);
  });
}

export async function getStoreInventoryAlerts() {
  const [storeSettings, products] = await Promise.all([
    loadStoreSettings(),
    Product.find({ isActive: { $ne: false } })
      .select('name category stock price images variantStock isActive')
      .lean(),
  ]);
  const threshold = Math.max(0, Number(storeSettings?.lowStockThreshold ?? 5));
  const alerts = scanVariantInventoryAlerts(products, threshold);
  return {
    threshold,
    totalAlerts: alerts.length,
    outOfStockCount: alerts.filter((a) => a.severity === 'out_of_stock').length,
    lowStockCount: alerts.filter((a) => a.severity === 'low_stock').length,
    alerts,
  };
}

export async function bulkUpdateProductStock({ rows = [], csvText = '' } = {}) {
  const inputRows = Array.isArray(rows) && rows.length > 0 ? rows : parseCsvRows(csvText);
  if (!inputRows.length) {
    throw httpError(400, 'Provide at least one stock update row.');
  }
  if (inputRows.length > 500) {
    throw httpError(400, 'Bulk stock updates are limited to 500 rows per batch.');
  }

  let updatedCount = 0;
  let skippedCount = 0;
  const results = [];

  for (let i = 0; i < inputRows.length; i += 1) {
    const row = inputRows[i];
    const productId = getRowField(row, ['productId', 'id', '_id']);
    const productName = getRowField(row, ['productName', 'name']);
    const variantKey = getRowField(row, ['variantKey', 'variant']);
    const rawStock = getRowField(row, ['stock', 'quantity', 'qty']);
    const rawPrice = getRowField(row, ['price']);

    if (!rawStock && !rawPrice) {
      skippedCount += 1;
      results.push({ row: i + 1, status: 'skipped', reason: 'Missing stock or price value.' });
      continue;
    }

    let product = null;
    if (productId && mongoose.isValidObjectId(productId)) {
      product = await Product.findById(productId);
    } else if (productName) {
      product = await Product.findOne({ name: new RegExp(`^${productName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
    }

    if (!product) {
      skippedCount += 1;
      results.push({ row: i + 1, status: 'skipped', reason: `Product not found (${productId || productName || 'empty'}).` });
      continue;
    }

    if (rawStock !== '') {
      const parsedStock = Math.round(Number(rawStock));
      if (!Number.isFinite(parsedStock) || parsedStock < 0) {
        skippedCount += 1;
        results.push({ row: i + 1, productId: String(product._id), status: 'skipped', reason: 'Invalid non-negative stock value.' });
        continue;
      }

      if (variantKey) {
        const nextVariants = { ...(product.variantStock || {}), [variantKey]: parsedStock };
        product.variantStock = nextVariants;
        product.markModified('variantStock');
        const total = Object.values(nextVariants).reduce((sum, v) => sum + Math.max(0, Number(v || 0)), 0);
        product.stock = total;
      } else {
        product.stock = parsedStock;
      }
    }

    if (rawPrice !== '') {
      const parsedPrice = Number(rawPrice);
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
        skippedCount += 1;
        results.push({ row: i + 1, productId: String(product._id), status: 'skipped', reason: 'Invalid price value.' });
        continue;
      }
      product.price = Number(parsedPrice.toFixed(2));
    }

    await product.save();
    updatedCount += 1;
    results.push({
      row: i + 1,
      productId: String(product._id),
      productName: product.name,
      variantKey: variantKey || '',
      stock: product.stock,
      status: 'updated',
    });
  }

  return { updatedCount, skippedCount, results };
}

const BULK_ALLOWED_STATUSES = ['paid', 'processing', 'shipped', 'out_for_delivery', 'delivered'];

export async function bulkFulfillOrders({ rows = [], csvText = '' } = {}) {
  const inputRows = Array.isArray(rows) && rows.length > 0 ? rows : parseCsvRows(csvText);
  if (!inputRows.length) {
    throw httpError(400, 'Provide at least one order tracking row.');
  }
  if (inputRows.length > 300) {
    throw httpError(400, 'Bulk order updates are limited to 300 rows per batch.');
  }

  const couriers = await CourierIntegration.find().lean();
  const templateByCarrier = new Map();
  for (const c of couriers) {
    if (c.config?.trackingUrlTemplate) {
      templateByCarrier.set(String(c.providerKey || '').toLowerCase(), c.config.trackingUrlTemplate);
      templateByCarrier.set(String(c.displayName || '').toLowerCase(), c.config.trackingUrlTemplate);
    }
  }

  let updatedCount = 0;
  let skippedCount = 0;
  const results = [];

  for (let i = 0; i < inputRows.length; i += 1) {
    const row = inputRows[i];
    const orderId = getRowField(row, ['orderId', 'id', '_id']);
    const carrier = getRowField(row, ['carrier', 'courier']) || 'USPS';
    const trackingNumber = getRowField(row, ['trackingNumber', 'tracking', 'trackingNo']);
    const trackingUrlInput = getRowField(row, ['trackingUrl', 'url']);
    const rawStatus = (getRowField(row, ['status']) || 'shipped').toLowerCase();
    const statusNote = getRowField(row, ['statusNote', 'note']);

    if (!orderId || !mongoose.isValidObjectId(orderId)) {
      skippedCount += 1;
      results.push({ row: i + 1, orderId, status: 'skipped', reason: 'Invalid order ID.' });
      continue;
    }

    if (!BULK_ALLOWED_STATUSES.includes(rawStatus)) {
      skippedCount += 1;
      results.push({ row: i + 1, orderId, status: 'skipped', reason: `Unsupported status "${rawStatus}".` });
      continue;
    }

    const order = await Order.findById(orderId).populate('user', 'username firstName email');
    if (!order) {
      skippedCount += 1;
      results.push({ row: i + 1, orderId, status: 'skipped', reason: 'Order not found.' });
      continue;
    }

    if (['cancelled', 'refunded'].includes(order.status)) {
      skippedCount += 1;
      results.push({ row: i + 1, orderId, status: 'skipped', reason: `Order is already ${order.status}.` });
      continue;
    }

    const resolvedTracking = trackingNumber || order.trackingNumber || '';
    if (rawStatus === 'shipped' && !resolvedTracking) {
      skippedCount += 1;
      results.push({ row: i + 1, orderId, status: 'skipped', reason: 'Tracking number required for shipped orders.' });
      continue;
    }

    const now = new Date();
    const template = templateByCarrier.get(carrier.toLowerCase());
    const resolvedUrl = buildCarrierTrackingUrl({
      carrier,
      trackingNumber: resolvedTracking,
      explicitUrl: trackingUrlInput || order.trackingUrl,
      template,
    });

    const updateSet = {
      status: rawStatus,
      carrier,
      ...(resolvedTracking ? { trackingNumber: resolvedTracking } : {}),
      ...(resolvedUrl ? { trackingUrl: resolvedUrl } : {}),
    };
    if (rawStatus === 'processing' && !order.packedAt) updateSet.packedAt = now;
    if (rawStatus === 'shipped' && !order.shippedAt) updateSet.shippedAt = now;
    if (rawStatus === 'out_for_delivery' && !order.outForDeliveryAt) updateSet.outForDeliveryAt = now;
    if (rawStatus === 'delivered' && !order.deliveredAt) updateSet.deliveredAt = now;

    const STATUS_LABELS = {
      paid: 'Payment Confirmed',
      processing: 'Order Packed & Preparing Dispatch',
      shipped: `Shipped via ${carrier}`,
      out_for_delivery: 'Out for Delivery',
      delivered: 'Delivered',
    };

    const timelineEvent = {
      status: rawStatus,
      title: STATUS_LABELS[rawStatus] || rawStatus,
      description:
        statusNote ||
        (rawStatus === 'shipped' && resolvedTracking
          ? `Tracking #${resolvedTracking} (${carrier})`
          : ''),
      source: 'admin',
      timestamp: now,
    };

    await Order.updateOne(
      { _id: order._id },
      { $set: updateSet, $push: { trackingEvents: timelineEvent } }
    );

    if (order.user?._id) {
      const shortId = String(order._id).slice(-6).toUpperCase();
      await Notification.create({
        userId: order.user._id,
        title: rawStatus === 'delivered' ? 'Order Delivered' : rawStatus === 'shipped' ? 'Order Shipped' : 'Order Update',
        message:
          rawStatus === 'shipped'
            ? `Your order #${shortId} was shipped via ${carrier}. Tracking: ${resolvedTracking}`
            : `Your order #${shortId} status updated to ${rawStatus.replace(/_/g, ' ')}.`,
        type: 'order',
        link: '/(tabs)/profile/orderHistory',
      }).catch(() => {});

      if (order.user.email) {
        void sendOrderFulfillmentEmail(order.user.email, {
          customerName: order.user.firstName || order.user.username || 'Listener',
          orderId: String(order._id),
          status: rawStatus,
          carrier,
          trackingNumber: resolvedTracking,
          trackingUrl: resolvedUrl || '',
          estimatedDeliveryAt: order.estimatedDeliveryAt,
          note: statusNote || '',
        });
      }
    }

    updatedCount += 1;
    results.push({
      row: i + 1,
      orderId,
      status: 'updated',
      nextStatus: rawStatus,
      trackingNumber: resolvedTracking,
    });
  }

  return { updatedCount, skippedCount, results };
}

export function summarizeAbandonedCartRow(cart, now = new Date()) {
  const validItems = (cart?.items || []).filter(
    (it) => it?.product && it.product.isActive !== false && Number(it.product.stock || 0) > 0
  );
  const subtotalDollars = Number(
    validItems
      .reduce((sum, it) => sum + Number(it.product.price || 0) * Number(it.quantity || 1), 0)
      .toFixed(2)
  );
  const idleHours = cart?.updatedAt
    ? Math.max(0, Math.round((now.getTime() - new Date(cart.updatedAt).getTime()) / 3_600_000))
    : 0;

  return {
    cartId: String(cart._id),
    userId: cart.user?._id ? String(cart.user._id) : String(cart.user || ''),
    username: cart.user?.username || 'Listener',
    email: cart.user?.email || '',
    firstName: cart.user?.firstName || '',
    itemCount: validItems.reduce((sum, it) => sum + Number(it.quantity || 1), 0),
    subtotalDollars,
    idleHours,
    updatedAt: cart.updatedAt,
    recoveryNotifiedAt: cart.recoveryNotifiedAt || null,
    recoveryCount: Number(cart.recoveryCount || 0),
    items: validItems.map((it) => ({
      productId: String(it.product._id),
      name: it.product.name,
      price: Number(it.product.price || 0),
      quantity: Number(it.quantity || 1),
      size: it.size || '',
      color: it.color || '',
      imageUrl: Array.isArray(it.product.images) ? it.product.images[0] || '' : '',
    })),
  };
}

export async function getAbandonedCarts({ minIdleHours = 2, maxAgeDays = 14 } = {}) {
  const now = new Date();
  const maxUpdated = new Date(now.getTime() - Math.max(0, Number(minIdleHours)) * 3_600_000);
  const minUpdated = new Date(now.getTime() - Math.max(1, Number(maxAgeDays)) * 24 * 3_600_000);

  const carts = await Cart.find({
    'items.0': { $exists: true },
    updatedAt: { $gte: minUpdated, $lte: maxUpdated },
  })
    .populate('user', 'username email firstName isDeleted')
    .populate('items.product', 'name price stock images isActive')
    .sort({ updatedAt: -1 })
    .limit(80)
    .lean();

  const list = carts
    .filter((c) => c.user && !c.user.isDeleted)
    .map((c) => summarizeAbandonedCartRow(c, now))
    .filter((row) => row.itemCount > 0 && row.subtotalDollars > 0);

  const recoverableRevenueDollars = Number(
    list.reduce((sum, row) => sum + row.subtotalDollars, 0).toFixed(2)
  );

  return {
    totalCarts: list.length,
    recoverableRevenueDollars,
    carts: list,
  };
}

export async function sendCartRecovery({ cartId, couponCode = '' } = {}) {
  if (!mongoose.isValidObjectId(cartId)) {
    throw httpError(400, 'Invalid cart ID.');
  }
  const cart = await Cart.findById(cartId)
    .populate('user', 'username email firstName isDeleted')
    .populate('items.product', 'name price stock images isActive');
  if (!cart || !cart.user || cart.user.isDeleted) {
    throw httpError(404, 'Abandoned cart not found.');
  }

  const summary = summarizeAbandonedCartRow(cart);
  if (summary.itemCount === 0) {
    throw httpError(400, 'This cart has no in-stock items left to recover.');
  }

  const cleanCoupon = String(couponCode || '').trim().toUpperCase();
  const name = summary.firstName || summary.username || 'Listener';
  const itemLines = summary.items
    .map((it) => `- ${it.name} x${it.quantity} ($${(it.price * it.quantity).toFixed(2)})`)
    .join('\n');

  const promoNote = cleanCoupon
    ? ` Use promo code ${cleanCoupon} at checkout for savings.`
    : '';
  const body = `Hi ${name}, you left $${summary.subtotalDollars.toFixed(2)} of official merch in your Music Collision Radio cart.${promoNote}`;

  await Notification.create({
    userId: cart.user._id,
    title: 'Your Merch Cart is Waiting',
    message: body.slice(0, 500),
    type: 'order',
    link: '/(tabs)/store',
  }).catch(() => {});

  let pushQueued = 0;
  if (process.env.PUSH_ENABLED === 'true') {
    const res = await queuePush({
      userIds: [cart.user._id],
      eventKey: `cart_recovery:${cart._id}:${new Date().toISOString().slice(0, 10)}`,
      category: 'orders',
      subtitle: 'Merchandise Store',
      title: 'Forgot Something in Your Cart?',
      body: body.slice(0, 180),
      ctaLabel: 'Return to Store',
      data: { type: 'store' },
    }).catch(() => null);
    pushQueued = res?.queuedCount || 0;
  }

  let emailSent = false;
  if (summary.email && transporter?.sendMail) {
    await transporter
      .sendMail({
        from: getSenderAddress(),
        to: summary.email,
        subject: 'You left merch in your Music Collision Radio cart',
        text: `${body}\n\nItems in your cart:\n${itemLines}\n\nOpen the Music Collision Radio app → Store to complete your order before items sell out.`,
      })
      .then(() => {
        emailSent = true;
      })
      .catch(() => {});
  }

  cart.recoveryNotifiedAt = new Date();
  cart.recoveryCount = (cart.recoveryCount || 0) + 1;
  await cart.save();

  return {
    cartId: summary.cartId,
    email: summary.email,
    emailSent,
    pushQueued,
    recoveryCount: cart.recoveryCount,
  };
}
