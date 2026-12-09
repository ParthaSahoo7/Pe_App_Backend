import os from 'node:os';
import winston from 'winston';
import mongoose from 'mongoose';
import ServerLog from '../models/ServerLog.js';

const TransportBase = winston.Transport || winston.default?.Transport;

const SENSITIVE_KEY_RE =
  /pass(word)?|secret|token|auth(orization)?|cookie|jwt|session|otp|pin|cvv|card|credit|api[-_]?key|private[-_]?key|signature|client[-_]?secret/i;

export function redactLogText(input, maxLen = 4000) {
  let str = String(input ?? '');
  if (!str) return '';

  // Strip ANSI escape codes if present
  str = str.replace(/\u001b\[[0-9;]*m/g, '');
  // Mask Bearer tokens
  str = str.replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]');
  // Mask sensitive URL query params (signed URLs, tokens, passwords)
  str = str.replace(
    /([?&](?:X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token|token|access_token|refresh_token|password|secret|code)=)[^&\s]+/gi,
    '$1[REDACTED]'
  );
  // Mask JSON-like sensitive fields inside logged body/error strings
  str = str.replace(
    /("(?:password|newPassword|currentPassword|token|resetToken|refreshToken|idToken|identityToken|secret|clientSecret|authorization|otp)"\s*:\s*)"[^"]*"/gi,
    '$1"[REDACTED]"'
  );

  if (str.length > maxLen) {
    return `${str.slice(0, maxLen - 3)}...`;
  }
  return str;
}

export function redactSensitiveData(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[TRUNCATED]';

  if (typeof value === 'string') {
    return redactLogText(value, 1200);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactLogText(value.message, 1200),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    const entries = Object.entries(value).slice(0, 30);
    for (const [key, val] of entries) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSensitiveData(val, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

const KNOWN_LEVELS = new Set(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly']);

export function normalizeLevel(rawLevel) {
  const cleaned = String(rawLevel || 'info')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .trim()
    .toLowerCase();
  return KNOWN_LEVELS.has(cleaned) ? cleaned : 'info';
}

export function extractLogEntry(info = {}, { instanceId = '' } = {}) {
  const {
    level,
    message,
    stack,
    timestamp,
    logId,
    requestId,
    userId,
    method,
    path,
    status,
    durationMs,
    service,
    ...rest
  } = info || {};

  // Exclude Symbol metadata keys injected internally by winston/logform
  const plainMeta = {};
  for (const [k, v] of Object.entries(rest)) {
    if (k === 'splat' || v === undefined) continue;
    plainMeta[k] = v;
  }

  let parsedMethod = method ? String(method).toUpperCase().slice(0, 16) : '';
  let parsedPath = path ? redactLogText(path, 500) : '';
  let parsedStatus = Number.isFinite(Number(status)) ? Number(status) : null;
  let parsedDurationMs = Number.isFinite(Number(durationMs)) ? Number(durationMs) : null;
  let parsedRequestId = requestId || logId ? String(requestId || logId).slice(0, 128) : '';
  let parsedUserId = userId ? String(userId).slice(0, 128) : '';

  const rawMessage = typeof message === 'string' ? message : JSON.stringify(redactSensitiveData(message));

  // Parse structured tokens if entry came from morgan HTTP stream
  if (!parsedMethod && rawMessage) {
    const morganMatch = rawMessage.match(
      /^(\S+)\s+(\S+)\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\s+(\S+)\s+(\d{3})\s+([0-9.-]+)\s*ms\b/i
    );
    if (morganMatch) {
      if (!parsedRequestId && morganMatch[1] !== '-') parsedRequestId = morganMatch[1];
      if (!parsedUserId && morganMatch[2] !== 'guest') parsedUserId = morganMatch[2];
      parsedMethod = morganMatch[3].toUpperCase();
      parsedPath = redactLogText(morganMatch[4], 500);
      parsedStatus = Number(morganMatch[5]);
      const dur = Number(morganMatch[6]);
      if (Number.isFinite(dur)) parsedDurationMs = dur;
    }
  }

  const redactedMeta = Object.keys(plainMeta).length > 0 ? redactSensitiveData(plainMeta) : undefined;
  const parsedTime = timestamp ? new Date(timestamp) : new Date();

  return {
    level: normalizeLevel(level),
    message: redactLogText(rawMessage || '(empty log message)', 4000),
    stack: stack ? redactLogText(stack, 8000) : '',
    requestId: parsedRequestId,
    userId: parsedUserId,
    method: parsedMethod,
    path: parsedPath,
    status: parsedStatus,
    durationMs: parsedDurationMs,
    service: service || 'pe_backend',
    instanceId: instanceId || process.env.HOSTNAME || os.hostname() || `pid-${process.pid}`,
    meta: redactedMeta,
    timestamp: Number.isNaN(parsedTime.getTime()) ? new Date() : parsedTime,
  };
}

export class MongoServerLogTransport extends TransportBase {
  constructor(opts = {}) {
    super(opts);
    this.name = 'mongoServerLog';
    this.maxBufferSize = Math.max(50, Number(opts.maxBufferSize) || 1000);
    this.batchSize = Math.max(1, Number(opts.batchSize) || 40);
    this.flushIntervalMs = Math.max(250, Number(opts.flushIntervalMs) || 1000);
    this.instanceId =
      opts.instanceId || process.env.HOSTNAME || os.hostname() || `pid-${process.pid}`;
    this.buffer = [];
    this.isFlushing = false;
    this.timer = null;

    if (opts.autoFlush !== false) {
      this.timer = setInterval(() => {
        void this.flush();
      }, this.flushIntervalMs);
      if (typeof this.timer.unref === 'function') {
        this.timer.unref();
      }
    }
  }

  log(info, callback) {
    setImmediate(() => this.emit('logged', info));
    try {
      const entry = extractLogEntry(info, { instanceId: this.instanceId });
      if (this.buffer.length >= this.maxBufferSize) {
        this.buffer.shift();
      }
      this.buffer.push(entry);
      if (this.buffer.length >= this.batchSize) {
        void this.flush();
      }
    } catch {
      // Never allow transport formatting to crash application code
    }
    if (typeof callback === 'function') {
      callback(null, true);
    }
  }

  getBufferLength() {
    return this.buffer.length;
  }

  async flush() {
    if (this.isFlushing || this.buffer.length === 0) return 0;
    if (mongoose.connection?.readyState !== 1) return 0;

    this.isFlushing = true;
    const batch = this.buffer.splice(0, this.batchSize);
    try {
      await ServerLog.insertMany(batch, { ordered: false });
      return batch.length;
    } catch {
      // Drop cleanly on transient write errors to prevent infinite retry memory buildup
      return 0;
    } finally {
      this.isFlushing = false;
      if (this.buffer.length >= this.batchSize) {
        setImmediate(() => {
          void this.flush();
        });
      }
    }
  }

  close() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export default MongoServerLogTransport;
