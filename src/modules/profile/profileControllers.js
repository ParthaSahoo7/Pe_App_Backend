import UserAuth from '../../models/UserAuth.js';
import UserProfile from '../../models/UserProfile.js';
import Device from '../../models/PushDevice.js';
import jwt from 'jsonwebtoken';
import { httpError } from '../../utils/security.js';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  ALLOWED_IMAGE_CONTENT_TYPES,
  createPublicImagePresignedUpload,
} from '../../utils/s3ImageUrl.js';
import { extractS3Location } from '../../domain/sharePreview.js';
import { normalizeHttpsUrlField } from '../../domain/studioProfile.js';

let cachedS3Client = null;
function getS3Client() {
  if (cachedS3Client) return cachedS3Client;
  const region = process.env.AWS_REGION?.trim();
  if (!region) return null;
  cachedS3Client = new S3Client({ region });
  return cachedS3Client;
}

function canonicalizeAvatarUrl(rawUrl) {
  const clean = normalizeHttpsUrlField(rawUrl, 'Avatar URL');
  const s3Loc = extractS3Location(clean);
  if (!s3Loc) return clean;
  try {
    const parsed = new URL(clean);
    parsed.search = '';
    return parsed.toString();
  } catch {
    return clean;
  }
}

async function resolveUserAvatarUrl(rawUrl, s3Client) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const s3Loc = extractS3Location(trimmed);
  if (!s3Loc || !s3Client) {
    return trimmed;
  }
  try {
    return await getSignedUrl(
      s3Client,
      new GetObjectCommand({ Bucket: s3Loc.bucket, Key: s3Loc.key }),
      { expiresIn: 3600 }
    );
  } catch {
    return trimmed;
  }
}

export const getProfile = async (req, res) => {
  const userId = req.user.userId;
  const [auth, profile] = await Promise.all([
    UserAuth.findById(userId).select('-password -tokenVersion').lean(),
    UserProfile.findOne({ userId }).lean(),
  ]);

  if (!auth) {
    throw httpError(404, 'User not found.');
  }

  const avatarUrl = await resolveUserAvatarUrl(profile?.avatarUrl || '', getS3Client());

  const combined = {
    _id: auth._id,
    userId: auth._id,
    username: auth.username,
    email: auth.email,
    firstName: auth.firstName || '',
    lastName: auth.lastName || '',
    name: [auth.firstName, auth.lastName].filter(Boolean).join(' ') || auth.username,
    phoneNumber: auth.phoneNumber || '',
    countryCode: auth.countryCode || '+1',
    role: auth.role,
    isEmailVerified: auth.isEmailVerified,
    isPhoneVerified: auth.isPhoneVerified,
    bio: profile?.bio || '',
    avatarUrl,
    loyaltyPoints: profile?.loyaltyPoints || 100,
    loyaltyTier: profile?.loyaltyTier || 'Bronze',
    language: profile?.language || 'en',
    theme: profile?.theme || 'dark',
    isVerified: profile?.isVerified || false,
    createdAt: auth.createdAt,
  };

  res.json({ data: combined });
};

