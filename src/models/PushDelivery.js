import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, index: true },
    token: String,
    eventKey: { type: String, index: true },
    category: { type: String, enum: ['releases', 'orders', 'broadcast'] },
    title: String,
    subtitle: String,
    body: String,
    imageUrl: String,
    ctaLabel: String,
    channelId: String,
    categoryId: String,
    data: mongoose.Schema.Types.Mixed,
    status: {
      type: String,
      enum: ['queued', 'processing', 'receipt', 'delivered', 'failed'],
      default: 'queued',
    },
    attempts: { type: Number, default: 0 },
    audienceArtistIds: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
    ticketId: String,
    lastErrorCode: String,
    lastError: String,
    nextAttempt: { type: Date, default: Date.now },
    leaseUntil: Date,
    openedAt: Date,
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

schema.index({ eventKey: 1, token: 1 }, { unique: true });
schema.index({ eventKey: 1, status: 1 });
schema.index({ status: 1, nextAttempt: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('PushDelivery', schema);
