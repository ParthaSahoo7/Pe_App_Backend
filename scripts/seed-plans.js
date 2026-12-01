import 'dotenv/config';
import mongoose from 'mongoose';
import { ensureDefaultSubscriptions } from '../src/modules/subscription/subscriptionServices.js';

async function run() {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is required');
  await mongoose.connect(process.env.MONGO_URI);
  const plans = await ensureDefaultSubscriptions();
  console.log(`Synced ${plans.length} Music Collision Radio plans:`, plans.map((p) => `${p.name} ($${p.price}/mo, $${p.annualPrice}/yr)`).join(', '));
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
