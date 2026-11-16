import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAuth', required: true, index: true },
  subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', required: true },
  provider: { type: String, enum: ['stripe', 'apple', 'google', 'free'], default: 'stripe' },
  stripeSubscriptionId: { type: String, sparse: true, unique: true },
  providerTransactionId: String,
  startDate: { type: Date, default: Date.now }, endDate: { type: Date, default: null },
  status: { type: String, enum: ['active', 'expired', 'cancelled', 'pending', 'grace', 'revoked'], default: 'pending' },
  paymentStatus: { type: String, enum: ['pending', 'completed', 'failed', 'none'], default: 'pending' },
  autoRenew: { type: Boolean, default: false },
}, { timestamps: true });
schema.index({ userId: 1, status: 1 });
schema.index({ provider: 1, providerTransactionId: 1 }, { unique: true, partialFilterExpression: { providerTransactionId: { $type: 'string' } } });
export default mongoose.model('UserSubscription', schema);
