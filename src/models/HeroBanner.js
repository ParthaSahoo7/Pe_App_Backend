import mongoose from 'mongoose';
const { Schema } = mongoose;

const HeroBannerSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  tagline: { type: String, trim: true, maxlength: 200, default: 'Trending Now' },
  badgeText: { type: String, trim: true, maxlength: 30, default: 'FEATURED' },
  imageUrl: { type: String, required: true, trim: true },
  mediaId: { type: Schema.Types.ObjectId, ref: 'Media' },
  ctaText: { type: String, trim: true, maxlength: 50, default: 'Watch Now' },
  customUrl: { type: String, trim: true },
  order: { type: Number, default: 0 },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

HeroBannerSchema.index({ isActive: 1, order: 1, createdAt: -1 });

const HeroBanner = mongoose.model('HeroBanner', HeroBannerSchema);
export default HeroBanner;
