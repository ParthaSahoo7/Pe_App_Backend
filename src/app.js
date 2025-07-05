// src/app.js
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./modules/auth/authRoutes');
const { logger, stream } = require('./config/logger');
const {morganMiddleware} = require('./middlewares/morgan.middleware')

const app = express();

// Security middlewares
app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  max: 100, // limit each IP
  message: 'Too many requests, please try again later.',
});
app.use(limiter);

// Body parser
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// HTTP request logging
app.use(morganMiddleware);

// Routes
app.use('/api/v1/auth', authRoutes);

app.get('/health',(req,res)=>{
  return res.status(200).json({
    message:"Hii, I'm PE Entertainment server"
  })
})

// 404 handler
app.use((req, res, next) => {
  res.status(404).json({
    status: 'error',
    message: 'Route not found',
  });
});


module.exports = app;
