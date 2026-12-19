// const mongoose = require('mongoose');
// const { Schema } = mongoose;
import mongoose from 'mongoose';
import { emitToAdmins } from '../realtime/socketServer.js';
const { Schema } = mongoose;

const MediaSchema = new Schema({
  reviewStatus:{type:String,enum:['draft','pending','approved','changes_requested','rejected'],default:'draft'},
  reviewRevision:{type:Number,default:0},reviewNote:{type:String,maxlength:3000},submittedAt:Date,reviewedAt:Date,
  reviewedBy:{type:Schema.Types.ObjectId,ref:'UserAuth'},

  relatedMediaIds: [{ type: Schema.Types.ObjectId, ref: 'Media' }],
  relatedProductIds: [{ type: Schema.Types.ObjectId, ref: 'Product' }],
  downloadRenditions: [{ quality: {type:String,enum:['small','standard','high']}, label:String, key:String, mimeType:String, bytes:Number, height:Number }],
  streamTiers: [{ height: Number }],
  downloadS3Key: String,
  downloadMimeType: { type: String, enum: ['audio/mp4', 'audio/mpeg', 'video/mp4'] },
  downloadBytes: Number,
  downloadEnabled: { type: Boolean, default: false },
  availableFrom: Date,
  availableUntil: Date,
  scheduledPublishAt: { type: Date, default: null },
  dropAnnouncedAt: { type: Date, default: null },
  editorialPriority: { type: Number, default: 0, min: -100, max: 1000, index: true },
  lyrics: { language: String, text: String, lines: [{ time: Number, text: String }] },
  artist: { type: Schema.Types.ObjectId, ref: 'Artist' },
  artistName: { type: String },
  albumId: { type: Schema.Types.ObjectId, ref: 'Album', index: true },
  albumTitle: { type: String, trim: true },
  discNumber: { type: Number, default: 1, min: 1 },
  trackNumber: { type: Number, default: 1, min: 1 },
  title: { type: String, required: true },
  description: { type: String },
  type: {
    type: String,
    enum: ['movie', 'music', 'podcast'],
    required: true,
  },
  thumbnailUrl: { type: String },
  mediaUrl: { type: String },
  s3KeyOriginal: { type: String },
  uploadId: { type: String }, // Added for multipart upload
  duration: { type: Number },
  uploadedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'UserAuth',
    required: true,
    index: true,
  },
  uploaderType: {
    type: String,
    enum: ['artist', 'admin'],
    required: true,
  },
  genres: [{ type: String }],
  tags: [{ type: String }],
  releaseDate: { type: Date },
  language: { type: String },
  ageRating: { type: String },
  isActive: { type: Boolean, default: true },
  visibility: {
    type: String,
    enum: ['public', 'private', 'unlisted'],
    default: 'private',
  },
  isPublished: { type: Boolean, default: false },
  isPremium: { type: Boolean, default: false },
  transcodingStatus: {
    type: String,
    enum: ['pending', 'processing', 'completed', 'failed'],
    default: 'pending',
  },
  mediaConvertJobId: { type: String },
  captionsUrl: { type: String },
  isDeleted: { type: Boolean, default: false, index: true },
  deletedAt: { type: Date },
  views: { type: Number, default: 0 },
  likeCount: { type: Number, default: 0 },
  dislikeCount: { type: Number, default: 0 },
  sharesCount: { type: Number, default: 0 },
}, { timestamps: true });

MediaSchema.index({reviewStatus:1,submittedAt:-1});

// Index for efficient querying by uploadedBy and visibility
MediaSchema.index({ uploadedBy: 1, visibility: 1 });

MediaSchema.index({ isActive: 1, isPublished: 1, visibility: 1, transcodingStatus: 1, releaseDate: -1, _id: -1 });

MediaSchema.pre('save', function flagTranscodeEvent(next) {
  if (!this.isNew && this.isModified('transcodingStatus')) {
    this.$locals.emitTranscodeUpdate = true;
  }
  next();
});

MediaSchema.post('save', function emitTranscodeEvent(doc) {
  if (!doc?.$locals?.emitTranscodeUpdate) return;
  emitToAdmins('media:transcode', {
    mediaId: String(doc._id),
    transcodingStatus: doc.transcodingStatus,
    timestamp: Date.now(),
  });
});

const Media = mongoose.model('Media', MediaSchema);
export default Media; // ✅ Use ESM export