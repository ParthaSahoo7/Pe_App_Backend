import { createHash, randomBytes, randomInt } from 'node:crypto';
export const hashSecret = value => createHash('sha256').update(String(value)).digest('hex');
export const createOpaqueToken = () => randomBytes(32).toString('hex');
export const createOtp = () => String(randomInt(100000, 1000000));
export const normalizeEmail = value => String(value || '').trim().toLowerCase();
export function httpError(status, message, code = 'REQUEST_FAILED') {
  return Object.assign(new Error(message), { status, code });
}
export function publicUser(user) {
  return { id: String(user._id), email: user.email, username: user.username, role: user.role, isEmailVerified: user.isEmailVerified };
}
