import Delivery from '../../models/PushDelivery.js';
import ScheduledBroadcast from '../../models/ScheduledBroadcast.js';
import { computeNextPushDelayMs } from '../../realtime/realtimeHelpers.js';
import { deliverPushes } from './pushService.js';

let pendingTimer = null;
let running = false;
let rerunRequested = false;

export async function scheduleNextPushWakeup() {
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  if (process.env.PUSH_ENABLED !== 'true') return null;

  const now = new Date();
  const [nextDelivery, nextBroadcast, leasedDelivery] = await Promise.all([
    Delivery.findOne({
      status: { $in: ['queued', 'receipt'] },
      attempts: { $lt: 5 },
      expiresAt: { $gt: now },
    })
      .sort({ nextAttempt: 1 })
      .select('nextAttempt')
      .lean(),
    ScheduledBroadcast.findOne({ status: 'scheduled' })
      .sort({ scheduledAt: 1 })
      .select('scheduledAt')
      .lean(),
    Delivery.findOne({
      status: 'processing',
      leaseUntil: { $gt: now },
    })
      .sort({ leaseUntil: 1 })
      .select('leaseUntil')
      .lean(),
  ]);

  const delayMs = computeNextPushDelayMs({
    nextDeliveryAt: nextDelivery?.nextAttempt || null,
    nextBroadcastAt: nextBroadcast?.scheduledAt || null,
    expiredLeaseAt: leasedDelivery?.leaseUntil || null,
    now: Date.now(),
  });

  if (delayMs === null) return null;

  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    void triggerPushScheduler();
  }, delayMs);
  if (typeof pendingTimer.unref === 'function') {
    pendingTimer.unref();
  }
  return delayMs;
}

export async function triggerPushScheduler() {
  if (process.env.PUSH_ENABLED !== 'true') return;
  if (running) {
    rerunRequested = true;
    return;
  }

  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }

  running = true;
  try {
    do {
      rerunRequested = false;
      await deliverPushes();
    } while (rerunRequested);
  } catch {
    // Transient provider errors reschedule nextAttempt cleanly via Delivery backoff
  } finally {
    running = false;
    await scheduleNextPushWakeup().catch(() => {});
  }
}
