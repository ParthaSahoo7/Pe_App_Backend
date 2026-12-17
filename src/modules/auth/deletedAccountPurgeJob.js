import UserAuth from '../../models/UserAuth.js';
import UserProfile from '../../models/UserProfile.js';
import Address from '../../models/Address.js';
import Session from '../../models/Session.js';
import EmailVerificationToken from '../../models/EmailVerificationToken.js';
import PasswordResetToken from '../../models/PasswordResetToken.js';
import Device from '../../models/PushDevice.js';
import { purgeExpiredDeletedUsers } from './deletedAccountHelper.js';
import { logger } from '../../config/logger.js';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export async function runDeletedAccountPurgeOnce(options = {}) {
  return purgeExpiredDeletedUsers(
    {
      UserAuth,
      UserProfile,
      Address,
      Session,
      EmailVerificationToken,
      PasswordResetToken,
      Device,
    },
    options
  );
}

export function scheduleDeletedAccountPurge({ delayMs = 30000 } = {}) {
  const runSweep = async () => {
    try {
      const res = await runDeletedAccountPurgeOnce();
      if (res.purgedCount > 0) {
        logger.info(`Purged PII for ${res.purgedCount} expired deleted account(s).`);
      }
    } catch (err) {
      logger.warn(`Deleted-account retention purge sweep skipped: ${err?.message || err}`);
    }
  };

  setTimeout(() => {
    void runSweep();
  }, delayMs).unref();

  setInterval(() => {
    void runSweep();
  }, ONE_DAY_MS).unref();
}
