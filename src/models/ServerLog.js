import mongoose from 'mongoose';
import { emitToAdmins } from '../realtime/socketServer.js';

const DEFAULT_LOG_RETENTION_SECONDS = 14 * 24 * 60 * 60; // 14 days

const serverLogSchema = new mongoose.Schema(
  {
    level: {
      type: String,
      enum: ['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'],
      required: true,
      index: true,
    },
    message: {
      type: String,
      required: true,
      maxlength: 4000,
    },
    stack: {
      type: String,
      default: '',
      maxlength: 8000,
    },
    requestId: {
      type: String,
      default: '',
      index: true,
    },
    userId: {
      type: String,
      default: '',
    },
    method: {
      type: String,
      default: '',
    },
    path: {
      type: String,
      default: '',
    },
    status: {
      type: Number,
      default: null,
      index: true,
    },
    durationMs: {
      type: Number,
      default: null,
    },
    service: {
      type: String,
      default: 'pe_backend',
    },
    instanceId: {
      type: String,
      default: '',
    },
    meta: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined,
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: false,
    versionKey: false,
  }
);

serverLogSchema.index({ timestamp: -1 });
serverLogSchema.index({ level: 1, timestamp: -1 });
serverLogSchema.index({ status: 1, timestamp: -1 });
serverLogSchema.index(
  { timestamp: 1 },
  { expireAfterSeconds: DEFAULT_LOG_RETENTION_SECONDS }
);

serverLogSchema.post('insertMany', function emitAdminLogsAppend(docs) {
  if (!Array.isArray(docs) || docs.length === 0) return;
  const lastDoc = docs[docs.length - 1];
  emitToAdmins('logs:append', {
    count: docs.length,
    latestLevel: lastDoc?.level || 'info',
    timestamp: Date.now(),
  });
});

const ServerLog = mongoose.models.ServerLog || mongoose.model('ServerLog', serverLogSchema);
export default ServerLog;
