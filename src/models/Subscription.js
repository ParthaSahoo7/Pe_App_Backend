import mongoose from 'mongoose';
import { ALLOWED_PLAN_NAMES } from '../domain/membershipCatalog.js';

const { Schema } = mongoose;

const SubscriptionSchema = new Schema(
  {
    planLevel: { type: Number, default: 0 },
    capabilities: {
      musicStream: { type: Boolean, default: false },
      movieStream: { type: Boolean, default: false },
      audioDownload: { type: Boolean, default: false },
      videoDownload: { type: Boolean, default: false },
      maxVideoHeight: { type: Number, default: 480 },
      adFree: { type: Boolean, default: false },
      premiumRadio: { type: Boolean, default: false },
      premiumPodcasts: { type: Boolean, default: false },
      highQualityAudio: { type: Boolean, default: false },
      highestQualityAudio: { type: Boolean, default: false },
      earlyAccess: { type: Boolean, default: false },
      vipOffers: { type: Boolean, default: false },
    },
    appleProductId: String,
    googleProductId: String,
    appleAnnualProductId: String,
    googleAnnualProductId: String,
    name: {
      type: String,
      required: true,
      unique: true,
      enum: ALLOWED_PLAN_NAMES,
      trim: true,
    },
    tagline: {
      type: String,
      default: '',
      trim: true,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    annualPrice: {
      type: Number,
      default: 0,
      min: 0,
    },
    currency: {
      type: String,
      required: true,
      default: 'USD',
      trim: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    features: [
      {
        type: String,
        trim: true,
      },
    ],
    durationMonths: {
      type: Number,
      required: true,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    stripePriceId: {
      type: String,
      required: false,
    },
  },
  { timestamps: true }
);

const Subscription = mongoose.model('Subscription', SubscriptionSchema);

export default Subscription;
