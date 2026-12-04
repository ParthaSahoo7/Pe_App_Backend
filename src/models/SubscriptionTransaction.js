import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAuth', required: true, index: true },
    userSubscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'UserSubscription', index: true },
    subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription' },
    previousSubscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', default: null },
    planName: { type: String, required: true, trim: true },
    previousPlanName: { type: String, default: '', trim: true },
    billingCycle: { type: String, enum: ['monthly', 'annual'], default: 'monthly' },
    eventType: {
      type: String,
      enum: [
        'purchased',
        'renewed',
        'upgraded',
        'downgraded',
        'cycle_changed',
        'cancelled',
        'reactivated',
        'expired',
        'revoked',
        'grace',
        'admin_granted',
        'extended',
      ],
      required: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ['apple', 'google', 'stripe', 'admin', 'free'],
      required: true,
      index: true,
    },
    providerTransactionId: { type: String, default: '' },
    productId: { type: String, default: '' },
    amount: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'USD', trim: true },
    status: {
      type: String,
      enum: ['completed', 'pending', 'failed', 'refunded', 'cancelled'],
      default: 'completed',
      index: true,
    },
    periodStart: { type: Date, default: null },
    periodEnd: { type: Date, default: null },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAuth', default: null },
    note: { type: String, default: '', trim: true },
    dedupeKey: { type: String, sparse: true, unique: true },
  },
  { timestamps: true }
);

schema.index({ userId: 1, createdAt: -1 });
schema.index({ createdAt: -1 });

export default mongoose.model('SubscriptionTransaction', schema);
