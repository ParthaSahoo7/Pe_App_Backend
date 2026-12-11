import argon2 from 'argon2';
import User from '../../models/UserAuth.js';
import ResetToken from '../../models/PasswordResetToken.js';
import ResetGrant from '../../models/ResetGrant.js';
import { createOpaqueToken, createOtp, hashSecret, httpError, normalizeEmail } from '../../utils/security.js';

// OTPs are hashed at rest and each verification attempt consumes an attempt.
export async function requestReset(email, send) {
  const user = await User.findOne({ email: normalizeEmail(email), isDeleted: false, isBan: false });
  if (!user) return;
  const otp = createOtp();
  await ResetToken.findOneAndUpdate({ userId: user._id }, {
    $set: { token: hashSecret(otp), expiresAt: new Date(Date.now() + 5 * 60_000), attempts: 0, isUsed: false },
  }, { upsert: true });
  await ResetGrant.deleteMany({ userId: user._id });
  await send(user.email, otp);
}
export async function verifyReset(email, otp) {
  const denied = () => httpError(400, 'Invalid or expired verification code.', 'INVALID_RESET_CODE');
  const user = await User.findOne({ email: normalizeEmail(email), isDeleted: false, isBan: false });
  if (!user) throw denied();
  const record = await ResetToken.findOneAndUpdate({ userId: user._id, isUsed: false,
    expiresAt: { $gt: new Date() }, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } }, { new: true });
  if (!record || record.token !== hashSecret(otp)) throw denied();
  const consumed = await ResetToken.findOneAndUpdate({ _id: record._id, isUsed: false }, { $set: { isUsed: true } });
  if (!consumed) throw denied();
  const resetToken = createOpaqueToken();
  await ResetGrant.create({ userId: user._id, tokenHash: hashSecret(resetToken), expiresAt: new Date(Date.now() + 10 * 60_000) });
  return { resetToken, expiresIn: 600 };
}
export async function completeReset(email, resetToken, password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128 || !/^[a-f0-9]{64}$/.test(resetToken || '')) {
    throw httpError(400, 'Invalid reset token or password.');
  }
  const user = await User.findOne({ email: normalizeEmail(email), isDeleted: false, isBan: false });
  if (!user) throw httpError(400, 'Invalid reset token or password.');
  // Hash before consumption; a failed hash does not invalidate the grant.
  const hashedPassword = await argon2.hash(password);
  const grant = await ResetGrant.findOneAndDelete({ userId: user._id, tokenHash: hashSecret(resetToken), expiresAt: { $gt: new Date() } });
  if (!grant) throw httpError(400, 'Invalid or expired reset token.');
  await User.updateOne({ _id: user._id }, { $set: { password: hashedPassword, hasPassword: true }, $inc: { tokenVersion: 1 } });
  await ResetGrant.deleteMany({ userId: user._id });
}
