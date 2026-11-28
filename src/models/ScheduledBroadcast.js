import mongoose from 'mongoose';

const { Schema } = mongoose;

const ScheduledBroadcastSchema = new Schema(
  {
    eventKey: { type: String, required: true, unique: true },
    title: { type: String, required: true, trim: true },
    body: { type: String, required: true, trim: true },
    category: { type: String, enum: ['releases', 'orders', 'broadcast'], default: 'broadcast' },
    data: { type: Schema.Types.Mixed, default: () => ({ type: 'broadcast' }) },
    artistIds: { type: [Schema.Types.ObjectId], default: undefined },
    scheduledAt: { type: Date, required: true, index: true },
    status: { type: String, enum: ['scheduled', 'dispatched', 'cancelled'], default: 'scheduled', index: true },
    dispatchedAt: { type: Date },
    queuedCount: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'UserAuth' },
  },
  { timestamps: true }
);

ScheduledBroadcastSchema.index({ status: 1, scheduledAt: 1 });

const ScheduledBroadcast = mongoose.model('ScheduledBroadcast', ScheduledBroadcastSchema);
export default ScheduledBroadcast;
