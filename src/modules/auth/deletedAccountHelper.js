import { randomBytes } from 'node:crypto';

export const RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function computePurgeAfter(deletedAt = new Date(), retentionDays = RETENTION_DAYS) {
  const base = deletedAt instanceof Date ? deletedAt : new Date(deletedAt);
  return new Date(base.getTime() + retentionDays * DAY_MS);
}

export function isPlaceholderArchivedEmail(value) {
  return /^deleted\+.+@deleted\.local$/i.test(String(value || '').trim());
}

export function isPlaceholderArchivedUsername(value) {
  return /^deleted_[a-f0-9]+_\d+_[a-f0-9]+$/i.test(String(value || '').trim());
}

/**
 * Generates an anonymized unique email/username patch for soft-deleted UserAuth rows
 * while retaining original identity metadata for the 30-day admin retention window.
 */
export function buildArchivedAccountPatch(userId, existingOrNow = {}, options = {}) {
  const isLegacyTimestampArg = typeof existingOrNow === 'number';
  const existing = isLegacyTimestampArg ? {} : existingOrNow || {};
  const opts = isLegacyTimestampArg ? { now: existingOrNow } : options || {};

  const nowMs = typeof opts.now === 'number' ? opts.now : Date.now();
  const deletedAt = opts.deletedAt ? new Date(opts.deletedAt) : new Date(nowMs);
  const deletedBy = opts.deletedBy === 'admin' ? 'admin' : 'self';
  const purgeAfter = computePurgeAfter(deletedAt, opts.retentionDays ?? RETENTION_DAYS);

  const idPart = String(userId || '').trim() || randomBytes(6).toString('hex');
  const suffix = `${nowMs}_${randomBytes(3).toString('hex')}`;

  const rawOrigEmail = existing.deletedOriginalEmail || existing.email || '';
  const cleanOrigEmail = String(rawOrigEmail).trim().toLowerCase();
  const deletedOriginalEmail =
    cleanOrigEmail && !isPlaceholderArchivedEmail(cleanOrigEmail) ? cleanOrigEmail : null;

  const rawOrigUsername = existing.deletedOriginalUsername || existing.username || '';
  const cleanOrigUsername = String(rawOrigUsername).trim();
  const deletedOriginalUsername =
    cleanOrigUsername && !isPlaceholderArchivedUsername(cleanOrigUsername)
      ? cleanOrigUsername
      : null;

  return {
    isDeleted: true,
    isDeactivated: true,
    email: `deleted+${idPart}.${suffix}@deleted.local`,
    username: `deleted_${idPart}_${suffix}`,
    deletedAt,
    deletedBy,
    deletedOriginalEmail,
    deletedOriginalUsername,
    purgeAfter,
    isPiiPurged: false,
    purgedAt: null,
  };
}

/**
 * Archives any previously soft-deleted UserAuth records still holding an email or username
 * before creating a fresh account with that identity.
 */
export async function archiveDeletedUsersForIdentity(
  UserAuthModel,
  { email = '', username = '' } = {},
  session = null
) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanUsername = String(username || '').trim().toLowerCase();
  const conditions = [];
  if (cleanEmail) conditions.push({ email: cleanEmail });
  if (cleanUsername) conditions.push({ username: cleanUsername });
  if (!conditions.length) return 0;

  let query = UserAuthModel.find({ isDeleted: true, $or: conditions }).select(
    '_id email username deletedOriginalEmail deletedOriginalUsername deletedAt deletedBy'
  );
  if (session) query = query.session(session);
  const deletedDocs = await query.lean();
  if (!deletedDocs.length) return 0;

  const baseNow = Date.now();
  await Promise.all(
    deletedDocs.map((doc, index) =>
      UserAuthModel.updateOne(
        { _id: doc._id, isDeleted: true },
        {
          $set: buildArchivedAccountPatch(doc._id, doc, {
            deletedBy: doc.deletedBy || 'self',
            deletedAt: doc.deletedAt || undefined,
            now: baseNow + index,
          }),
        },
        session ? { session } : undefined
      )
    )
  );
  return deletedDocs.length;
}

/**
 * Resolves a unique lowercase username derived from baseUsername without failing on E11000
 * when two users share the same email local-part across different domains.
 */
export async function resolveAvailableUsername(UserAuthModel, baseUsername) {
  const cleanBase =
    String(baseUsername || 'listener')
      .trim()
      .toLowerCase() || 'listener';
  const taken = await UserAuthModel.exists({ username: cleanBase });
  if (!taken) return cleanBase;
  for (let i = 0; i < 6; i += 1) {
    const candidate = `${cleanBase}_${randomBytes(3).toString('hex')}`;
    if (!(await UserAuthModel.exists({ username: candidate }))) {
      return candidate;
    }
  }
  return `${cleanBase}_${Date.now()}`;
}

