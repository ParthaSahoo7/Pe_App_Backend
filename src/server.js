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
    app.listen(PORT, () => {
      logger.info(`✅ Server running on http://localhost:${PORT}`);
      console.log(`✅ Server running on http://localhost:${PORT}`);

      // Background reconciler for AWS MediaConvert transcoding jobs
      const INGEST_POLL_INTERVAL_MS = 30000; // 30 seconds
      setInterval(async () => {
        try {
          const { reconcileIngest } = await import('./modules/media/ingestService.js');
          await reconcileIngest();
        } catch {
          // Silent catch for transient errors
        }
      }, INGEST_POLL_INTERVAL_MS);

      // Background push delivery & scheduled broadcast worker
      const PUSH_POLL_INTERVAL_MS = 15000; // 15 seconds
      let pushTickRunning = false;
      setInterval(async () => {
        if (process.env.PUSH_ENABLED !== 'true' || pushTickRunning) return;
        pushTickRunning = true;
        try {
          const { deliverPushes } = await import('./modules/push/pushService.js');
          await deliverPushes();
        } catch {
          // Silent catch for transient push provider errors
        } finally {
          pushTickRunning = false;
        }
      }, PUSH_POLL_INTERVAL_MS);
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

