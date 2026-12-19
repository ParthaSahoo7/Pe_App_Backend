import mongoose from "mongoose";
const { Schema } = mongoose;

const ProductSchema = new Schema({
  sizeGuide: { type: String, maxlength: 5000 },
  isActive: { type: Boolean, default: true },
  name: { type: String, required: true },
  description: { type: String, required: true },
  price: { type: Number, required: true, min: 0 },
  compareAtPrice: { type: Number, min: 0 },
  category: { type: String, required: true },
  stock: { type: Number, required: true, min: 0 },
  images: [{ type: String }],
  artist: { type: mongoose.Schema.Types.ObjectId, ref: 'Artist', index: true },
  sizes: [{ type: String }],
  colors: [{ type: String }],
  colorImages: { type: Schema.Types.Mixed, default: {} },
  isFeatured: { type: Boolean, default: false, index: true },
  editorialPriority: { type: Number, default: 0, min: -100, max: 1000, index: true },
  variantStock: { type: Schema.Types.Mixed, default: {} },
  bundleMedia: { type: mongoose.Schema.Types.ObjectId, ref: 'Media', default: null },
  bundleDiscountPercent: { type: Number, default: 0 },
  rating: { type: Number, default: 5.0, min: 1, max: 5 },
  reviewsCount: { type: Number, default: 0, min: 0 },
}, { timestamps: true });

// Index for efficient querying by category
ProductSchema.index({ category: 1 });

ProductSchema.index({ isActive: 1, createdAt: -1, _id: 1 });
// Export the Product model
const Product = mongoose.model('Product', ProductSchema);
export default Product; // ✅ Use ESM export