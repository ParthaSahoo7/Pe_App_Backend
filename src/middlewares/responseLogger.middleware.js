import { logger } from '../config/logger.js';
export default function responseLogger(req, res, next) {
  const started = Date.now();
  res.on('finish', () => logger.info('HTTP request', { method: req.method, path: req.path,
    status: res.statusCode, durationMs: Date.now() - started, requestId: req.logId }));
  next();
}
