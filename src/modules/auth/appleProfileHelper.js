import crypto from 'node:crypto';

export function sanitizeAppleNamePart(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function isPrivateAppleRelayEmail(email = '', isPrivateFlag = false) {
  if (isPrivateFlag === true || isPrivateFlag === 'true') return true;
  return String(email || '').trim().toLowerCase().endsWith('@privaterelay.appleid.com');
}

export function hasRelayPrefixUsername(user = {}) {
  const email = String(user.email || '').trim().toLowerCase();
  const username = String(user.username || '').trim().toLowerCase();
  if (!email.endsWith('@privaterelay.appleid.com') || !username) return false;
  return email.split('@')[0] === username;
}

export function resolveAuthDisplayName(user = {}) {
  const fullName = [
    sanitizeAppleNamePart(user.firstName),
    sanitizeAppleNamePart(user.lastName),
  ]
    .filter(Boolean)
    .join(' ');
  if (fullName) return fullName;
  if (hasRelayPrefixUsername(user)) return 'Music Listener';
  return user.username || 'Music Listener';
}

export function buildAppleUsernameBase({
  email = '',
  firstName = '',
  lastName = '',
  isPrivateEmail = false,
} = {}) {
  const nameSlug = [firstName, lastName]
    .map(sanitizeAppleNamePart)
    .filter(Boolean)
    .join('.')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '')
    .replace(/^[-_.]+|[-_.]+$/g, '')
    .slice(0, 24);

  if (nameSlug) return nameSlug;
  if (!isPrivateAppleRelayEmail(email, isPrivateEmail)) {
    const local = String(email || '')
      .split('@')[0]
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '')
      .slice(0, 24);
    if (local) return local;
  }
  return 'listener';
}

export async function generateUniqueAppleUsername(params, existsFn) {
  const base = buildAppleUsernameBase(params);
  let candidate = base;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (!(await existsFn(candidate))) {
      return candidate;
    }
    const suffix = crypto.randomBytes(3).toString('hex');
    candidate = `${base}_${suffix}`;
  }
  return `${base}_${Date.now().toString(36)}`;
}
