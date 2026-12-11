import { createHash, randomBytes, randomInt } from 'node:crypto';
export const hashSecret = value => createHash('sha256').update(String(value)).digest('hex');
export const createOpaqueToken = () => randomBytes(32).toString('hex');
export const createOtp = () => String(randomInt(100000, 1000000));
export const normalizeEmail = value => String(value || '').trim().toLowerCase();
export function httpError(status, message, code = 'REQUEST_FAILED') {
  return Object.assign(new Error(message), { status, code });
}
export function publicUser(user) {
  const firstName = user.firstName || '';
  const lastName = user.lastName || '';
  const name = [firstName, lastName].filter(Boolean).join(' ') || user.username || '';
  return {
    id: String(user._id),
    email: user.email,
    username: user.username,
    firstName,
    lastName,
    name,
    phoneNumber: user.phoneNumber || '',
    role: user.role,
    isEmailVerified: user.isEmailVerified,
    authProvider: user.authProvider || 'email',
    hasPassword: user.hasPassword !== false,
  };
}
