import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../src/config/db.js';
import Order from '../src/models/Order.js';
import {getStripe} from '../src/config/stripe.js';
import {orderIntent} from '../src/modules/payment/paymentServices.js';
import {releaseInventory} from '../src/modules/store/storeServices.js';
try {
 await connectDB();let failed=0;
 for await(const order of Order.find({status:'pending',inventoryReleased:false,reservationExpiresAt:{$lte:new Date()}}).cursor()){
  try {
   // Stable idempotency also closes the race with a simultaneously-created payment.
   const intent=order.stripePaymentIntentId?await getStripe().paymentIntents.retrieve(order.stripePaymentIntentId):await orderIntent(order);
   if(intent.status==='succeeded'||intent.status==='processing'){console.error(`Awaiting payment reconciliation for order ${order._id}`);failed++;continue;}
   if(intent.status!=='canceled')await getStripe().paymentIntents.cancel(intent.id);
   const session=await mongoose.startSession();try{await session.withTransaction(()=>releaseInventory(order._id,'cancelled',session));}finally{await session.endSession();}
  }catch{failed++;console.error(`Order expiry failed for ${order._id}`);}
 }
 if(failed)process.exitCode=1;
} finally {await mongoose.disconnect();}
