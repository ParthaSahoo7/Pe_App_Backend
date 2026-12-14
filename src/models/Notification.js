import mongoose from 'mongoose';
import { emitToUser } from '../realtime/socketServer.js';

const { Schema } = mongoose;

const NotificationSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'UserAuth',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ['release', 'order', 'system', 'promotion', 'subscription'],
      default: 'system',
    },
    link: {
      type: String,
      default: '',
      trim: true,
    },
    imageUrl: {
      type: String,
      default: '',
      trim: true,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  { timestamps: true }
);

NotificationSchema.index({ userId: 1, createdAt: -1 });

NotificationSchema.post('save', (doc) => {
  if (!doc?.userId) return;
  emitToUser(doc.userId, 'notification:new', {
    id: String(doc._id),
    title: doc.title,
    message: doc.message,
    type: doc.type,
    createdAt: doc.createdAt,
  });
});

const Notification = mongoose.model('Notification', NotificationSchema);

export default Notification;
