import mongoose from 'mongoose';
const { Schema } = mongoose;

const ProductReviewSchema = new Schema({
  productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'UserAuth', required: true },
  userName: { type: String, default: 'Fan' },
  userAvatar: { type: String, default: '' },
  rating: { type: Number, required: true, min: 1, max: 5 },
  comment: { type: String, required: true, maxlength: 2000 },
  verifiedPurchase: { type: Boolean, default: true },
  photos: [{ type: String }],
}, { timestamps: true });

ProductReviewSchema.index({ productId: 1, createdAt: -1 });
export default mongoose.model('ProductReview', ProductReviewSchema);
