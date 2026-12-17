import mongoose from 'mongoose';

const { Schema } = mongoose;

export const REPORT_TARGET_TYPES = ['media', 'review', 'artist', 'user'];
export const REPORT_REASONS = [
  'inappropriate_content',
  'harassment',
  'hate_speech',
  'spam',
  'copyright',
  'misleading',
  'other',
];
export const REPORT_STATUSES = [
  'open',
  'under_review',
  'resolved_removed',
  'resolved_suspended',
  'dismissed',
];

const ContentReportSchema = new Schema(
  {
    reporterId: {
      type: Schema.Types.ObjectId,
      ref: 'UserAuth',
      required: true,
      index: true,
    },
    targetType: {
      type: String,
      enum: REPORT_TARGET_TYPES,
      required: true,
      index: true,
    },
    targetId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    targetMediaType: {
      type: String,
      enum: ['music', 'movie', 'podcast', null],
      default: null,
    },
    reportedUserId: {
      type: Schema.Types.ObjectId,
      ref: 'UserAuth',
      default: null,
      index: true,
    },
    reportedArtistId: {
      type: Schema.Types.ObjectId,
      ref: 'Artist',
      default: null,
      index: true,
    },
    productId: {
      type: Schema.Types.ObjectId,
      ref: 'Product',
      default: null,
    },
    reason: {
      type: String,
      enum: REPORT_REASONS,
      required: true,
    },
    details: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    snapshot: {
      title: { type: String, default: '' },
      subtitle: { type: String, default: '' },
      comment: { type: String, default: '' },
      authorName: { type: String, default: '' },
      previewUrl: { type: String, default: '' },
    },
    status: {
      type: String,
      enum: REPORT_STATUSES,
      default: 'open',
      index: true,
    },
    resolutionAction: {
      type: String,
      enum: [
        'none',
        'hide_review',
        'remove_content',
        'suspend_user',
        'remove_and_suspend',
        'deactivate_artist',
      ],
      default: 'none',
    },
    resolutionNote: {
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
    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

ContentReportSchema.index({ reporterId: 1, targetType: 1, targetId: 1, status: 1 });
ContentReportSchema.index({ status: 1, createdAt: -1 });

const ContentReport = mongoose.model('ContentReport', ContentReportSchema);
export default ContentReport;
