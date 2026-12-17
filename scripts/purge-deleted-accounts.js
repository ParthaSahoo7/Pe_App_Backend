import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../src/config/db.js';
import { runDeletedAccountPurgeOnce } from '../src/modules/auth/deletedAccountPurgeJob.js';

try {
  await connectDB();
  const result = await runDeletedAccountPurgeOnce();
  console.log(
    JSON.stringify({
      ok: true,
      matchedCount: result.matchedCount,
      purgedCount: result.purgedCount,
      purgedIds: result.purgedIds,
    })
  );
} finally {
  await mongoose.disconnect();
}
