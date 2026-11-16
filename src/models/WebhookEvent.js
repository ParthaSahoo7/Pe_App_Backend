import mongoose from 'mongoose';
const schema = new mongoose.Schema({ provider: { type: String, required: true }, eventId: { type: String, required: true }, processedAt: { type: Date, default: Date.now } });
schema.index({ provider: 1, eventId: 1 }, { unique: true });
export default mongoose.model('WebhookEvent', schema);
