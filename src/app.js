import studioRoutes from './modules/studio/studioRoutes.js';
import pushRoutes from './modules/push/pushRoutes.js';
import experienceRoutes from './modules/experience/experienceRoutes.js';
import adminRoutes from './modules/admin/adminRoutes.js';
import albumRoutes from './modules/album/albumRoutes.js';
import storeBillingRoutes from './modules/subscription/storeBillingRoutes.js';
import playbackRoutes from './modules/media/playbackRoutes.js';
import safetyRoutes from './modules/safety/safetyRoutes.js';
import catalogProjection from './middlewares/catalogProjection.js';
import paymentController from './modules/payment/paymentControllers.js';
// src/app.js
// const express = require('express');
// const helmet = require('helmet');
// const cors = require('cors');
// const morgan = require('morgan');
// const rateLimit = require('express-rate-limit');
// const mongoose = require('mongoose')

// const authRoutes = require('./modules/auth/authRoutes');

// const mediaRoutes = require('./modules/media/mediaRoutes');
// const mediaLibraryRoutes = require('./modules/mediaLibrary/mediaLibraryRoutes');
// const artistRoutes = require('./modules/artist/artistRoutes');

// const { logger, stream } = require('./config/logger');
// const {morganMiddleware} = require('./middlewares/morgan.middleware')
// const assignLogId = require('./middlewares/assignLogId.middleware');
// const responseLogger = require('./middlewares/responseLogger.middleware');

import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import authRoutes from './modules/auth/authRoutes.js';
import mediaRoutes from './modules/media/mediaRoutes.js';
import mediaLibraryRoutes from './modules/mediaLibrary/mediaLibraryRoutes.js';
import artistRoutes from './modules/artist/artistRoutes.js';
import storeRoutes from './modules/store/storeRoutes.js';
import addressRoutes from './modules/address/addressRoutes.js';
import paymentRoutes from './modules/payment/paymentRoutes.js';
import subscriptionRoutes from './modules/subscription/subscriptionRoutes.js';
import { logger, stream as morganStream } from './config/logger.js';
import morganMiddleware from './middlewares/morgan.middleware.js';
import assignLogId from './middlewares/assignLogId.middleware.js';
import responseLogger from './middlewares/responseLogger.middleware.js';

console.log('🚀 Loading app.js');

const app = express();
app.set('trust proxy', 1);

// Security middlewares
app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  max: 1200, // limit each IP
  message: 'Too many requests, please try again later.',
});
app.use((req, res, next) => req.path.startsWith('/api/v1/store-notifications/') || req.path === '/api/v1/payment/webhook' ? next() : limiter(req, res, next));

// Signature verification requires untouched bytes.
app.post('/api/v1/payment/webhook', express.raw({ type: 'application/json', limit: '1mb' }), paymentController.handleWebhook);

// Body parser
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// HTTP request logging
app.use(morganMiddleware);
app.use(assignLogId);
app.use(responseLogger);
app.use(catalogProjection);

import radioRoutes from './modules/radio/radioRoutes.js';
import notificationRoutes from './modules/notification/notificationRoutes.js';
import profileRoutes from './modules/profile/profileRoutes.js';
import shareRoutes from './modules/share/shareRoutes.js';
import wellKnownRoutes from './modules/share/wellKnownRoutes.js';
import {
  buildPublicConfig,
  loadPlatformSettings,
} from './modules/admin/platformConfigService.js';
import { loadStoreSettings } from './modules/store/taxService.js';

// Android App Links & iOS Universal Links verification manifests
app.use('/.well-known', wellKnownRoutes);

// Public share link preview pages (Open Graph for WhatsApp / Instagram / social crawlers)
app.use('/share', shareRoutes);

// Routes
app.use('/api/v1/push',pushRoutes);
app.use('/api/v1/radio', radioRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/profile', profileRoutes);
app.use('/api/v1/experience', experienceRoutes);
app.use('/api/v1/safety', safetyRoutes);
app.use('/api/v1/studio',studioRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1', playbackRoutes);
app.use('/api/v1', storeBillingRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/media',mediaRoutes);
app.use('/api/v1/albums', albumRoutes);
app.use('/api/v1/media-library', mediaLibraryRoutes);
app.use('/api/v1/artist', artistRoutes);
app.use('/api/v1/store', storeRoutes);
app.use('/api/v1/address', addressRoutes);
app.use('/api/v1/payment', paymentRoutes);
app.use('/api/v1/subscription', subscriptionRoutes);

app.get('/api/v1/config/public', async (_req, res, next) => {
  try {
    const [platform, store] = await Promise.all([
      loadPlatformSettings(),
      loadStoreSettings(),
    ]);
    res.json({
      data: buildPublicConfig(platform, store, process.env.STRIPE_PUBLISHABLE_KEY || ''),
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/health', async (req, res) => {
  let dbStatus = 'disconnected';
  let dbMessage = 'Database is not connected.';

  switch (mongoose.connection.readyState) {
    case 0:
      dbStatus = 'disconnected';
      dbMessage = 'Database is disconnected.';
      break;
    case 1:
      dbStatus = 'connected';
      dbMessage = 'Database is connected successfully.';
      break;
    case 2:
      dbStatus = 'connecting';
      dbMessage = 'Database is currently connecting.';
      break;
    case 3:
      dbStatus = 'disconnecting';
      dbMessage = 'Database is disconnecting.';
      break;
  }

  const isHealthy = dbStatus === 'connected';

  return res.status(isHealthy ? 200 : 500).json({
    status: isHealthy ? 'OK' : 'ERROR',
    server: "PE Entertainment server is running.",
    database: dbMessage
  });
});


app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status || 500;
  res.locals.errorMessage = error.message || 'An unexpected error occurred.';
  res.locals.errorCode = error.code || 'SERVER_ERROR';
  if (status >= 500 && error.stack) {
    res.locals.errorStack = error.stack;
  }
  res.status(status).json({
    message: error.status ? error.message : 'An unexpected error occurred.',
    code: error.code || 'SERVER_ERROR',
  });
});

// 404 handler
app.use((req, res, next) => {
  res.status(404).json({
    status: 'error',
    message: 'Route not found',
  });
});


export default app;
