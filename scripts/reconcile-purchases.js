import 'dotenv/config';
import connectDB from '../src/config/db.js';
import mongoose from 'mongoose';
import { reconcilePurchases } from '../src/modules/subscription/storeBilling.js';
try { await connectDB(); await reconcilePurchases(); } finally { await mongoose.disconnect(); }
