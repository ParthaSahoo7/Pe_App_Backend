import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAuth', required: true, index: true },
    subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', required: true },
    previousSubscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', default: null },
    provider: {
      type: String,
      enum: ['stripe', 'apple', 'google', 'free', 'admin'],
      default: 'stripe',
    },
    stripeSubscriptionId: { type: String, sparse: true, unique: true },
    providerTransactionId: String,
    productId: { type: String, default: '' },
    billingCycle: { type: String, enum: ['monthly', 'annual'], default: 'monthly' },
    startDate: { type: Date, default: Date.now },
    endDate: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: '' },
    grantedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAuth', default: null },
    note: { type: String, default: '' },
    status: {
      type: String,
      enum: ['active', 'expired', 'cancelled', 'pending', 'grace', 'revoked'],
      default: 'pending',
    },
    paymentStatus: {
      type: String,
      enum: ['pending', 'completed', 'failed', 'none'],
      default: 'pending',
    },
    autoRenew: { type: Boolean, default: false },
  },
  { timestamps: true }
);

schema.index({ userId: 1, status: 1 });
schema.index({ status: 1, endDate: 1 });
schema.index({ createdAt: -1 });
schema.index(
  { provider: 1, providerTransactionId: 1 },
  { unique: true, partialFilterExpression: { providerTransactionId: { $type: 'string' } } }
);

export default mongoose.model('UserSubscription', schema);
