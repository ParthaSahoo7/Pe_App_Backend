import 'dotenv/config';
import connectDB from '../src/config/db.js';
import mongoose from 'mongoose';
import { reconcileIngest } from '../src/modules/media/ingestService.js';
try { await connectDB(); await reconcileIngest(); } finally { await mongoose.disconnect(); }
