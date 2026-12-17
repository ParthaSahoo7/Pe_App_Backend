// const { validationResult } = require("express-validator");
// const jwt = require("jsonwebtoken");
// const { OAuth2Client } = require("google-auth-library");
// const appleSignin = require("apple-signin-auth");
// const UserAuth = require("../../models/UserAuth");
// const EmailVerificationToken = require("../../models/EmailVerificationToken");
// const PasswordResetToken = require('../../models/PasswordResetToken')
// const authService = require("./authServices");
// const {
//   successResponse,
//   errorResponse,
// } = require("../../utils/responseTemplate");
// const {
//   sendVerificationEmail,
//   sendPasswordResetEmail,
// } = require("../../utils/emailServices");
// const { sendVerificationSMS } = require("../../utils/smsServices");
// const { createRequestLogger } = require("../../utils/requestLogger");
import { validationResult } from 'express-validator';
import jwt from 'jsonwebtoken';
import { requestReset, verifyReset, completeReset } from './passwordResetService.js';
import { createOtp, publicUser, hashSecret } from '../../utils/security.js';
import { OAuth2Client } from 'google-auth-library';
import appleSignin from 'apple-signin-auth';
import {
  resolveAuthDisplayName,
  sanitizeAppleNamePart,
} from './appleProfileHelper.js';
import {
  archiveDeletedUsersForIdentity,
  resolveAvailableUsername,
} from './deletedAccountHelper.js';
import UserAuth from '../../models/UserAuth.js';
import EmailVerificationToken from '../../models/EmailVerificationToken.js';
import PasswordResetToken from '../../models/PasswordResetToken.js';
import authService from './authServices.js';
import { successResponse, errorResponse } from '../../utils/responseTemplate.js';
import {
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendWelcomeVerifiedEmail,
  sendPasswordChangedEmail,
} from '../../utils/emailServices.js';
import { sendVerificationSMS } from '../../utils/smsServices.js';
import { createRequestLogger } from '../../utils/requestLogger.js';



const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const generate6DigitToken = () => {
  return createOtp();
};

const saveEmailVerificationToken = async (userId, token) => {
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
  await EmailVerificationToken.findOneAndUpdate(
    { userId },
    { token: hashSecret(token), expiresAt, attempts: 0, isUsed: false },
    { upsert: true, new: true }
  );
};

const savePasswordVerificationToken = async (userId, otp) => {
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes from now
  await PasswordResetToken.findOneAndUpdate(
    { userId },
    { otp, expiresAt },
    { upsert: true, new: true }
  );
};


const register = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Incoming registration request");

  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      log.warn("Validation failed during registration");
      return res.status(400).json(
        errorResponse(
          {
            message:
              "We couldn’t process your registration. Please check the details you’ve entered.",
            errors: errors.array(),
          },
          400
        )
      );
    }

    const { email, password } = req.body;
    const baseUsername = email.split("@")[0].toLowerCase();

    log.debug(`Checking if email already exists: ${email}`);
    const existingUser = await UserAuth.findOne({ email, isDeleted: { $ne: true } });

    if (existingUser) {
      if (existingUser.isEmailVerified) {
        log.info(`Registration attempt with already verified email: ${email}`);
        return res.status(409).json(
          errorResponse(
            {
              message: `Looks like you've already signed up with ${email}. Go ahead and log in instead.`,
            },
            409
          )
        );
      } else {
        log.info(`Email already registered but not verified: ${email}`);
        const token = generate6DigitToken();
        await saveEmailVerificationToken(existingUser._id, token);

        sendVerificationEmail(existingUser.email, token)
          .then(() =>
            log.info(`Re-sent verification email to ${existingUser.email}`)
          )
          .catch((err) =>
            log.error(`Failed to resend verification email: ${err.message}`)
          );
        const sanitizedUser = {
          id: existingUser.id,
          username: existingUser.username,
          email: existingUser.email,
          isEmailVerified: existingUser.isEmailVerified,
          createdAt: existingUser.createdAt,
        };
        return res
          .status(200)
          .json(
            successResponse(
              sanitizedUser,
              `You're almost there! A fresh verification code has been sent to ${existingUser.email}. Please enter the code to verify your email.`
            )
          );
      }
    }

    log.debug(`Registering new user with email: ${email}`);
    await archiveDeletedUsersForIdentity(UserAuth, { email, username: baseUsername });
    const username = await resolveAvailableUsername(UserAuth, baseUsername);
    const newUser = await authService.registerUser({
      username,
      email,
      password,
    });

    const token = generate6DigitToken();
    await saveEmailVerificationToken(newUser._id, token);

    sendVerificationEmail(newUser.email, token)
      .then(() => log.info(`Verification email sent to ${newUser.email}`))
      .catch((err) =>
        log.error(`Failed to send verification email: ${err.message}`)
      );

    const sanitizedUser = {
      id: newUser.id,
      username: newUser.username,
      email: newUser.email,
      isEmailVerified: newUser.isEmailVerified,
      createdAt: newUser.createdAt,
    };

    log.info(
      `New user registered: ${sanitizedUser.username} (${sanitizedUser.email})`
    );

    return res
      .status(201)
      .json(
        successResponse(
          sanitizedUser,
          `Welcome aboard, ${sanitizedUser.username}! A verification code has been sent to ${sanitizedUser.email}. Please enter the code to activate your account.`,
          201
        )
      );
  } catch (error) {
    log.error(`Unhandled error during registration: ${error.message}`);
    return res.status(500).json(
      errorResponse(
        {
          message:
            "Oops! Something went wrong on our end. Hang tight — we’re on it.",
        },
        500
      )
    );
  }
};

