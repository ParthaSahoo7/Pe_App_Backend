import jwt from 'jsonwebtoken';
import User from '../models/UserAuth.js';
export default async function authorizeUser(req, res, next) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return res.status(401).json({ message: 'Sign in to continue.', code: 'UNAUTHENTICATED' });
  try {
    const secret = process.env.JWT_SECRET_KEY;
    if (!secret || secret.length < 32) throw new Error('Invalid server configuration');
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    const user = await User.findById(decoded.userId).select('_id role tokenVersion isDeleted isBan isDeactivated isEmailVerified');
    if (!user || user.isDeleted || user.isBan || user.isDeactivated || !user.isEmailVerified ||
        (decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) throw new Error('Invalid session');
    req.user = { userId: String(user._id), role: user.role, tokenVersion: user.tokenVersion ?? 0 };
    next();
  } catch {
    return res.status(401).json({ message: 'Session expired. Please sign in again.', code: 'UNAUTHENTICATED' });
  }
}
export const requireRole = (...roles) => (req, res, next) => roles.includes(req.user?.role)
  ? next() : res.status(403).json({ message: 'Permission denied.', code: 'FORBIDDEN' });
