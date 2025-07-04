const mongoose = require('mongoose');
const { Schema } = mongoose;

const PlaylistSchema = new Schema({
  userId: {
    type: Schema.Types.ObjectId,
    ref: 'UserAuth',
    required: true,
    index: true,
  },
  name: {
    type: String,
    required: true,
    trim: true,
  },
  description: {
    type: String,
    trim: true,
  },
  visibility: {
    type: String,
    enum: ['public', 'private', 'unlisted'],
    default: 'private',
  },
  mediaItems: [{
    type: Schema.Types.ObjectId,
    ref: 'Media',
  }],
  isActive: {
    type: Boolean,
    default: true,
  },
}, { timestamps: true });

// Index for efficient querying by user and visibility
PlaylistSchema.index({ userId: 1, visibility: 1 });

module.exports = mongoose.model('Playlist', PlaylistSchema);