import dotenv from 'dotenv';
dotenv.config();

import app from './app.js';
 import { logger } from './config/logger.js';
 import connectDB from './config/db.js';
console.log('🚀 Connecting to database...');

 const PORT = process.env.PORT || 3000;
 console.log(`🚀 Starting server on port ${PORT}`);

const startServer = async () => {
  if (!process.env.JWT_SECRET_KEY || process.env.JWT_SECRET_KEY.length < 32) throw new Error('JWT_SECRET_KEY must contain at least 32 characters');
  console.log('Starting server...');
  logger.info('Starting server initialization...');

  try {
    logger.info('Connecting to database...');
    await connectDB();
    logger.info('Database connected successfully.');
  } catch (dbError) {
    logger.error('❌ Failed to connect to database:', dbError);
    console.error('❌ Failed to connect to database:', dbError);
    process.exit(1); // Exit early since DB is critical
  }

  try {
    const http = await import('http');
    const { initSocketServer } = await import('./realtime/socketServer.js');
    const httpServer = http.default.createServer(app);
    initSocketServer(httpServer);

    httpServer.listen(PORT, () => {
      logger.info(`✅ Server running on http://localhost:${PORT}`);
      console.log(`✅ Server running on http://localhost:${PORT}`);

      // Kick one-time startup check for any in-flight MediaConvert jobs; goes idle when empty
      import('./modules/media/ingestScheduler.js')
        .then(({ scheduleIngestCheck }) => scheduleIngestCheck({ delayMs: 5000 }))
        .catch(() => {});

      // Event-driven push scheduler: wakes only when a queued/scheduled push is due
      import('./modules/push/pushScheduler.js')
        .then(({ triggerPushScheduler }) => triggerPushScheduler())
        .catch(() => {});

      // Daily sweep to scrub PII from soft-deleted accounts past their 30-day retention window
      import('./modules/auth/deletedAccountPurgeJob.js')
        .then(({ scheduleDeletedAccountPurge }) => scheduleDeletedAccountPurge())
        .catch(() => {});

      // Background ops schedulers (unpaid order expiry, IAP sync, scheduled drops)
      import('./modules/admin/opsScheduler.js')
        .then(({ startOpsScheduler }) => startOpsScheduler())
        .catch(() => {});
    });
  } catch (serverError) {
    logger.error('❌ Failed to start server:', serverError);
    console.error('❌ Failed to start server:', serverError);
    process.exit(1);
  }
};

startServer().catch((e) => {
  logger.error('Uncaught error during server start:', e);
  console.error('Uncaught error during server start:', e);
  process.exit(1);
});

