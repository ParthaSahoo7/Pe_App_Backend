import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInvoiceNumber,
  buildOrderInvoiceData,
  generateInvoicePdfBuffer,
  renderInvoiceHtml,
} from '../src/domain/invoice.js';

test('buildInvoiceNumber preserves stored invoiceNumber or derives deterministic INV number', () => {
  assert.equal(
    buildInvoiceNumber({ _id: '674400c283fb2a189a01e45c', invoiceNumber: 'INV-CUSTOM-001' }),
    'INV-CUSTOM-001'
  );
  assert.equal(
    buildInvoiceNumber({
      _id: '674400c283fb2a189a01e45c',
      paidAt: '2026-12-14T10:30:00.000Z',
    }),
    'INV-20261214-9A01E45C'
  );
});

test('buildOrderInvoiceData resolves separate billing address, coupon discount, shipping, tax, and totals', () => {
  const order = {
    _id: '674400c283fb2a189a01e45c',
    status: 'paid',
    currency: 'usd',
    paidAt: '2026-12-14T10:30:00.000Z',
    stripePaymentIntentId: 'pi_test_123456',
    subtotalCents: 6499,
    discountCents: 1000,
    couponCode: 'MCR10',
    shippingCents: 700,
    shippingLabel: 'US Standard Shipping',
    taxCents: 520,
    taxLabel: 'DC Sales Tax',
    totalAmount: 67.19,
    user: { username: 'aria', email: 'aria@example.test' },
    addressSnapshot: {
      name: 'Aria Receiver',
      street: '1600 Pennsylvania Ave NW',
      city: 'Washington',
      state: 'DC',
      postalCode: '20500',
      country: 'USA',
    },
    billingSameAsShipping: false,
    billingAddressSnapshot: {
      name: 'Aria Payer',
      street: '100 Main St',
      city: 'New York',
      state: 'NY',
      postalCode: '10001',
      country: 'USA',
    },
    items: [
      {
        title: 'Midnight Tour Hoodie',
        size: 'L',
        color: 'Black',
        quantity: 1,
        unitPriceCents: 6499,
      },
    ],
  };

  const invoice = buildOrderInvoiceData(order, {
    brandName: 'Music Collision Radio',
    supportEmail: 'support@mcr.test',
  });

  assert.equal(invoice.invoiceNumber, 'INV-20261214-9A01E45C');
  assert.equal(invoice.orderNumber, '#9A01E45C');
  assert.equal(invoice.paymentStatus, 'PAID');
  assert.equal(invoice.billingAddress.sameAsShipping, false);
  assert.equal(invoice.billingAddress.lines[0], 'Aria Payer');
  assert.equal(invoice.shippingAddress.lines[0], 'Aria Receiver');
  assert.equal(invoice.totals.subtotalFormatted, '$64.99');
  assert.equal(invoice.totals.discountFormatted, '$10.00');
  assert.equal(invoice.totals.shippingFormatted, '$7.00');
  assert.equal(invoice.totals.taxFormatted, '$5.20');
  assert.equal(invoice.totals.totalFormatted, '$67.19');
});

test('renderInvoiceHtml escapes HTML and includes invoice metadata', () => {
  const invoice = buildOrderInvoiceData({
    _id: '674400c283fb2a189a01e45c',
    status: 'paid',
    totalAmount: 25,
    items: [{ title: '<Script>Vinyl</Script>', quantity: 1, unitPriceCents: 2500 }],
    addressSnapshot: { name: 'Tester', street: '1 Main', city: 'NY', state: 'NY', postalCode: '10001' },
  });

  const html = renderInvoiceHtml(invoice);
  assert.ok(html.includes(invoice.invoiceNumber));
  assert.ok(html.includes('&lt;Script&gt;Vinyl&lt;/Script&gt;'));
  assert.ok(!html.includes('<Script>'));
});

test('generateInvoicePdfBuffer emits valid PDF-1.4 header, xref, EOF, and itemized text', () => {
  const invoice = buildOrderInvoiceData({
    _id: '674400c283fb2a189a01e45c',
    status: 'paid',
    totalAmount: 42.5,
    subtotalCents: 3500,
    shippingCents: 750,
    taxCents: 0,
    items: [{ title: 'Collision Cap', size: 'One Size', quantity: 1, unitPriceCents: 3500 }],
    addressSnapshot: { name: 'John Doe', street: '55 Elm St', city: 'Boston', state: 'MA', postalCode: '02108' },
  });

  const pdf = generateInvoicePdfBuffer(invoice);
  assert.ok(Buffer.isBuffer(pdf));
  const raw = pdf.toString('latin1');
  assert.ok(raw.startsWith('%PDF-1.4\n'));
  assert.ok(raw.includes('xref\n'));
  assert.ok(raw.trimEnd().endsWith('%%EOF'));
  assert.ok(raw.includes(invoice.invoiceNumber));
  assert.ok(raw.includes('Collision Cap'));
  assert.ok(raw.includes('$42.50'));
});
