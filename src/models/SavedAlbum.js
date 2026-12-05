import mongoose from 'mongoose';

const { Schema } = mongoose;

const SavedAlbumSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'UserAuth',
      required: true,
      index: true,
    },
    albumId: {
      type: Schema.Types.ObjectId,
      ref: 'Album',
      required: true,
      index: true,
    },
  },
  { timestamps: true }
);

SavedAlbumSchema.index({ userId: 1, albumId: 1 }, { unique: true });

const SavedAlbum = mongoose.model('SavedAlbum', SavedAlbumSchema);
export default SavedAlbum;
