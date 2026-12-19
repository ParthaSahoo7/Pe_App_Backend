import mongoose from 'mongoose';

const PlatformSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'default',
    },
    // App Operations & Maintenance
    maintenanceMode: { type: Boolean, default: false },
    maintenanceTitle: {
      type: String,
      default: 'Scheduled Maintenance',
      trim: true,
      maxlength: 120,
    },
    maintenanceMessage: {
      type: String,
      default:
        'Music Collision Radio is performing scheduled upgrades. We will be right back shortly.',
      trim: true,
      maxlength: 500,
    },
    maintenanceEta: { type: String, default: '', trim: true, maxlength: 120 },

    // App Version Gates
    minAndroidVersion: { type: String, default: '1.0.0', trim: true },
    latestAndroidVersion: { type: String, default: '1.0.0', trim: true },
    androidStoreUrl: { type: String, default: '', trim: true },
    minIosVersion: { type: String, default: '1.0.0', trim: true },
    latestIosVersion: { type: String, default: '1.0.0', trim: true },
    iosStoreUrl: { type: String, default: '', trim: true },
    forceUpdate: { type: Boolean, default: false },

    // Live Feature Flags
    features: {
      merchStore: { type: Boolean, default: true },
      liveRadio: { type: Boolean, default: true },
      creatorStudio: { type: Boolean, default: true },
      subscriptions: { type: Boolean, default: true },
      shareLinks: { type: Boolean, default: true },
    },

    // Legal, Support & Brand Identity
    legal: {
      brandName: { type: String, default: 'Music Collision Radio', trim: true },
      operatorName: { type: String, default: 'Music Collision Entertainment LLC', trim: true },
      supportEmail: { type: String, default: 'jamezbrooks@gmail.com', trim: true },
      legalEmail: { type: String, default: 'legal@musiccollisionradio.com', trim: true },
      privacyEmail: { type: String, default: 'privacy@musiccollisionradio.com', trim: true },
      businessAddress: { type: String, default: 'Washington, DC, USA', trim: true },
      copyrightAgent: {
        type: String,
        default: 'DMCA Copyright Agent — Music Collision Radio',
        trim: true,
      },
      websiteUrl: { type: String, default: 'https://www.musiccollisionradio.com', trim: true },
      termsUrl: { type: String, default: '', trim: true },
      privacyUrl: { type: String, default: '', trim: true },
      refundPolicySummary: {
        type: String,
        default:
          'Unshipped merchandise orders can be cancelled according to checkout policy; defective or damaged items qualify for replacement or refund within 14 days of delivery.',
        trim: true,
      },
      instagramUrl: { type: String, default: '', trim: true },
      youtubeUrl: { type: String, default: '', trim: true },
      tiktokUrl: { type: String, default: '', trim: true },
    },

    // Content, Radio & Broadcast Policies
    mediaAutoApprove: { type: Boolean, default: false },
    maxUploadSizeMb: { type: Number, default: 500, min: 10, max: 5120 },
    allowedGenres: {
      type: [String],
      default: ['Go-Go', 'Hip-Hop', 'R&B', 'Pop', 'Soul', 'Podcast', 'Instrumental', 'Afrobeats'],
    },
    homeSectionOrder: {
      type: [String],
      default: [
        'continueWatching',
        'radio',
        'trending',
        'newlyAdded',
        'music',
        'movies',
        'podcasts',
        'playlists',
        'artists',
      ],
    },
    hiddenHomeSections: { type: [String], default: [] },
    radioFallbackStreamUrl: { type: String, default: '', trim: true },
    broadcastQuietHours: {
      enabled: { type: Boolean, default: false },
      startHourUtc: { type: Number, default: 23, min: 0, max: 23 },
      endHourUtc: { type: Number, default: 7, min: 0, max: 23 },
      maxDailyPromos: { type: Number, default: 3, min: 1, max: 25 },
    },

    // Creator Revenue Split Configuration
    creatorRevenueSplit: {
      enabled: { type: Boolean, default: false },
      streamArtistSharePercent: { type: Number, default: 70, min: 0, max: 100 },
      merchArtistSharePercent: { type: Number, default: 80, min: 0, max: 100 },
      minimumPayoutUsd: { type: Number, default: 50, min: 0, max: 10000 },
    },

    // Real-Time Ops Alerts & Daily Executive Digest
    opsAlerts: {
      enabled: { type: Boolean, default: false },
      webhookUrl: { type: String, default: '', trim: true },
      alertEmail: { type: String, default: '', trim: true },
      notifyOnReport: { type: Boolean, default: true },
      notifyOnTranscodeFail: { type: Boolean, default: true },
      notifyOnOutOfStock: { type: Boolean, default: true },
      dailyDigestEnabled: { type: Boolean, default: false },
      dailyDigestHourUtc: { type: Number, default: 14, min: 0, max: 23 },
      lastDigestDate: { type: String, default: '' },
    },
  },
  { timestamps: true }
);

export default mongoose.model('PlatformSettings', PlatformSettingsSchema);
