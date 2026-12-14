import { escapeHtml } from './sharePreview.js';

const DEFAULT_BRAND_NAME = 'Music Collision Radio';

function formatDateSegment(rawDate) {
  const date = rawDate ? new Date(rawDate) : new Date();
  const valid = Number.isNaN(date.getTime()) ? new Date() : date;
  const y = valid.getUTCFullYear();
  const m = String(valid.getUTCMonth() + 1).padStart(2, '0');
  const d = String(valid.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function formatInvoiceMoney(cents, currency = 'usd') {
  const amount = (Number(cents) || 0) / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: String(currency || 'usd').toUpperCase(),
    }).format(amount);
  } catch {
    return `$${amount.toFixed(2)}`;
  }
}

export function buildInvoiceNumber(order = {}) {
  const existing = typeof order.invoiceNumber === 'string' ? order.invoiceNumber.trim() : '';
  if (existing) return existing;
  const datePart = formatDateSegment(order.paidAt || order.createdAt || new Date());
  const idPart = String(order._id || order.id || 'ORDER')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-8)
    .toUpperCase()
    .padStart(6, '0');
  return `INV-${datePart}-${idPart}`;
}

function formatAddressLines(addr) {
  if (!addr || typeof addr !== 'object') return [];
  const line1 = [addr.street || addr.line1, addr.street2 || addr.line2].filter(Boolean).join(', ');
  const cityStateZip = [
    addr.city,
    [addr.state, addr.postalCode || addr.zip].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join(', ');
  const country = addr.country || (line1 || cityStateZip ? 'USA' : '');
  return [addr.name, line1, cityStateZip, country, addr.phoneNumber ? `Phone: ${addr.phoneNumber}` : '']
    .map((x) => (typeof x === 'string' ? x.trim() : ''))
    .filter(Boolean);
}

function resolvePaymentStatus(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'refunded') return 'REFUNDED';
  if (s === 'cancelled') return 'CANCELLED';
  if (['paid', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'completed'].includes(s)) {
    return 'PAID';
  }
  return 'UNPAID';
}

