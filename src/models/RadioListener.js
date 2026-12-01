import mongoose from 'mongoose';

const { Schema } = mongoose;

const RadioListenerSchema = new Schema(
  {
    sessionKey: { type: String, required: true, unique: true },
    stationId: { type: Schema.Types.ObjectId, ref: 'RadioStation', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'UserAuth', index: true },
    lastPingAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: false }
);

RadioListenerSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
RadioListenerSchema.index({ stationId: 1, expiresAt: 1 });

const RadioListener = mongoose.model('RadioListener', RadioListenerSchema);
export default RadioListener;
