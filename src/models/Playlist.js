// const mongoose = require('mongoose');
// const { Schema } = mongoose;
import mongoose from 'mongoose';
const { Schema } = mongoose;

// playlist can be created by admin user and artist as well
// but only the user who created the playlist can modify it
// playlist can be public, private or unlisted
// public playlists can be accessed by anyone
// private playlists can only be accessed by the user who created it
// unlisted playlists can be accessed by anyone with the link but not listed publicly
// playlists can contain media items, which can be songs, albums, or artists
// playlists can be updated, deleted, and media items can be added or removed
// playlists can be searched by name, description, and visibility
// playlists can be sorted by name, date created, and visibility

const PlaylistSchema = new Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    maxlength: 100,
  },
  createdBy: {
    type: Schema.Types.ObjectId,
    ref: 'UserAuth',
    required: true,
  },
  thumbnailUrl: {
    type: String,
    default: '',
  },
  creatorType: {
    type: String,
    enum: ['user', 'admin', 'artist'],
    required: true,
  },
  description: {
    type: String,
    maxlength: 2000,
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
  isFeatured: {
    type: Boolean,
    default: false,
    index: true,
  },
  editorialPriority: {
    type: Number,
    default: 0,
    min: -100,
    max: 1000,
    index: true,
  },
}, { timestamps: true });

// Index for efficient querying by user and visibility
PlaylistSchema.index({ createdBy: 1, isActive: 1, createdAt: -1 });

const Playlist = mongoose.model('Playlist', PlaylistSchema);
export default Playlist; // ✅ Use ESM export