export function buildOrderInvoiceData(
  order,
  { brandName = DEFAULT_BRAND_NAME, supportEmail = '' } = {}
) {
  if (!order) return null;
  const currency = String(order.currency || 'usd').toLowerCase();
  const invoiceNumber = buildInvoiceNumber(order);
  const issuedAt = order.invoiceIssuedAt || order.paidAt || order.createdAt || new Date();
  const orderNumber = `#${String(order._id || '').slice(-8).toUpperCase()}`;

  const rawItems = Array.isArray(order.items) ? order.items : [];
  const items = rawItems.map((it) => {
    const qty = Math.max(1, Number(it.quantity) || 1);
    const unitPriceCents = Number.isFinite(Number(it.unitPriceCents))
      ? Math.round(Number(it.unitPriceCents))
      : Math.round((Number(it.product?.price) || 0) * 100);
    const lineTotalCents = unitPriceCents * qty;
    const variant = [it.size, it.color].filter(Boolean).join(' · ') || 'Standard';
    return {
      title: String(it.title || it.product?.name || 'Merchandise Item').trim(),
      variant,
      quantity: qty,
      unitPriceCents,
      lineTotalCents,
      unitPriceFormatted: formatInvoiceMoney(unitPriceCents, currency),
      lineTotalFormatted: formatInvoiceMoney(lineTotalCents, currency),
    };
  });

  const computedSubtotal = items.reduce((sum, it) => sum + it.lineTotalCents, 0);
  const subtotalCents = Number.isFinite(Number(order.subtotalCents))
    ? Math.round(Number(order.subtotalCents))
    : computedSubtotal;
  const discountCents = Math.max(0, Math.round(Number(order.discountCents) || 0));
  const shippingCents = Math.max(0, Math.round(Number(order.shippingCents) || 0));
  const taxCents = Math.max(0, Math.round(Number(order.taxCents) || 0));
  const totalCents = Number.isFinite(Number(order.totalAmount))
    ? Math.round(Number(order.totalAmount) * 100)
    : Math.max(0, subtotalCents - discountCents + shippingCents + taxCents);

  const shipAddr = order.addressSnapshot && typeof order.addressSnapshot === 'object' ? order.addressSnapshot : {};
  const billingSeparate =
    order.billingSameAsShipping === false &&
    order.billingAddressSnapshot &&
    typeof order.billingAddressSnapshot === 'object' &&
    Boolean(order.billingAddressSnapshot.street || order.billingAddressSnapshot.line1);
  const billAddr = billingSeparate ? order.billingAddressSnapshot : shipAddr;

  const customerName =
    billAddr.name || shipAddr.name || order.user?.username || 'Valued Customer';
  const customerEmail = order.user?.email || '';
  const customerPhone = billAddr.phoneNumber || shipAddr.phoneNumber || '';

  return {
    invoiceNumber,
    issuedAt: new Date(issuedAt).toISOString(),
    orderId: String(order._id || ''),
    orderNumber,
    status: String(order.status || 'pending'),
    paymentStatus: resolvePaymentStatus(order.status),
    paymentReference: order.stripePaymentIntentId || '',
    currency,
    merchant: {
      name: String(brandName || DEFAULT_BRAND_NAME).trim() || DEFAULT_BRAND_NAME,
      supportEmail: String(supportEmail || '').trim(),
    },
    customer: {
      name: customerName,
      email: customerEmail,
      phone: customerPhone,
    },
    shippingAddress: {
      lines: formatAddressLines(shipAddr),
      raw: shipAddr,
    },
    billingAddress: {
      sameAsShipping: !billingSeparate,
      lines: formatAddressLines(billAddr),
      raw: billAddr,
    },
    items,
    totals: {
      subtotalCents,
      discountCents,
      couponCode: order.couponCode || '',
      shippingCents,
      shippingEnabled: order.shippingEnabled !== false,
      shippingLabel: order.shippingLabel || 'US Standard Shipping',
      taxCents,
      taxEnabled: order.taxEnabled !== false,
      taxLabel: order.taxLabel || 'Estimated Sales Tax',
      totalCents,
      subtotalFormatted: formatInvoiceMoney(subtotalCents, currency),
      discountFormatted: formatInvoiceMoney(discountCents, currency),
      shippingFormatted: shippingCents === 0 ? 'FREE' : formatInvoiceMoney(shippingCents, currency),
      taxFormatted: formatInvoiceMoney(taxCents, currency),
      totalFormatted: formatInvoiceMoney(totalCents, currency),
    },
  };
}

