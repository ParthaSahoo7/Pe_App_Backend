import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Order from '../../models/Order.js';
import PlatformSettings from '../../models/PlatformSettings.js';
import { httpError } from '../../utils/security.js';
import { successResponse } from '../../utils/responseTemplate.js';
import { resolvePublicOrigin } from '../../domain/sharePreview.js';
import {
  buildInvoiceNumber,
  buildOrderInvoiceData,
  generateInvoicePdfBuffer,
  renderInvoiceHtml,
} from '../../domain/invoice.js';
import { notifyOrderConfirmedEmail } from '../payment/paymentServices.js';

const INVOICE_TOKEN_PURPOSE = 'order_invoice';

export async function resolveInvoiceBrandContext() {
  try {
    const doc = await PlatformSettings.findOne().select('legal').lean();
    return {
      brandName: String(doc?.legal?.brandName || '').trim() || 'Music Collision Radio',
      supportEmail: String(doc?.legal?.supportEmail || '').trim(),
    };
  } catch {
    return {
      brandName: 'Music Collision Radio',
      supportEmail: '',
    };
  }
}

export async function ensureOrderInvoiceMetadata(order) {
  if (!order) return order;
  if (order.invoiceNumber) return order;

  const isIssuedOrder = ['paid', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'completed', 'refunded'].includes(
    String(order.status || '').toLowerCase()
  );
  const invoiceNumber = buildInvoiceNumber(order);
  const invoiceIssuedAt = order.invoiceIssuedAt || order.paidAt || order.createdAt || new Date();

  if (isIssuedOrder && order._id) {
    await Order.updateOne(
      { _id: order._id, $or: [{ invoiceNumber: { $exists: false } }, { invoiceNumber: '' }, { invoiceNumber: null }] },
      { $set: { invoiceNumber, invoiceIssuedAt } }
    ).catch(() => {});
  }

  return {
    ...order,
    invoiceNumber,
    invoiceIssuedAt,
  };
}

export async function getCustomerOrderInvoice({ orderId, userId }) {
  if (!mongoose.isValidObjectId(orderId)) {
    throw httpError(400, 'Invalid order ID.');
  }
  const rawOrder = await Order.findOne({ _id: orderId, user: userId })
    .populate('user', 'username email firstName')
    .populate('items.product', 'name price')
    .lean();
  if (!rawOrder) {
    throw httpError(404, 'Order not found.');
  }
  const order = await ensureOrderInvoiceMetadata(rawOrder);
  const brandCtx = await resolveInvoiceBrandContext();
  return { order, invoice: buildOrderInvoiceData(order, brandCtx) };
}

export async function getAdminOrderInvoice({ orderId }) {
  if (!mongoose.isValidObjectId(orderId)) {
    throw httpError(400, 'Invalid order ID.');
  }
  const rawOrder = await Order.findById(orderId)
    .populate('user', 'username email firstName')
    .populate('items.product', 'name price')
    .lean();
  if (!rawOrder) {
    throw httpError(404, 'Order not found.');
  }
  const order = await ensureOrderInvoiceMetadata(rawOrder);
  const brandCtx = await resolveInvoiceBrandContext();
  return { order, invoice: buildOrderInvoiceData(order, brandCtx) };
}

export async function createSignedInvoiceLink({ orderId, userId, req }) {
  const { order, invoice } = await getCustomerOrderInvoice({ orderId, userId });
  const secret = process.env.JWT_SECRET_KEY;
  if (!secret) {
    throw httpError(500, 'Invoice signing secret is unavailable.');
  }
  const token = jwt.sign(
    {
      purpose: INVOICE_TOKEN_PURPOSE,
      orderId: String(order._id),
      userId: String(userId),
    },
    secret,
    { expiresIn: '15m' }
  );
  const origin = resolvePublicOrigin(req);
  const encodedToken = encodeURIComponent(token);
  return {
    invoiceNumber: invoice.invoiceNumber,
    token,
    pdfUrl: `${origin}/api/v1/store/invoice/${encodedToken}?format=pdf`,
    htmlUrl: `${origin}/api/v1/store/invoice/${encodedToken}?format=html`,
  };
}

export async function getOrderInvoiceBySignedToken(token) {
  const secret = process.env.JWT_SECRET_KEY;
  if (!secret || !token || typeof token !== 'string') {
    throw httpError(401, 'Invalid invoice link.');
  }
  let payload;
  try {
    payload = jwt.verify(token, secret);
  } catch {
    throw httpError(401, 'Invoice link has expired or is invalid.');
  }
  if (
    payload?.purpose !== INVOICE_TOKEN_PURPOSE ||
    !mongoose.isValidObjectId(payload?.orderId) ||
    !mongoose.isValidObjectId(payload?.userId)
  ) {
    throw httpError(401, 'Invalid invoice link.');
  }
  return getCustomerOrderInvoice({
    orderId: payload.orderId,
    userId: payload.userId,
  });
}

export async function emailOrderInvoice({ order }) {
  if (!order?.user) {
    throw httpError(400, 'Customer email is unavailable for this order.');
  }
  const customerEmail = order.user?.email || '';
  if (!customerEmail) {
    throw httpError(400, 'Customer does not have an email address on file.');
  }
  await notifyOrderConfirmedEmail(order);
  return { sentTo: customerEmail, invoiceNumber: order.invoiceNumber || buildInvoiceNumber(order) };
}

export function sendInvoiceHttpResponse(res, invoiceData, { format = 'json', autoprint = false } = {}) {
  const normalized = String(format || 'json').trim().toLowerCase();
  const safeFilename = String(invoiceData?.invoiceNumber || 'Invoice').replace(/[^a-zA-Z0-9._-]/g, '-');

  if (normalized === 'pdf') {
    const pdfBuffer = generateInvoicePdfBuffer(invoiceData);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.pdf"`);
    res.setHeader('Content-Length', String(pdfBuffer.length));
    return res.status(200).send(pdfBuffer);
  }

  if (normalized === 'html') {
    const html = renderInvoiceHtml(invoiceData, { autoprint });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(html);
  }

  return res.status(200).json(successResponse(invoiceData, 'Invoice retrieved successfully', 200));
}
