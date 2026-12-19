import mongoose from 'mongoose';

const trackingEventSchema = new mongoose.Schema(
  {
    status: { type: String, required: true },
    title: { type: String, required: true },
    description: { type: String, default: '' },
    location: { type: String, default: '' },
    source: {
      type: String,
      enum: ['system', 'admin', 'courier'],
      default: 'system',
    },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: true }
);

const schema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserAuth',
      required: true,
      index: true,
    },
    checkoutKey: { type: String, required: true },
    items: [
      {
        product: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Product',
          required: true,
        },
        quantity: { type: Number, min: 1, required: true },
        title: String,
        unitPriceCents: Number,
        size: { type: String, default: '' },
        color: { type: String, default: '' },
        variantKey: { type: String, default: '' },
      },
    ],
    totalAmount: { type: Number, required: true, min: 0 },
    subtotalCents: Number,
    shippingCents: Number,
    shippingEnabled: { type: Boolean, default: true },
    shippingLabel: { type: String, default: 'US Standard Shipping' },
    taxCents: Number,
    taxEnabled: { type: Boolean, default: true },
    taxLabel: { type: String, default: 'Estimated Sales Tax' },
    discountCents: { type: Number, default: 0 },
    couponCode: String,
    autoDiscountCents: { type: Number, default: 0 },
    autoDiscountLabel: { type: String, default: '' },
    currency: { type: String, default: 'usd' },
    addressSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    billingSameAsShipping: { type: Boolean, default: true },
    billingAddressSnapshot: { type: mongoose.Schema.Types.Mixed },
    status: {
      type: String,
      enum: [
        'pending',
        'paid',
        'processing',
        'shipped',
        'out_for_delivery',
        'delivered',
        'cancelled',
        'refunded',
        'completed',
      ],
      default: 'pending',
      index: true,
    },
    inventoryReleased: { type: Boolean, default: false },
    taxCalculationId: String,
    taxTransactionId: String,
    taxReversalId: String,
    reservationExpiresAt: Date,
    stripePaymentIntentId: String,
    invoiceNumber: { type: String, index: true },
    invoiceIssuedAt: Date,
    courierProvider: { type: String, default: 'manual' },
    courierShipmentId: String,
    shippingLabelUrl: String,
    carrier: { type: String, default: '' },
    trackingNumber: String,
    trackingUrl: String,
    estimatedDeliveryAt: Date,
    paidAt: Date,
    packedAt: Date,
    shippedAt: Date,
    outForDeliveryAt: Date,
    deliveredAt: Date,
    cancelledAt: Date,
    refundedAt: Date,
    cancellationReason: String,
    refundReason: String,
    adminNotes: String,
    trackingEvents: { type: [trackingEventSchema], default: [] },
  },
  { timestamps: true }
);

schema.index({ user: 1, checkoutKey: 1 }, { unique: true });
schema.index({ status: 1, reservationExpiresAt: 1 });

export default mongoose.model('Order', schema);