export const updateProfile = async (req, res) => {
  const userId = req.user.userId;
  const { name, firstName, lastName, phoneNumber, countryCode, bio, avatarUrl, language, theme } = req.body;

  const authUpdates = {};
  if (firstName !== undefined) authUpdates.firstName = String(firstName).trim();
  if (lastName !== undefined) authUpdates.lastName = String(lastName).trim();
  if (name && !firstName) {
    const parts = String(name).trim().split(' ');
    authUpdates.firstName = parts[0] || '';
    authUpdates.lastName = parts.slice(1).join(' ') || '';
  }
  if (phoneNumber !== undefined) authUpdates.phoneNumber = String(phoneNumber).trim();
  if (countryCode !== undefined) authUpdates.countryCode = String(countryCode).trim();

  if (Object.keys(authUpdates).length > 0) {
    await UserAuth.findByIdAndUpdate(userId, { $set: authUpdates });
  }

  const profileUpdates = {};
  if (bio !== undefined) profileUpdates.bio = String(bio).trim().slice(0, 500);
  if (avatarUrl !== undefined) {
    const cleanAvatar = String(avatarUrl || '').trim();
    profileUpdates.avatarUrl = cleanAvatar ? canonicalizeAvatarUrl(cleanAvatar) : '';
  }
  if (language !== undefined) profileUpdates.language = String(language).trim();
  if (theme !== undefined && ['light', 'dark'].includes(theme)) profileUpdates.theme = theme;

  const updatedProfile = await UserProfile.findOneAndUpdate(
    { userId },
    { $set: profileUpdates },
    { new: true, upsert: true, runValidators: true }
  );

  const [auth, resolvedAvatarUrl] = await Promise.all([
    UserAuth.findById(userId).select('-password -tokenVersion').lean(),
    resolveUserAvatarUrl(updatedProfile?.avatarUrl || '', getS3Client()),
  ]);

  res.json({
    data: {
      _id: auth._id,
      userId: auth._id,
      username: auth.username,
      email: auth.email,
      firstName: auth.firstName || '',
      lastName: auth.lastName || '',
      name: [auth.firstName, auth.lastName].filter(Boolean).join(' ') || auth.username,
      phoneNumber: auth.phoneNumber || '',
      countryCode: auth.countryCode || '+1',
      role: auth.role,
      bio: updatedProfile.bio || '',
      avatarUrl: resolvedAvatarUrl,
      loyaltyPoints: updatedProfile.loyaltyPoints || 100,
      loyaltyTier: updatedProfile.loyaltyTier || 'Bronze',
      language: updatedProfile.language || 'en',
      theme: updatedProfile.theme || 'dark',
    },
    message: 'Profile updated successfully',
  });
};

export const getAvatarPresignedUrl = async (req, res) => {
  const s3 = getS3Client();
  if (!s3 || !process.env.AWS_S3_BUCKET) {
    throw httpError(503, 'Image upload storage is not configured.');
  }
  const { filename, contentType } = req.body || {};
  if (!filename || typeof filename !== 'string' || !filename.trim()) {
    throw httpError(400, 'Filename is required.');
  }
  const rawType = String(contentType || 'image/jpeg').trim().toLowerCase();
  const resolvedType = rawType === 'image/jpg' ? 'image/jpeg' : rawType;
  if (!ALLOWED_IMAGE_CONTENT_TYPES.includes(resolvedType)) {
    throw httpError(400, 'Choose a JPEG, PNG, WebP, GIF, or AVIF image.');
  }
  const data = await createPublicImagePresignedUpload(s3, {
    basePrefix: 'thumbnails/users',
    folder: String(req.user.userId),
    filename: filename.trim(),
    contentType: resolvedType,
  });
  const viewUrl = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: process.env.AWS_S3_BUCKET, Key: data.key }),
    { expiresIn: 3600 }
  ).catch(() => data.publicUrl);
  res.json({ data: { ...data, viewUrl } });
};

export const changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || !currentPassword) {
    throw httpError(400, 'Current password is required.');
  }
  if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
    throw httpError(400, 'New password must be between 8 and 128 characters.');
  }
  if (currentPassword === newPassword) {
    throw httpError(400, 'New password must be different from your current password.');
  }

  const user = await UserAuth.findById(req.user.userId);
  if (!user || user.isDeleted) {
    throw httpError(404, 'Account not found.');
  }

  const matches = await user.matchPassword(currentPassword);
  if (!matches) {
    throw httpError(401, 'Current password is incorrect.');
  }

  user.password = newPassword;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();

  const token = jwt.sign(
    { userId: user._id, role: user.role, tokenVersion: user.tokenVersion },
    process.env.JWT_SECRET_KEY,
    { expiresIn: '7d' }
  );

  res.json({
    data: { changed: true, token },
    message: 'Password updated successfully.',
  });
};

export const deleteAccount = async (req, res) => {
  const userId = req.user.userId;

  await Promise.all([
    UserAuth.findByIdAndUpdate(userId, {
      $set: { isDeleted: true, isDeactivated: true },
      $inc: { tokenVersion: 1 },
    }),
    UserProfile.findOneAndUpdate({ userId }, { $set: { status: 'deleted' } }),
    Device.deleteMany({ userId }),
  ]);

  res.json({
    data: { deleted: true },
    message: 'Your account has been deleted successfully.',
  });
};

export default {
  getProfile,
  updateProfile,
  changePassword,
  getAvatarPresignedUrl,
  deleteAccount,
};