const login = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Incoming login request");

  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res
        .status(400)
        .json(
          errorResponse(
            { message: "Invalid login credentials.", errors: errors.array() },
            400
          )
        );
    }

    const cleanEmail = String(req.body.email || '').trim().toLowerCase();
    const { password } = req.body;
    const user = await UserAuth.findOne({ email: cleanEmail, isDeleted: { $ne: true } });

    if (!user) {
      const deletedUser = await UserAuth.findOne({
        isDeleted: true,
        deletedOriginalEmail: cleanEmail,
      });
      if (deletedUser && (await deletedUser.matchPassword(password))) {
        return res.status(401).json(
          errorResponse(
            {
              message: 'This account was deleted. Please sign up to create a new account.',
              code: 'ACCOUNT_DELETED',
            },
            401
          )
        );
      }
      return res
        .status(401)
        .json(errorResponse({ message: 'Invalid email or password.' }, 401));
    }

    if (user.isBan || user.isDeactivated || !(await user.matchPassword(password))) {
      return res
        .status(401)
        .json(errorResponse({ message: "Invalid email or password." }, 401));
    }

    if (!user.isEmailVerified) {
      const token = generate6DigitToken();
      await saveEmailVerificationToken(user._id, token);

      sendVerificationEmail(user.email, token)
        .then(() => log.info(`Verification email re-sent to ${user.email}`))
        .catch((err) =>
          log.error(`Error resending verification email: ${err.message}`)
        );

      const sanitizedUser = {
        id: user.id,
        username: user.username,
        email: user.email,
        isEmailVerified: user.isEmailVerified,
        requiresEmailVerification: true,
        createdAt: user.createdAt,
      };
      return res
        .status(200)
        .json(
          successResponse(
            sanitizedUser,
            `You're almost there! A fresh verification code has been sent to ${user.email}. Please enter the code to verify your email.`
          )
        );
    }

    const token = jwt.sign({ userId: user._id, tokenVersion: user.tokenVersion ?? 0 }, process.env.JWT_SECRET_KEY, {
      expiresIn: "7d",
    });

    return res.status(200).json(
      successResponse(
        {
          id: user.id,
          email: user.email,
          username: user.username,
          isEmailVerified: user.isEmailVerified,
          authProvider: user.authProvider || 'email',
          hasPassword: user.hasPassword !== false,
          token,
        },
        "Login successful."
      )
    );
  } catch (error) {
    log.error(`Login error: ${error.message}`);
    return res
      .status(500)
      .json(errorResponse({ message: "Login failed. Try again later." }, 500));
  }
};

const logout = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Incoming logout request");

  try {
    await UserAuth.updateOne({ _id: req.user.userId }, { $inc: { tokenVersion: 1 } });
    log.info("User logged out");
    return res
      .status(200)
      .json(successResponse({}, "You have been logged out successfully."));
  } catch (error) {
    log.error(`Error during logout: ${error.message}`);
    return res.status(500).json(
      errorResponse(
        {
          message: "Failed to log out. Please try again.",
        },
        500
      )
    );
  }
};

const forgotPassword = async (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ message: 'Enter a valid email.' });
  try { await requestReset(req.body.email, sendPasswordResetEmail); }
  catch { createRequestLogger(req).error('Password reset delivery failed'); }
  return res.json(successResponse({}, 'If the account exists, a verification code has been sent.'));
};
const verifyForgotPasswordToken = async (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ message: 'Invalid verification code.' });
  try { return res.json(successResponse(await verifyReset(req.body.email, req.body.otp), 'Code verified.')); }
  catch (error) { return res.status(error.status || 500).json({ message: error.status ? error.message : 'Unable to verify code.' }); }
};
const resetPassword = async (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ message: 'Invalid reset token or password.' });
  try {
    await completeReset(req.body.email, req.body.resetToken, req.body.newPassword);
    void sendPasswordChangedEmail(req.body.email, {
      userName: String(req.body.email || '').split('@')[0] || 'Listener',
      email: req.body.email,
      method: 'password_reset',
    });
    return res.json(successResponse({}, 'Password updated. Please sign in.'));
  } catch (error) { return res.status(error.status || 500).json({ message: error.status ? error.message : 'Unable to reset password.' }); }
};

