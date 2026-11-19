import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAuth', required: true, index: true },
    action: { type: String, required: true, index: true },
    target: { type: String, required: true },
    targetType: { type: String, index: true },
    targetTitle: { type: String },
    fields: [String],
    ip: { type: String },
    userAgent: { type: String },
    details: mongoose.Schema.Types.Mixed,
  },
  { timestamps: true }
);

schema.index({ createdAt: -1 });
schema.index({ action: 1, createdAt: -1 });
schema.index({ targetType: 1, createdAt: -1 });
schema.index({ actor: 1, createdAt: -1 });

export default mongoose.model('AuditEvent', schema);