export function renderInvoiceHtml(invoice, { autoprint = false } = {}) {
  if (!invoice) return '';
  const issuedDateStr = new Date(invoice.issuedAt).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const badgeColor =
    invoice.paymentStatus === 'PAID'
      ? '#059669'
      : invoice.paymentStatus === 'REFUNDED'
      ? '#7C3AED'
      : '#D97706';

  const rowsHtml = invoice.items
    .map(
      (it) => `<tr>
        <td style="padding:11px 10px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#111827">${escapeHtml(it.title)}</td>
        <td style="padding:11px 10px;border-bottom:1px solid #e5e7eb;color:#4b5563">${escapeHtml(it.variant)}</td>
        <td style="padding:11px 10px;border-bottom:1px solid #e5e7eb;text-align:center;color:#111827">${it.quantity}</td>
        <td style="padding:11px 10px;border-bottom:1px solid #e5e7eb;text-align:right;color:#374151">${escapeHtml(it.unitPriceFormatted)}</td>
        <td style="padding:11px 10px;border-bottom:1px solid #e5e7eb;text-align:right;font-weight:700;color:#111827">${escapeHtml(it.lineTotalFormatted)}</td>
      </tr>`
    )
    .join('');

  const billHtml = invoice.billingAddress.lines.length
    ? invoice.billingAddress.lines.map(escapeHtml).join('<br/>')
    : escapeHtml(invoice.customer.name);
  const shipHtml = invoice.shippingAddress.lines.length
    ? invoice.shippingAddress.lines.map(escapeHtml).join('<br/>')
    : 'N/A';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Invoice ${escapeHtml(invoice.invoiceNumber)} — ${escapeHtml(invoice.merchant.name)}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 28px 18px; background: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; }
    .sheet { max-width: 780px; margin: 0 auto; background: #ffffff; border-radius: 14px; border: 1px solid #e5e7eb; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.06); }
    .header { background: #0b1018; color: #ffffff; padding: 26px 32px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
    .brand { font-size: 20px; font-weight: 800; letter-spacing: 0.2px; }
    .sub { font-size: 12px; color: #9ca3af; margin-top: 4px; }
    .inv-label { text-align: right; }
    .inv-title { font-size: 26px; font-weight: 800; letter-spacing: 1px; color: #ff725e; margin: 0; }
    .badge { display: inline-block; margin-top: 8px; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 800; color: #fff; background: ${badgeColor}; letter-spacing: 0.6px; }
    .body { padding: 28px 32px; }
    .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 14px; padding-bottom: 22px; border-bottom: 1px solid #e5e7eb; margin-bottom: 22px; }
    .meta-k { font-size: 11px; font-weight: 700; text-transform: uppercase; color: #6b7280; letter-spacing: 0.5px; }
    .meta-v { font-size: 14px; font-weight: 700; color: #111827; margin-top: 4px; word-break: break-word; }
    .addr-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 18px; margin-bottom: 26px; }
    .addr-card { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 10px; padding: 14px 16px; font-size: 13px; line-height: 1.55; color: #374151; }
    .addr-title { font-size: 11px; font-weight: 800; text-transform: uppercase; color: #6b7280; margin-bottom: 6px; letter-spacing: 0.6px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 22px; }
    th { background: #f9fafb; padding: 10px; text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; color: #6b7280; border-top: 1px solid #e5e7eb; border-bottom: 1px solid #e5e7eb; }
    .totals { max-width: 320px; margin-left: auto; font-size: 13px; }
    .total-row { display: flex; justify-content: space-between; padding: 6px 0; color: #4b5563; }
    .total-grand { border-top: 2px solid #111827; margin-top: 8px; padding-top: 10px; font-size: 17px; font-weight: 800; color: #111827; }
    .footer { background: #f9fafb; border-top: 1px solid #e5e7eb; padding: 16px 32px; font-size: 12px; color: #6b7280; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
    .actions { max-width: 780px; margin: 0 auto 14px; display: flex; justify-content: flex-end; gap: 8px; }
    .print-btn { background: #111827; color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
    @media print {
      body { background: #fff; padding: 0; }
      .actions { display: none; }
      .sheet { box-shadow: none; border: 0; border-radius: 0; }
    }
  </style>
</head>
<body>
  <div class="actions">
    <button class="print-btn" onclick="window.print()">Print / Save PDF</button>
  </div>
  <div class="sheet">
    <div class="header">
      <div>
        <div class="brand">${escapeHtml(invoice.merchant.name)}</div>
        <div class="sub">Official Merchandise Purchase Invoice</div>
        ${invoice.merchant.supportEmail ? `<div class="sub">${escapeHtml(invoice.merchant.supportEmail)}</div>` : ''}
      </div>
      <div class="inv-label">
        <div class="inv-title">INVOICE</div>
        <span class="badge">${escapeHtml(invoice.paymentStatus)}</span>
      </div>
    </div>
    <div class="body">
      <div class="meta-grid">
        <div>
          <div class="meta-k">Invoice Number</div>
          <div class="meta-v">${escapeHtml(invoice.invoiceNumber)}</div>
        </div>
        <div>
          <div class="meta-k">Order Number</div>
          <div class="meta-v">${escapeHtml(invoice.orderNumber)}</div>
        </div>
        <div>
          <div class="meta-k">Date Issued</div>
          <div class="meta-v">${escapeHtml(issuedDateStr)}</div>
        </div>
        <div>
          <div class="meta-k">Payment Method</div>
          <div class="meta-v">Card (Stripe)</div>
        </div>
      </div>

      <div class="addr-grid">
        <div class="addr-card">
          <div class="addr-title">Bill To</div>
          ${billHtml}
          ${invoice.customer.email ? `<br/><span style="color:#6b7280">${escapeHtml(invoice.customer.email)}</span>` : ''}
        </div>
        <div class="addr-card">
          <div class="addr-title">Ship To</div>
          ${shipHtml}
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th>Variant</th>
            <th style="text-align:center">Qty</th>
            <th style="text-align:right">Unit Price</th>
            <th style="text-align:right">Amount</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>

      <div class="totals">
        <div class="total-row">
          <span>Subtotal</span>
          <span>${escapeHtml(invoice.totals.subtotalFormatted)}</span>
        </div>
        ${
          invoice.totals.discountCents > 0
            ? `<div class="total-row" style="color:#059669">
                <span>Discount${invoice.totals.couponCode ? ` (${escapeHtml(invoice.totals.couponCode)})` : ''}</span>
                <span>-${escapeHtml(invoice.totals.discountFormatted)}</span>
              </div>`
            : ''
        }
        <div class="total-row">
          <span>${escapeHtml(invoice.totals.shippingLabel)}</span>
          <span>${escapeHtml(invoice.totals.shippingFormatted)}</span>
        </div>
        <div class="total-row">
          <span>${escapeHtml(invoice.totals.taxLabel)}</span>
          <span>${escapeHtml(invoice.totals.taxFormatted)}</span>
        </div>
        <div class="total-row total-grand">
          <span>Total (${escapeHtml(invoice.currency.toUpperCase())})</span>
          <span>${escapeHtml(invoice.totals.totalFormatted)}</span>
        </div>
      </div>
    </div>
    <div class="footer">
      <span>${invoice.paymentReference ? `Payment Ref: ${escapeHtml(invoice.paymentReference)}` : 'Merchandise Order'}</span>
      <span>Thank you for supporting ${escapeHtml(invoice.merchant.name)}.</span>
    </div>
  </div>
  ${autoprint ? '<script>window.onload = function(){ window.print(); };</script>' : ''}
</body>
</html>`;
}

function toPdfAscii(str) {
  return String(str ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/\u00B7/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function truncateText(str, maxLen) {
  const s = String(str ?? '');
  return s.length > maxLen ? `${s.slice(0, Math.max(1, maxLen - 3))}...` : s;
}

/**
 * Generates a self-contained single/multi-page PDF 1.4 binary buffer with zero external dependencies.
 */
export function generateInvoicePdfBuffer(invoice) {
  if (!invoice) return Buffer.alloc(0);

  const pageWidth = 612;
  const pageHeight = 792;
  const left = 44;
  const right = pageWidth - 44;
  const issuedDateStr = new Date(invoice.issuedAt).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const pagesContent = [];
  let cmds = [];
  let y = 748;

  const drawText = (x, yPos, text, { size = 10, bold = false, color = [0.1, 0.12, 0.16] } = {}) => {
    const fontKey = bold ? 'F2' : 'F1';
    const [r, g, b] = color;
    cmds.push(`BT /${fontKey} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${x} ${yPos} Tm (${toPdfAscii(text)}) Tj ET`);
  };

  const drawRightText = (rightX, yPos, text, opts = {}) => {
    const size = opts.size || 10;
    const approxWidth = String(text ?? '').length * size * (opts.bold ? 0.54 : 0.5);
    drawText(Math.max(left, rightX - approxWidth), yPos, text, opts);
  };

  const drawRect = (x, yPos, w, h, rgb) => {
    cmds.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} rg ${x} ${yPos} ${w} ${h} re f`);
  };

  const drawLine = (x1, y1, x2, y2, rgb = [0.86, 0.88, 0.91], width = 0.75) => {
    cmds.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} RG ${width} w ${x1} ${y1} m ${x2} ${y2} l S`);
  };

  // Top Header Banner
  drawRect(0, 702, pageWidth, 90, [0.05, 0.07, 0.1]);
  drawText(left, 752, invoice.merchant.name, { size: 17, bold: true, color: [1, 1, 1] });
  drawText(left, 734, 'Official Merchandise Purchase Invoice', { size: 9.5, color: [0.68, 0.72, 0.78] });
  if (invoice.merchant.supportEmail) {
    drawText(left, 720, invoice.merchant.supportEmail, { size: 8.5, color: [0.68, 0.72, 0.78] });
  }
  drawRightText(right, 752, 'INVOICE', { size: 20, bold: true, color: [1, 0.45, 0.37] });
  drawRightText(right, 732, `Status: ${invoice.paymentStatus}`, { size: 10, bold: true, color: [1, 1, 1] });

  // Meta Row
  y = 674;
  drawText(left, y, 'INVOICE NUMBER', { size: 8, bold: true, color: [0.42, 0.45, 0.5] });
  drawText(left + 150, y, 'ORDER NUMBER', { size: 8, bold: true, color: [0.42, 0.45, 0.5] });
  drawText(left + 290, y, 'DATE ISSUED', { size: 8, bold: true, color: [0.42, 0.45, 0.5] });
  drawText(left + 420, y, 'PAYMENT', { size: 8, bold: true, color: [0.42, 0.45, 0.5] });

  y -= 15;
  drawText(left, y, invoice.invoiceNumber, { size: 10.5, bold: true });
  drawText(left + 150, y, invoice.orderNumber, { size: 10.5, bold: true });
  drawText(left + 290, y, issuedDateStr, { size: 10.5, bold: true });
  drawText(left + 420, y, 'Card (Stripe)', { size: 10.5, bold: true });

  y -= 14;
  drawLine(left, y, right, y);

  // Bill To & Ship To
  y -= 20;
  drawText(left, y, 'BILL TO', { size: 8.5, bold: true, color: [0.42, 0.45, 0.5] });
  drawText(left + 275, y, 'SHIP TO', { size: 8.5, bold: true, color: [0.42, 0.45, 0.5] });

  const billLines = [...invoice.billingAddress.lines];
  if (invoice.customer.email) billLines.push(invoice.customer.email);
  const shipLines = [...invoice.shippingAddress.lines];
  const addrCount = Math.max(billLines.length, shipLines.length, 1);

  for (let i = 0; i < addrCount; i += 1) {
    y -= 13;
    if (billLines[i]) drawText(left, y, truncateText(billLines[i], 44), { size: 9.5, color: [0.22, 0.25, 0.3] });
    if (shipLines[i]) drawText(left + 275, y, truncateText(shipLines[i], 44), { size: 9.5, color: [0.22, 0.25, 0.3] });
  }

  // Table Header
  y -= 26;
  const drawTableHeader = () => {
    drawRect(left, y - 6, right - left, 22, [0.95, 0.96, 0.98]);
    drawText(left + 8, y + 1, 'ITEM', { size: 8.5, bold: true, color: [0.35, 0.39, 0.45] });
    drawText(left + 245, y + 1, 'VARIANT', { size: 8.5, bold: true, color: [0.35, 0.39, 0.45] });
    drawRightText(left + 382, y + 1, 'QTY', { size: 8.5, bold: true, color: [0.35, 0.39, 0.45] });
    drawRightText(left + 455, y + 1, 'UNIT', { size: 8.5, bold: true, color: [0.35, 0.39, 0.45] });
    drawRightText(right - 8, y + 1, 'AMOUNT', { size: 8.5, bold: true, color: [0.35, 0.39, 0.45] });
    y -= 22;
  };
  drawTableHeader();

  for (const item of invoice.items) {
    if (y < 140) {
      pagesContent.push(cmds.join('\n'));
      cmds = [];
      y = 740;
      drawTableHeader();
    }
    drawText(left + 8, y, truncateText(item.title, 38), { size: 9.5, bold: true });
    drawText(left + 245, y, truncateText(item.variant, 18), { size: 9, color: [0.35, 0.39, 0.45] });
    drawRightText(left + 382, y, String(item.quantity), { size: 9.5 });
    drawRightText(left + 455, y, item.unitPriceFormatted, { size: 9.5 });
    drawRightText(right - 8, y, item.lineTotalFormatted, { size: 9.5, bold: true });
    y -= 8;
    drawLine(left, y, right, y, [0.91, 0.93, 0.95], 0.5);
    y -= 15;
  }

  // Totals Block
  if (y < 155) {
    pagesContent.push(cmds.join('\n'));
    cmds = [];
    y = 720;
  }

  y -= 8;
  const totalsLabelX = left + 330;
  const drawTotalLine = (label, value, { bold = false, color = [0.22, 0.25, 0.3], size = 10 } = {}) => {
    drawText(totalsLabelX, y, label, { size, bold, color });
    drawRightText(right - 8, y, value, { size, bold, color });
    y -= 16;
  };

  drawTotalLine('Subtotal', invoice.totals.subtotalFormatted);
  if (invoice.totals.discountCents > 0) {
    const discLabel = invoice.totals.couponCode ? `Discount (${invoice.totals.couponCode})` : 'Discount';
    drawTotalLine(discLabel, `-${invoice.totals.discountFormatted}`, { color: [0.02, 0.58, 0.41] });
  }
  drawTotalLine(truncateText(invoice.totals.shippingLabel, 24), invoice.totals.shippingFormatted);
  drawTotalLine(truncateText(invoice.totals.taxLabel, 24), invoice.totals.taxFormatted);

  drawLine(totalsLabelX, y + 6, right, y + 6, [0.1, 0.12, 0.16], 1.2);
  y -= 6;
  drawTotalLine(`Total (${invoice.currency.toUpperCase()})`, invoice.totals.totalFormatted, {
    bold: true,
    size: 12,
    color: [0.05, 0.07, 0.1],
  });

  // Footer
  drawLine(left, 64, right, 64);
  if (invoice.paymentReference) {
    drawText(left, 48, `Payment Ref: ${invoice.paymentReference}`, { size: 8.5, color: [0.45, 0.49, 0.55] });
  }
  drawRightText(right, 48, `Thank you for supporting ${invoice.merchant.name}`, { size: 8.5, color: [0.45, 0.49, 0.55] });

  pagesContent.push(cmds.join('\n'));

  // Assemble valid PDF 1.4 objects
  const objects = [];
  const addObject = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogObjId = addObject(''); // 1 placeholder
  const pagesObjId = addObject(''); // 2 placeholder
  const fontRegularId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBoldId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  const pageIds = [];
  for (const streamBody of pagesContent) {
    const streamBytes = Buffer.byteLength(streamBody, 'latin1');
    const contentId = addObject(`<< /Length ${streamBytes} >>\nstream\n${streamBody}\nendstream`);
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesObjId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogObjId - 1] = `<< /Type /Catalog /Pages ${pagesObjId} 0 R >>`;
  objects[pagesObjId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks = [Buffer.from('%PDF-1.4\n', 'latin1')];
  let byteOffset = chunks[0].length;
  const offsets = [0];

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(byteOffset);
    const chunk = Buffer.from(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`, 'latin1');
    chunks.push(chunk);
    byteOffset += chunk.length;
  }

  const xrefOffset = byteOffset;
  const xrefRows = [
    '0000000000 65535 f ',
    ...offsets.slice(1).map((off) => `${String(off).padStart(10, '0')} 00000 n `),
  ];
  const trailer = `xref\n0 ${objects.length + 1}\n${xrefRows.join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root ${catalogObjId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(trailer, 'latin1'));

  return Buffer.concat(chunks);
}