const sendEmailVerification = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Incoming email verification request");

  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      log.warn("Validation failed during email verification request");
      return res.status(400).json(
        errorResponse(
          {
            message: "Please provide a valid email address.",
            errors: errors.array(),
          },
          400
        )
      );
    }

    const email = String(req.body.email || '').trim().toLowerCase();
    const user = await UserAuth.findOne({ email, isDeleted: { $ne: true }, isEmailVerified: false });
    if (!user) return res.json(successResponse({}, 'If eligible, a code will be sent.'));
    const otp = createOtp(); await saveEmailVerificationToken(user._id, otp);

    await sendVerificationEmail(email, otp)
      .then(() => log.info(`Verification OTP sent to ${email}`))
      .catch((err) =>
        log.error(`Failed to send verification OTP: ${err.message}`)
      );

    return res
      .status(200)
      .json(
        successResponse(
          { userId: user._id },
          `A verification code has been sent to ${email}. Please check your inbox.`
        )
      );
  } catch (error) {
    log.error(`Error during email verification request: ${error.message}`);
    return res.status(400).json(
      errorResponse(
        {
          message:
            error.message === "Email already verified"
              ? "This email is already verified."
              : "No account found with that email address.",
        },
        400
      )
    );
  }
};

const verifyEmail = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Incoming email verification attempt");

  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      log.warn("Validation failed during email verification");
      return res.status(400).json(
        errorResponse(
          {
            message: "Invalid input for verification.",
            errors: errors.array(),
          },
          400
        )
      );
    }

    const { userId, otp } = req.body;
    const user = await UserAuth.findById(userId);
    if (!user || user.isDeleted || user.isBan || user.isDeactivated) {
      return res
        .status(404)
        .json(errorResponse({ message: "User not found." }, 404));
    }

    const tokenEntry = await EmailVerificationToken.findOneAndUpdate({ userId, isUsed: false, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } }, { new: true });
    const isExpired = tokenEntry?.expiresAt < new Date();
    if (!tokenEntry || tokenEntry.token !== hashSecret(otp) || isExpired) {
      if (isExpired) {
        await EmailVerificationToken.deleteOne({ userId });

        const newOtp = generate6DigitToken();
        await saveEmailVerificationToken(userId, newOtp);
        try {
          await sendVerificationEmail(user.email, newOtp);
        } catch (mailErr) {
          log.error(`Failed to send verification email on expiry: ${mailErr.message}`);
        }

        log.warn("Expired OTP: previous token deleted and new one sent.");
        return res.status(400).json(
          errorResponse(
            {
              message:
                "Verification code expired. A new code has been sent to your email.",
            },
            400
          )
        );
      }

      return res
        .status(400)
        .json(errorResponse({ message: "Invalid verification code." }, 400));
    }

    const consumed = await EmailVerificationToken.findOneAndDelete({ _id: tokenEntry._id, token: hashSecret(otp), expiresAt: { $gt: new Date() }, isUsed: false });
    if (!consumed) return res.status(400).json(errorResponse({message:'Invalid verification code.'},400));
    const wasVerified = Boolean(user.isEmailVerified);
    user.isEmailVerified = true;
    await user.save();
    if (!wasVerified) {
      void sendWelcomeVerifiedEmail(user.email, {
        userName: user.firstName || user.username || 'Listener',
        email: user.email,
        authProvider: 'email',
      });
    }

    const token = jwt.sign(
      { userId: user._id, role: user.role, tokenVersion: user.tokenVersion ?? 0 },
      process.env.JWT_SECRET_KEY,
      { expiresIn: "7d" }
    );

    log.info(`Email verified and user logged in: ${user.email}`);
    return res.status(200).json(
      successResponse(
        {
          id: user.id,
          email: user.email,
          username: user.username,
          isEmailVerified: user.isEmailVerified,
          authProvider: user.authProvider || 'email',
          hasPassword: user.hasPassword !== false,
          token,
        },
        "Email verified successfully. You're now logged in."
      )
    );
  } catch (error) {
    log.error(`Email verification error: ${error.message}`);
    return res.status(400).json(
      errorResponse(
        {
          message: "Failed to verify email. Please try again.",
        },
        400
      )
    );
  }
};

const sendPhoneVerification = async (req, res) => res.status(503).json(errorResponse({message:'Phone verification is not configured.'},503));
const verifyPhone = sendPhoneVerification;

