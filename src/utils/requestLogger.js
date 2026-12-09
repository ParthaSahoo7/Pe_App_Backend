import { logger } from '../config/logger.js';
export const createRequestLogger = (req = {}) => Object.fromEntries(
  ['info', 'warn', 'error', 'debug'].map(level => [level, message => logger[level](String(message), { requestId: req.logId })])
);

