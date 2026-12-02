import mongoose from 'mongoose';
const { Schema } = mongoose;

const CouponSchema = new Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  description: { type: String, default: '' },
  discountType: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
  discountValue: { type: Number, required: true, min: 0 },
  minOrderAmount: { type: Number, default: 0 },
  maxDiscountAmount: { type: Number, default: 0 },
  isActive: { type: Boolean, default: true },
  visibility: { type: String, enum: ['public', 'private'], default: 'public', index: true },
  usageLimit: { type: Number, default: 1000 },
  usedCount: { type: Number, default: 0 },
  expiresAt: { type: Date, default: null },
}, { timestamps: true });

CouponSchema.index({ code: 1, isActive: 1 });
export default mongoose.model('Coupon', CouponSchema);
