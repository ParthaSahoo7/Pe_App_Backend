import mongoose from 'mongoose';

const { Schema } = mongoose;

const UserBlockSchema = new Schema(
  {
    blockerId: {
      type: Schema.Types.ObjectId,
      ref: 'UserAuth',
      required: true,
      index: true,
    },
    targetKind: {
      type: String,
      enum: ['user', 'artist'],
      required: true,
    },
    blockedUserId: {
      type: Schema.Types.ObjectId,
      ref: 'UserAuth',
      default: null,
      index: true,
    },
    blockedArtistId: {
      type: Schema.Types.ObjectId,
      ref: 'Artist',
      default: null,
      index: true,
    },
    reason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    snapshot: {
      name: { type: String, default: '' },
      avatarUrl: { type: String, default: '' },
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  { timestamps: true }
);

UserBlockSchema.index(
  { blockerId: 1, blockedUserId: 1 },
  {
    unique: true,
    partialFilterExpression: { blockedUserId: { $type: 'objectId' } },
  }
);
UserBlockSchema.index(
  { blockerId: 1, blockedArtistId: 1 },
  {
    unique: true,
    partialFilterExpression: { blockedArtistId: { $type: 'objectId' } },
  }
);

const UserBlock = mongoose.model('UserBlock', UserBlockSchema);
export default UserBlock;