const googleAuth = async (req, res) => { 
  const log = createRequestLogger(req);
  log.info("Incoming Google auth request");

  

  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      log.warn("Validation failed during Goog auth");
      return res.status(400).json(
        errorResponse(
          {
            message: "Invalid Google ID token.",
            errors: errors.array(),
          },
          400
        )
      );
    }

    const { idToken } = req.body;
    const validAudiences = [
      process.env.GOOGLE_CLIENT_ID_WEB,
      process.env.GOOGLE_CLIENT_ID_IOS,
      process.env.GOOGLE_CLIENT_ID_ANDROID,
      process.env.GOOGLE_CLIENT_ID,
    ].filter(Boolean);
    if (validAudiences.length === 0) {
      throw new Error('Google client IDs are not configured on server.');
    }
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: validAudiences,
    });

    const payload = ticket.getPayload();

    const user = await authService.googleAuth(payload);
    if (user._isNewAccount) {
      void sendWelcomeVerifiedEmail(user.email, {
        userName: user.firstName || user.username || 'Listener',
        email: user.email,
        authProvider: 'google',
      });
    }
    const token = jwt.sign(
      { userId: user._id, role: user.role, tokenVersion: user.tokenVersion ?? 0 },
      process.env.JWT_SECRET_KEY,
      { expiresIn: "7d" }
    );

    const sanitizedUser = {
      id: user.id,
      username: user.username,
      email: user.email,
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      name: resolveAuthDisplayName(user),
      phoneNumber: user.phoneNumber || '',
      role: user.role,
      authProvider: user.authProvider || 'email',
      hasPassword: user.hasPassword !== false,
    };

    log.info(`Google auth successful for: ${sanitizedUser.email}`);
    return res
      .status(200)
      .json(
        successResponse(
          { user: sanitizedUser, token },
          "Google authentication successful! Welcome!"
        )
      );
  } catch (error) {
    log.error(`Error during Google auth: ${error.message}`);
    return res.status(401).json(
      errorResponse(
        {
          message: "Google authentication failed. Please try again.",
        },
        401
      )
    );
  }
};

const appleAuth = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Incoming Apple auth request");

  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      log.warn("Validation failed during Apple auth");
      return res.status(400).json(
        errorResponse(
          {
            message: "Invalid Apple ID token.",
            errors: errors.array(),
          },
          400
        )
      );
    }

    if (!process.env.APPLE_CLIENT_ID) throw new Error('Apple sign-in is not configured.');
    const { identityToken, firstName, lastName, fullName } = req.body;
    const {
      email,
      sub: appleId,
      email_verified,
      is_private_email,
      given_name,
      family_name,
    } = await appleSignin.verifyIdToken(identityToken, {
      audience: process.env.APPLE_CLIENT_ID,
      nonce: undefined,
    });

    const reqFirstName = sanitizeAppleNamePart(firstName ?? fullName?.givenName);
    const reqLastName = sanitizeAppleNamePart(lastName ?? fullName?.familyName);

    const user = await authService.appleAuth({
      email,
      appleId,
      email_verified,
      is_private_email,
      given_name: sanitizeAppleNamePart(given_name) || reqFirstName,
      family_name: sanitizeAppleNamePart(family_name) || reqLastName,
    });
    if (user._isNewAccount) {
      void sendWelcomeVerifiedEmail(user.email, {
        userName: user.firstName || user.username || 'Listener',
        email: user.email,
        authProvider: 'apple',
      });
    }
    const token = jwt.sign(
      { userId: user._id, role: user.role, tokenVersion: user.tokenVersion ?? 0 },
      process.env.JWT_SECRET_KEY,
      { expiresIn: "7d" }
    );

    const sanitizedUser = {
      id: user.id,
      username: user.username,
      email: user.email,
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      name: resolveAuthDisplayName(user),
      phoneNumber: user.phoneNumber || '',
      role: user.role,
      authProvider: user.authProvider || 'email',
      hasPassword: user.hasPassword !== false,
    };

    log.info(`Apple auth successful for: ${sanitizedUser.email}`);
    return res
      .status(200)
      .json(
        successResponse(
          { user: sanitizedUser, token },
          "Apple authentication successful! Welcome!"
        )
      );
  } catch (error) {
    log.error(`Error during Apple auth: ${error.message}`);
    return res.status(401).json(
      errorResponse(
        {
          message: "Apple authentication failed. Please try again.",
        },
        401
      )
    );
  }
};

export default  {
  register,
  login,
  logout,
  forgotPassword,
  verifyForgotPasswordToken,
  resetPassword,
  sendEmailVerification,
  verifyEmail,
  sendPhoneVerification,
  verifyPhone,
  googleAuth,
  appleAuth,
};
