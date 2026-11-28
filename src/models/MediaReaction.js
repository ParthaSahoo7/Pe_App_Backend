import mongoose from 'mongoose';

const { Schema } = mongoose;

const MediaReactionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'UserAuth', required: true, index: true },
    mediaId: { type: Schema.Types.ObjectId, ref: 'Media', required: true, index: true },
    value: { type: String, enum: ['like', 'dislike'], required: true },
  },
  { timestamps: true }
);

MediaReactionSchema.index({ userId: 1, mediaId: 1 }, { unique: true });

const MediaReaction = mongoose.model('MediaReaction', MediaReactionSchema);
export default MediaReaction;
