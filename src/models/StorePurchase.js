import mongoose from 'mongoose';
const schema = new mongoose.Schema({
 provider: { type: String, enum: ['apple', 'google'], required: true },
 originalId: { type: String, required: true }, userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
 productId: String, purchaseToken: { type: String, select: false }, checkedAt: Date,
}, { timestamps: true });
schema.index({ provider: 1, originalId: 1 }, { unique: true });
export default mongoose.model('StorePurchase', schema);
