import mongoose from 'mongoose';

const { Schema } = mongoose;

const ScheduledBroadcastSchema = new Schema(
  {
    eventKey: { type: String, required: true, unique: true },
    title: { type: String, required: true, trim: true },
    subtitle: { type: String, default: '', trim: true, maxlength: 80 },
    body: { type: String, required: true, trim: true },
    imageUrl: { type: String, default: '', trim: true },
    ctaLabel: { type: String, default: '', trim: true, maxlength: 40 },
    category: { type: String, enum: ['releases', 'orders', 'broadcast'], default: 'broadcast' },
    segment: {
      type: String,
      enum: ['all', 'artist_followers', 'subscribers', 'free_users', 'recently_active', 'dormant', 'test_user'],
      default: 'all',
    },
    platform: { type: String, enum: ['all', 'android', 'ios'], default: 'all' },
    channelId: { type: String, default: '' },
    categoryId: { type: String, default: '' },
    data: { type: Schema.Types.Mixed, default: () => ({ type: 'broadcast' }) },
    artistIds: { type: [Schema.Types.ObjectId], default: undefined },
    testEmail: { type: String, trim: true },
    isTest: { type: Boolean, default: false },
    scheduledAt: { type: Date, required: true, index: true },
    status: { type: String, enum: ['scheduled', 'dispatched', 'cancelled'], default: 'scheduled', index: true },
    dispatchedAt: { type: Date },
    targetedCount: { type: Number, default: 0 },
    queuedCount: { type: Number, default: 0 },
    openedCount: { type: Number, default: 0 },
    openedUserIds: { type: [Schema.Types.ObjectId], default: () => [], select: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'UserAuth' },
  },
  { timestamps: true }
);

ScheduledBroadcastSchema.index({ status: 1, scheduledAt: 1 });
ScheduledBroadcastSchema.index({ createdAt: -1 });

const ScheduledBroadcast = mongoose.model('ScheduledBroadcast', ScheduledBroadcastSchema);
export default ScheduledBroadcast;
