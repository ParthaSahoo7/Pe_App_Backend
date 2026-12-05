import mongoose from 'mongoose';
import express from 'express';
import authorizeUser from '../../middlewares/authorizeUser.js';
import Device from '../../models/PushDevice.js';
import Delivery from '../../models/PushDelivery.js';
import ScheduledBroadcast from '../../models/ScheduledBroadcast.js';
import Preferences from '../../models/ExperiencePreferences.js';
import { httpError } from '../../utils/security.js';

const router = express.Router();
router.use(authorizeUser);

const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const validInstallation = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{16,100}$/.test(value);

router.get(
  '/settings',
  action(async (req, res) => {
    const [prefs, deviceCount] = await Promise.all([
      Preferences.findOne({ userId: req.user.userId }).lean(),
      Device.countDocuments({ userId: req.user.userId }),
    ]);
    res.json({
      data: {
        configured: process.env.PUSH_ENABLED === 'true',
        releases: prefs?.releaseNotifications === true,
        orders: prefs?.orderNotifications === true,
        liveAlerts: prefs?.liveNotifications ?? true,
        promotions: prefs?.promoNotifications === true,
        deviceCount,
      },
    });
  })
);

router.patch(
  '/settings',
  action(async (req, res) => {
    const patch = {};
    for (const [name, key] of [
      ['releases', 'releaseNotifications'],
      ['orders', 'orderNotifications'],
      ['liveAlerts', 'liveNotifications'],
      ['promotions', 'promoNotifications'],
    ]) {
      if (req.body[name] !== undefined) {
        if (typeof req.body[name] !== 'boolean') throw httpError(400, 'Choose a notification preference.');
        patch[key] = req.body[name];
      }
    }
    await Preferences.updateOne({ userId: req.user.userId }, { $set: patch }, { upsert: true });
    res.json({ data: { saved: true } });
  })
);

router.get(
  '/devices',
  action(async (req, res) => {
    const devices = await Device.find({ userId: req.user.userId })
      .select('installationId platform deviceName appVersion updatedAt expiresAt -_id')
      .sort({ updatedAt: -1 })
      .limit(20)
      .lean();
    res.json({ data: devices });
  })
);

router.put(
  '/devices',
  action(async (req, res) => {
    if (process.env.PUSH_ENABLED !== 'true') throw httpError(503, 'Push notifications are not configured yet.');
    const { installationId, token, platform, deviceName, appVersion } = req.body;
    if (
      !validInstallation(installationId) ||
      typeof token !== 'string' ||
      !/^(ExponentPushToken|ExpoPushToken)\[[a-zA-Z0-9_-]{10,200}\]$/.test(token)
    ) {
      throw httpError(400, 'Invalid push registration.');
    }

    const safePlatform = ['android', 'ios'].includes(platform) ? platform : 'unknown';
    const safeDeviceName = typeof deviceName === 'string' ? deviceName.trim().slice(0, 120) : undefined;
    const safeAppVersion = typeof appVersion === 'string' ? appVersion.trim().slice(0, 40) : undefined;

    // The token belongs to one installation/account at a time.
    await mongoose.connection.transaction(async (session) => {
      await Device.deleteMany({ $or: [{ userId: req.user.userId, installationId }, { token }] }).session(session);
      await Device.create(
        [
          {
            userId: req.user.userId,
            installationId,
            token,
            platform: safePlatform,
            ...(safeDeviceName ? { deviceName: safeDeviceName } : {}),
            ...(safeAppVersion ? { appVersion: safeAppVersion } : {}),
            expiresAt: new Date(Date.now() + 30 * 86400000),
          },
        ],
        { session }
      );
    });
    res.json({ data: { registered: true } });
  })
);

router.delete(
  '/devices/:installationId',
  action(async (req, res) => {
    if (!validInstallation(req.params.installationId)) throw httpError(400, 'Invalid installation.');
    await Device.deleteMany({ userId: req.user.userId, installationId: req.params.installationId });
    res.json({ data: { removed: true } });
  })
);

router.post(
  '/opened',
  action(async (req, res) => {
    const eventKey = typeof req.body?.eventKey === 'string' ? req.body.eventKey.trim() : '';
    if (!eventKey || eventKey.length > 120) return res.json({ data: { recorded: false } });

    const userId = req.user.userId;
    await Delivery.updateMany(
      { eventKey, userId, openedAt: { $exists: false } },
      { $set: { openedAt: new Date() } }
    );

    const updatedCampaign = await ScheduledBroadcast.updateOne(
      { eventKey, openedUserIds: { $ne: userId } },
      { $addToSet: { openedUserIds: userId }, $inc: { openedCount: 1 } }
    );

    res.json({ data: { recorded: updatedCampaign.modifiedCount > 0 } });
  })
);

export default router;
