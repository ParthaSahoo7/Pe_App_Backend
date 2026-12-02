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
  },
  { timestamps: true }
);

export default mongoose.model('StoreSettings', StoreSettingsSchema);
