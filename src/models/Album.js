import mongoose from 'mongoose';

const { Schema } = mongoose;

const AlbumTrackSchema = new Schema(
  {
    mediaId: {
      type: Schema.Types.ObjectId,
      ref: 'Media',
      required: true,
    },
    discNumber: {
      type: Number,
      default: 1,
      min: 1,
      max: 99,
    },
    trackNumber: {
      type: Number,
      required: true,
      min: 1,
      max: 999,
    },
  },
  { _id: false }
);

const AlbumSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    artist: { type: Schema.Types.ObjectId, ref: 'Artist', required: true, index: true },
    artistName: { type: String, trim: true, default: '' },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'UserAuth', required: true, index: true },
    uploaderType: { type: String, enum: ['artist', 'admin'], required: true },
    albumType: {
      type: String,
      enum: ['album', 'ep', 'single', 'compilation'],
      default: 'album',
    },
    coverUrl: { type: String, trim: true, default: '' },
    description: { type: String, trim: true, maxlength: 3000, default: '' },
    genres: [{ type: String, trim: true }],
    releaseDate: { type: Date, default: Date.now },
    label: { type: String, trim: true, maxlength: 150, default: '' },
    copyright: { type: String, trim: true, maxlength: 250, default: '' },
    tracks: { type: [AlbumTrackSchema], default: [] },
    trackCount: { type: Number, default: 0, min: 0 },
    totalDuration: { type: Number, default: 0, min: 0 },
    isPremium: { type: Boolean, default: false },
    downloadEnabled: { type: Boolean, default: false },
    visibility: {
      type: String,
      enum: ['public', 'private', 'unlisted'],
      default: 'private',
    },
    reviewStatus: {
      type: String,
      enum: ['draft', 'pending', 'approved', 'changes_requested', 'rejected'],
      default: 'draft',
    },
    reviewRevision: { type: Number, default: 0 },
    reviewNote: { type: String, maxlength: 3000, default: '' },
    submittedAt: Date,
    reviewedAt: Date,
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'UserAuth' },
    availableFrom: Date,
    availableUntil: Date,
    scheduledPublishAt: { type: Date, default: null },
    dropAnnouncedAt: { type: Date, default: null },
    editorialPriority: { type: Number, default: 0, min: -100, max: 1000, index: true },
    isPublished: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: Date,
    relatedProductIds: [{ type: Schema.Types.ObjectId, ref: 'Product' }],
    likesCount: { type: Number, default: 0 },
    playCount: { type: Number, default: 0 },
    sharesCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

AlbumSchema.index({ reviewStatus: 1, submittedAt: -1 });
AlbumSchema.index({ artist: 1, releaseDate: -1 });
AlbumSchema.index({ uploadedBy: 1, updatedAt: -1 });
AlbumSchema.index({ isActive: 1, isPublished: 1, visibility: 1, reviewStatus: 1, releaseDate: -1, _id: -1 });

const Album = mongoose.model('Album', AlbumSchema);
export default Album;
