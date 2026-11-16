import 'dotenv/config';
import mongoose from 'mongoose';
import {deliverPushes} from '../src/modules/push/pushService.js';
try{await mongoose.connect(process.env.MONGODB_URI,{autoIndex:false});await deliverPushes();}finally{await mongoose.disconnect();}
