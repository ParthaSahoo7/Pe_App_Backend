import mongoose from 'mongoose';
const schema = new mongoose.Schema({ userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  mediaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Media', required: true },
  position: { type: Number, min: 0, required: true }, duration: { type: Number, min: 0, required: true },
}, { timestamps: true });
schema.index({ userId: 1, mediaId: 1 }, { unique: true });
schema.index({ userId: 1, updatedAt: -1 });
export default mongoose.model('PlaybackProgress', schema);
