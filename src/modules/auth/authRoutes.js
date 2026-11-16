// const express = require('express');
// const { check } = require('express-validator');
// const authController = require('./authControllers');
// const authorizeUser = require('../../middlewares/authorizeUser')
import express from 'express';
import rateLimit from 'express-rate-limit';
import { check } from 'express-validator';
import authController from './authControllers.js';
import authorizeUser from '../../middlewares/authorizeUser.js';  


const router = express.Router();
router.use(rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }));
router.get('/me', authorizeUser, async (req, res, next) => {
  try {
    const { default: User } = await import('../../models/UserAuth.js');
    const { publicUser } = await import('../../utils/security.js');
    res.json({ data: publicUser(await User.findById(req.user.userId)) });
  } catch (e) { next(e); }
});

router.post(
  '/register',
  [
    check('email', 'Valid email is required').isEmail().trim().toLowerCase(),
    check('password', 'Password must be at least 6 characters').isLength({ min: 6 }),
  ],
  authController.register
);

router.post(
  '/login',
  [
    check('email', 'Valid email is required').isEmail().trim().toLowerCase(),
    check('password', 'Password is required').notEmpty(),
  ],
  authController.login
);

router.post('/logout', authorizeUser, authController.logout);

router.post(
  '/forgot-password',
  [check('email', 'Valid email is required').isEmail().trim().toLowerCase()],
  authController.forgotPassword
);

router.post(
  '/verify-forgot-password-token',
  check('email', 'Email is required').isEmail().trim().toLowerCase(),
  check('otp', 'OTP is required').notEmpty(),
  authController.verifyForgotPasswordToken
)

router.post(
  '/reset-password',
  [
    check('email', 'email is required').isEmail().trim().toLowerCase(),
    check('newPassword', 'Use 8-128 characters').isLength({ min: 8, max: 128 }),
    check('resetToken').isHexadecimal().isLength({ min: 64, max: 64 }),
  ],
  
  authController.resetPassword
);

router.post(
  '/send-otp-email',
  [check('email', 'Valid email is required').isEmail().trim().toLowerCase()],
  authController.sendEmailVerification
);

router.post(
  '/verify-email',
  [
    check('userId', 'Valid userId is required').notEmpty(),
    check('otp', 'OTP is required').notEmpty(),
  ],
  authController.verifyEmail
);

router.post(
  '/send-otp-phone',
  [
    check('countryCode', 'Country code is required').notEmpty(),
    check('phoneNumber', 'Phone number is required').notEmpty(),
  ],
  authController.sendPhoneVerification
);

router.post(
  '/verify-phone',
  [
    check('countryCode', 'Country code is required').notEmpty(),
    check('phoneNumber', 'Phone number is required').notEmpty(),
    check('otp', 'OTP is required').notEmpty(),
  ],
  authController.verifyPhone
);

router.post(
  '/oauth/google',
  [check('idToken', 'Google ID token is required').notEmpty()],
  authController.googleAuth
);

router.post(
  '/oauth/apple',
  [check('identityToken', 'Apple ID token is required').notEmpty()],
  authController.appleAuth
);



export default router;
