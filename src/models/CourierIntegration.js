import mongoose from 'mongoose';

const CourierIntegrationSchema = new mongoose.Schema(
  {
    providerKey: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    displayName: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    isBuiltIn: { type: Boolean, default: false },
    isEnabled: { type: Boolean, default: false },
    isDefault: { type: Boolean, default: false },
    mode: {
      type: String,
      enum: ['sandbox', 'live'],
      default: 'sandbox',
    },
    config: {
      endpointUrl: { type: String, default: '' },
      authHeaderName: { type: String, default: 'Authorization' },
      authPrefix: { type: String, default: 'Bearer' },
      trackingUrlTemplate: { type: String, default: '' },
      defaultCarrier: { type: String, default: '' },
      accountNumber: { type: String, default: '' },
    },
    credentials: {
      apiKey: { type: String, default: '' },
      apiSecret: { type: String, default: '' },
      webhookSecret: { type: String, default: '' },
    },
    lastTestedAt: Date,
    lastTestStatus: {
      type: String,
      enum: ['untested', 'ok', 'failed'],
      default: 'untested',
    },
    lastTestMessage: { type: String, default: '' },
  },
  { timestamps: true }
);

export default mongoose.model('CourierIntegration', CourierIntegrationSchema);
