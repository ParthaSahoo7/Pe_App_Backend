import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    installationId: { type: String, required: true },
    token: { type: String, required: true, unique: true },
    platform: { type: String, enum: ['android', 'ios', 'unknown'], default: 'unknown', index: true },
    deviceName: { type: String, trim: true, maxlength: 120 },
    appVersion: { type: String, trim: true, maxlength: 40 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

schema.index({ userId: 1, installationId: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('PushDevice', schema);
