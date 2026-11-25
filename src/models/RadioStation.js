import mongoose from 'mongoose';

const { Schema } = mongoose;

const RadioStationSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    tagline: {
      type: String,
      default: '',
      trim: true,
    },
    genre: {
      type: String,
      default: 'pop',
      trim: true,
    },
    color: {
      type: String,
      default: '#FF725E',
      trim: true,
    },
    badge: {
      type: String,
      default: 'LIVE',
      trim: true,
    },
    listeners: {
      type: String,
      default: '12.4k',
      trim: true,
    },
    streamUrl: {
      type: String,
      default: '',
      trim: true,
    },
    coverImage: {
      type: String,
      default: '',
      trim: true,
    },
    playlistId: {
      type: Schema.Types.ObjectId,
      ref: 'Playlist',
    },
    curatedMediaIds: [
      {
        type: Schema.Types.ObjectId,
        ref: 'Media',
      },
    ],
    isActive: {
      type: Boolean,
      default: true,
    },
    order: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

RadioStationSchema.index({ isActive: 1, order: 1 });

const RadioStation = mongoose.model('RadioStation', RadioStationSchema);

export default RadioStation;