function sessionOpts(session) {
  return session ? { session } : undefined;
}

/**
 * Deactivates sessions and cleans verification/reset/device artifacts for an account.
 */
export async function revokeUserAuthArtifacts(
  userId,
  { Session, EmailVerificationToken, PasswordResetToken, Device } = {},
  session = null
) {
  const opts = sessionOpts(session);
  const tasks = [];
  if (Session) {
    tasks.push(Session.updateMany({ userId, isActive: true }, { $set: { isActive: false } }, opts));
  }
  if (EmailVerificationToken) {
    tasks.push(EmailVerificationToken.deleteMany({ userId }, opts));
  }
  if (PasswordResetToken) {
    tasks.push(PasswordResetToken.deleteMany({ userId }, opts));
  }
  if (Device) {
    tasks.push(Device.deleteMany({ userId }, opts));
  }
  if (tasks.length) await Promise.all(tasks);
}

/**
 * Permanently scrubs PII from a soft-deleted account after the 30-day retention window
 * (or immediately when triggered by an admin) while leaving referential records intact.
 */
export async function purgeDeletedUserPii(
  userId,
  {
    UserAuth,
    UserProfile,
    Address,
    Session,
    EmailVerificationToken,
    PasswordResetToken,
    Device,
  } = {},
  { session = null, now = new Date() } = {}
) {
  const opts = sessionOpts(session);
  const purgedAt = now instanceof Date ? now : new Date(now);
  const idPart = String(userId || '').trim() || randomBytes(6).toString('hex');
  const suffix = `${purgedAt.getTime()}_${randomBytes(3).toString('hex')}`;

  if (UserAuth) {
    let findQuery = UserAuth.findOne({ _id: userId, isDeleted: true }).select(
      '_id email username isPiiPurged'
    );
    if (session) findQuery = findQuery.session(session);
    const existing = await findQuery.lean();
    if (!existing) return { purged: false, reason: 'not_found_or_not_deleted' };

    const authPatch = {
      firstName: '',
      lastName: '',
      countryCode: '',
      phoneNumber: '',
      isPhoneVerified: false,
      deletedOriginalEmail: null,
      deletedOriginalUsername: null,
      isPiiPurged: true,
      purgedAt,
    };
    if (!isPlaceholderArchivedEmail(existing.email)) {
      authPatch.email = `deleted+${idPart}.${suffix}@deleted.local`;
    }
    if (!isPlaceholderArchivedUsername(existing.username)) {
      authPatch.username = `deleted_${idPart}_${suffix}`;
    }

    await UserAuth.updateOne(
      { _id: userId, isDeleted: true },
      { $set: authPatch, $inc: { tokenVersion: 1 } },
      opts
    );
  }

  const cleanupTasks = [
    revokeUserAuthArtifacts(
      userId,
      { Session, EmailVerificationToken, PasswordResetToken, Device },
      session
    ),
  ];

  if (UserProfile) {
    cleanupTasks.push(
      UserProfile.updateOne(
        { userId },
        {
          $set: {
            bio: '',
            avatarUrl: '',
            status: 'deleted',
            socialLinks: {},
          },
        },
        opts
      )
    );
  }
  if (Address) {
    cleanupTasks.push(Address.deleteMany({ userId }, opts));
  }

  await Promise.all(cleanupTasks);
  return { purged: true, purgedAt };
}

/**
 * Purges all soft-deleted accounts whose 30-day retention deadline (`purgeAfter`) has passed.
 */
export async function purgeExpiredDeletedUsers(
  models = {},
  { now = new Date(), limit = 200 } = {}
) {
  const { UserAuth } = models;
  if (!UserAuth) return { matchedCount: 0, purgedCount: 0, purgedIds: [] };

  const cutoff = now instanceof Date ? now : new Date(now);
  const expired = await UserAuth.find({
    isDeleted: true,
    isPiiPurged: { $ne: true },
    purgeAfter: { $ne: null, $lte: cutoff },
  })
    .select('_id')
    .limit(limit)
    .lean();

  const purgedIds = [];
  for (const row of expired) {
    const res = await purgeDeletedUserPii(row._id, models, { now: cutoff });
    if (res.purged) purgedIds.push(String(row._id));
  }

  return {
    matchedCount: expired.length,
    purgedCount: purgedIds.length,
    purgedIds,
  };
}
