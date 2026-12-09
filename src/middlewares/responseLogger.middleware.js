import http from 'node:http';
import { logger } from '../config/logger.js';
import { redactSensitiveData } from '../utils/winstonMongoTransport.js';

export default function responseLogger(req, res, next) {
  const rawOriginalUrl = req.originalUrl || req.url || req.path || '/';
  if (rawOriginalUrl === '/health' || rawOriginalUrl === '/api/health' || rawOriginalUrl.startsWith('/api/v1/admin/logs')) {
    return next();
  }

  const started = Date.now();
  res.on('finish', () => {
    const durationMs = Date.now() - started;
    const status = res.statusCode;
    const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
    const fullPath = rawOriginalUrl.split('?')[0] || '/';
    const statusText = http.STATUS_CODES[status] || '';
    const errMsg = res.locals?.errorMessage;

    const descriptiveMessage = errMsg
      ? `${req.method} ${fullPath} -> ${status} (${errMsg}) [${durationMs}ms]`
      : `${req.method} ${fullPath} -> ${status}${statusText ? ` ${statusText}` : ''} [${durationMs}ms]`;

    const hasQuery = req.query && Object.keys(req.query).length > 0;
    const hasBody =
      ['POST', 'PUT', 'PATCH'].includes(req.method) &&
      req.body &&
      typeof req.body === 'object' &&
      !Buffer.isBuffer(req.body) &&
      Object.keys(req.body).length > 0;

    const clientIp =
      req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
      req.socket?.remoteAddress ||
      req.ip ||
      '';

    logger[level](descriptiveMessage, {
      method: req.method,
      path: fullPath,
      status,
      durationMs,
      requestId: req.logId,
      ...(req.user?.userId ? { userId: String(req.user.userId) } : {}),
      ...(res.locals?.errorStack ? { stack: res.locals.errorStack } : {}),
      ...(errMsg ? { errorMessage: errMsg } : {}),
      ...(res.locals?.errorCode ? { errorCode: res.locals.errorCode } : {}),
      ...(hasQuery ? { query: redactSensitiveData(req.query) } : {}),
      ...(hasBody ? { body: redactSensitiveData(req.body) } : {}),
      ...(clientIp ? { ip: clientIp } : {}),
      ...(req.headers['user-agent'] ? { userAgent: String(req.headers['user-agent']).slice(0, 180) } : {}),
    });
  });
  next();
}
