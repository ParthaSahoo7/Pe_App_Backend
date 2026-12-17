import { createOpaqueToken, httpError } from '../../utils/security.js';
// const UserAuth = require('../../models/UserAuth');
// const UserProfile = require('../../models/UserProfile');
// const PasswordVerificationToken = require('../../models/PasswordResetToken')
// const jwt = require('jsonwebtoken');
// const bcrypt = require('bcryptjs');
// const { sendVerificationSMS } = require('../../utils/smsServices');
// const { sendVerificationEmail, sendPasswordResetEmail } = require('../../utils/emailServices');

import UserAuth from '../../models/UserAuth.js';
import UserProfile from '../../models/UserProfile.js';
import PasswordVerificationToken from '../../models/PasswordResetToken.js';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { sendVerificationSMS } from '../../utils/smsServices.js';
import { sendVerificationEmail, sendPasswordResetEmail } from '../../utils/emailServices.js';
import {
  generateUniqueAppleUsername,
  hasRelayPrefixUsername,
  sanitizeAppleNamePart,
} from './appleProfileHelper.js';
import {
  archiveDeletedUsersForIdentity,
  resolveAvailableUsername,
} from './deletedAccountHelper.js';

const generate6DigitToken = () => {
  return Math.floor(100000 + Math.random() * 900000).toString();
};

const savePasswordVerificationToken = async (userId, token) => {
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
  await PasswordVerificationToken.findOneAndUpdate(
    { userId },
    { token, expiresAt },
    { upsert: true, new: true }
  );
};

const registerUser = async (userData) => {
    const user = new UserAuth(Object.fromEntries(['username','email','password','firstName','lastName','countryCode','phoneNumber'].filter(key=>userData[key]!==undefined).map(key=>[key,userData[key]])));
    await user.save();

    const profile = new UserProfile({ userId: user._id });
    await profile.save();

    if (user.isBan || user.isDeactivated || user.isDeleted) throw httpError(403, 'Account unavailable.');
    return user;
};

const loginUser = async ({ email, password }) => {
    const user = await UserAuth.findOne({ email, isDeleted: false, isBan: false });
    if (!user) {
        throw new Error('Invalid credentials');
    }
    if (!(await user.matchPassword(password))) {
        throw new Error('Invalid credentials');
    }
    if (!user.isEmailVerified) {
        throw new Error('Email not verified');
    }
    if (user.isBan || user.isDeactivated || user.isDeleted) throw httpError(403, 'Account unavailable.');
    return user;
};

const googleAuth = async (googleProfile) => {
    if (!googleProfile.email || googleProfile.email_verified !== true) throw httpError(401, 'A verified Google email is required.');
    let user = await UserAuth.findOne({ email: googleProfile.email, isDeleted: false });
    if (!user) {
        const baseUsername = googleProfile.email.split('@')[0].toLowerCase();
        await archiveDeletedUsersForIdentity(UserAuth, { email: googleProfile.email, username: baseUsername });
        const username = await resolveAvailableUsername(UserAuth, baseUsername);
        user = new UserAuth({
            username,
            email: googleProfile.email,
            firstName: googleProfile.given_name,
            lastName: googleProfile.family_name,
            isEmailVerified: true,
            authProvider: 'google',
            hasPassword: false,
            password: createOpaqueToken()
        });
        await user.save();
        await new UserProfile({ userId: user._id }).save();
        user._isNewAccount = true;
    }
    if (user.isBan || user.isDeactivated || user.isDeleted) throw httpError(403, 'Account unavailable.');
    return user;
};

const appleAuth = async (appleProfile) => {
    if (!appleProfile.email || ![true, 'true'].includes(appleProfile.email_verified)) throw httpError(401, 'A verified Apple email is required.');
    const firstName = sanitizeAppleNamePart(appleProfile.given_name);
    const lastName = sanitizeAppleNamePart(appleProfile.family_name);
    let user = await UserAuth.findOne({ email: appleProfile.email, isDeleted: false });
    if (!user) {
        await archiveDeletedUsersForIdentity(UserAuth, { email: appleProfile.email });
        const username = await generateUniqueAppleUsername(
            {
                email: appleProfile.email,
                firstName,
                lastName,
                isPrivateEmail: appleProfile.is_private_email,
            },
            async (candidate) => Boolean(await UserAuth.exists({ username: candidate }))
        );
        user = new UserAuth({
            username,
            email: appleProfile.email,
            firstName,
            lastName,
            isEmailVerified: true,
            authProvider: 'apple',
            hasPassword: false,
            password: createOpaqueToken()
        });
        await user.save();
        await new UserProfile({ userId: user._id }).save();
        user._isNewAccount = true;
    } else if ((!user.firstName && !user.lastName && (firstName || lastName)) || hasRelayPrefixUsername(user)) {
        if (!user.firstName && firstName) user.firstName = firstName;
        if (!user.lastName && lastName) user.lastName = lastName;
        if (hasRelayPrefixUsername(user) && (firstName || lastName)) {
            user.username = await generateUniqueAppleUsername(
                {
                    email: appleProfile.email,
                    firstName: user.firstName,
                    lastName: user.lastName,
                    isPrivateEmail: appleProfile.is_private_email,
                },
                async (candidate) => Boolean(await UserAuth.exists({ username: candidate, _id: { $ne: user._id } }))
            );
        }
        if (user.isModified()) {
            await user.save();
        }
    }
    if (user.isBan || user.isDeactivated || user.isDeleted) throw httpError(403, 'Account unavailable.');
    return user;
};


export default {
    registerUser,
    loginUser,
    googleAuth,
    appleAuth   
};