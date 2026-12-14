import Media from '../../models/Media.js';
import { reconcileIngest } from './ingestService.js';

let ingestTimer = null;
let ingestRunning = false;

export async function runScheduledIngestSweep() {
  if (ingestRunning) return;
  ingestRunning = true;
  if (ingestTimer) {
    clearTimeout(ingestTimer);
    ingestTimer = null;
  }

  try {
    await reconcileIngest();
  } catch {
    // Silent catch for transient AWS/MediaConvert network errors
  } finally {
    ingestRunning = false;
    const hasActiveJobs = await Media.exists({
      isDeleted: { $ne: true },
      mediaConvertJobId: { $exists: true, $ne: null },
      transcodingStatus: { $in: ['pending', 'processing'] },
    }).catch(() => null);

    if (hasActiveJobs) {
      scheduleIngestCheck({ delayMs: 45000 });
    }
  }
}

export function scheduleIngestCheck({ immediate = false, delayMs = 20000 } = {}) {
  if (ingestTimer) {
    clearTimeout(ingestTimer);
    ingestTimer = null;
  }
  const waitMs = immediate ? 100 : Math.max(1000, delayMs);
  ingestTimer = setTimeout(() => {
    ingestTimer = null;
    void runScheduledIngestSweep();
  }, waitMs);
  if (typeof ingestTimer.unref === 'function') {
    ingestTimer.unref();
  }
}
