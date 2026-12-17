import mongoose from 'mongoose';

const { Schema } = mongoose;

const SupportMessageSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'UserAuth',
      default: null,
      index: true,
    },
    name: {
      type: String,
      trim: true,
      maxlength: 120,
      default: '',
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 180,
    },
    topic: {
      type: String,
      trim: true,
      maxlength: 120,
      default: 'General Support',
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 3000,
    },
    platform: {
      type: String,
      trim: true,
      maxlength: 40,
      default: '',
    },
    appVersion: {
      type: String,
      trim: true,
      maxlength: 40,
      default: '',
    },
    status: {
      type: String,
      enum: ['open', 'in_progress', 'resolved'],
      default: 'open',
      index: true,
    },
    adminNote: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: 'UserAuth',
      default: null,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

SupportMessageSchema.index({ status: 1, createdAt: -1 });

const SupportMessage = mongoose.model('SupportMessage', SupportMessageSchema);
export default SupportMessage;
