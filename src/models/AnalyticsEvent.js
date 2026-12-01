import mongoose from 'mongoose';

const { Schema } = mongoose;

const AnalyticsEventSchema = new Schema(
  {
    eventType: {
      type: String,
      enum: [
        'play_start',
        'view_qualified',
        'watch_time',
        'play_complete',
        'download',
        'share',
        'like',
        'dislike',
        'favourite',
        'radio_tune',
        'radio_heartbeat',
      ],
      required: true,
      index: true,
    },
    userId: { type: Schema.Types.ObjectId, ref: 'UserAuth', index: true },
    mediaId: { type: Schema.Types.ObjectId, ref: 'Media', index: true },
    artistId: { type: Schema.Types.ObjectId, ref: 'Artist', index: true },
    stationId: { type: Schema.Types.ObjectId, ref: 'RadioStation', index: true },
    mediaType: { type: String, enum: ['music', 'movie', 'podcast'] },
    seconds: { type: Number, default: 0, min: 0 },
    quality: { type: String },
    source: { type: String, default: 'stream' },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

AnalyticsEventSchema.index({ createdAt: -1, eventType: 1 });
AnalyticsEventSchema.index({ mediaId: 1, eventType: 1, createdAt: -1 });
AnalyticsEventSchema.index({ artistId: 1, eventType: 1, createdAt: -1 });
AnalyticsEventSchema.index({ stationId: 1, eventType: 1, createdAt: -1 });
AnalyticsEventSchema.index({ userId: 1, mediaId: 1, eventType: 1, createdAt: -1 });

const AnalyticsEvent = mongoose.model('AnalyticsEvent', AnalyticsEventSchema);
export default AnalyticsEvent;
