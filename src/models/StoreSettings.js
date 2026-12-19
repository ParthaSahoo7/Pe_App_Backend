import mongoose from 'mongoose';

const StoreSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'default',
    },
    shippingEnabled: { type: Boolean, default: true },
    shippingLabel: { type: String, default: 'US Standard Shipping', trim: true },
    shippingFlatRateCents: { type: Number, default: 500, min: 0 },
    freeShippingThresholdCents: { type: Number, default: 0, min: 0 },
    taxEnabled: { type: Boolean, default: true },
    taxLabel: { type: String, default: 'Estimated Sales Tax', trim: true },
    taxMode: {
      type: String,
      enum: ['stripe_tax', 'flat_rate'],
      default: 'stripe_tax',
    },
    taxRatePercent: { type: Number, default: 7.5, min: 0, max: 50 },
    storePaused: { type: Boolean, default: false },
    storePauseMessage: {
      type: String,
      default: 'Store checkout is temporarily paused for inventory updates.',
      trim: true,
      maxlength: 300,
    },
    orderReservationMinutes: { type: Number, default: 30, min: 5, max: 180 },
    lowStockThreshold: { type: Number, default: 5, min: 0, max: 500 },
    customerSelfCancelEnabled: { type: Boolean, default: true },
    selfCancelWindowMinutes: { type: Number, default: 60, min: 0, max: 10080 },
    autoPromoRules: {
      subscriberPerksEnabled: { type: Boolean, default: false },
      tierDiscountPercent: {
        gold: { type: Number, default: 5, min: 0, max: 50 },
        platinum: { type: Number, default: 10, min: 0, max: 50 },
        diamond: { type: Number, default: 15, min: 0, max: 50 },
      },
      subscriberFreeShipping: { type: Boolean, default: false },
      cartThresholdCents: { type: Number, default: 0, min: 0, max: 10_000_000 },
      cartThresholdDiscountPercent: { type: Number, default: 0, min: 0, max: 50 },
    },
  },
  { timestamps: true }
);

export default mongoose.model('StoreSettings', StoreSettingsSchema);
