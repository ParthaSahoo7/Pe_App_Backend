import Follow from '../../models/UserFollowArtist.js';
import Device from '../../models/PushDevice.js';
import Delivery from '../../models/PushDelivery.js';
import Preferences from '../../models/ExperiencePreferences.js';
const preference=category=>{
 if(category==='orders')return 'orderNotifications';
 if(category==='broadcast')return null;
 return 'releaseNotifications';
};
export async function queuePush({eventKey,category,title,body,data,userId,artistIds}){
 if(process.env.PUSH_ENABLED!=='true')return {queued:0};
 let queued=0;
 for await(const device of Device.find({...(userId?{userId}:{}),expiresAt:{$gt:new Date()}}).cursor()){
  if(artistIds&&!await Follow.exists({userId:device.userId,artistId:{$in:artistIds},isActive:true}))continue;
  const prefKey=preference(category);
  if(prefKey&&!await Preferences.exists({userId:device.userId,[prefKey]:true}))continue;
  const result=await Delivery.updateOne({eventKey,token:device.token},{$setOnInsert:{userId:device.userId,category,title,body,data,...(artistIds?{audienceArtistIds:artistIds}:{}),status:'queued',attempts:0,nextAttempt:new Date(),expiresAt:new Date(Date.now()+86400000)}},{upsert:true});queued+=result.upsertedCount;
 }
 return {queued};
}
async function expo(path,body){
 const response=await fetch(`https://exp.host/--/api/v2/push/${path}`,{method:'POST',headers:{'Content-Type':'application/json',...(process.env.EXPO_ACCESS_TOKEN?{Authorization:`Bearer ${process.env.EXPO_ACCESS_TOKEN}`}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error('Push provider unavailable');const result=await response.json();if(!result.data)throw new Error('Invalid push response');return result.data;
}
export async function deliverPushes(){
 if(process.env.PUSH_ENABLED!=='true')return;
 await Delivery.updateMany({status:'processing',leaseUntil:{$lt:new Date()},ticketId:{$exists:true}},{$set:{status:'receipt'}});
 await Delivery.updateMany({status:'processing',leaseUntil:{$lt:new Date()},ticketId:{$exists:false}},{$set:{status:'queued'}});
 for(let count=0;count<100;count++){
  const job=await Delivery.findOneAndUpdate({status:{$in:['queued','receipt']},nextAttempt:{$lte:new Date()},attempts:{$lt:5},expiresAt:{$gt:new Date()}},{$set:{status:'processing',leaseUntil:new Date(Date.now()+60000)},$inc:{attempts:1}},{sort:{nextAttempt:1}});
  if(!job)break;
  try{
   const valid=await Device.exists({token:job.token,userId:job.userId,expiresAt:{$gt:new Date()}});
   const prefKey=preference(job.category);
   const optedIn=!prefKey||await Preferences.exists({userId:job.userId,[prefKey]:true});
   const following=!job.audienceArtistIds?.length||!!await Follow.exists({userId:job.userId,artistId:{$in:job.audienceArtistIds},isActive:true});
   if(!valid||!optedIn||!following){await Delivery.updateOne({_id:job.id},{$set:{status:'failed'}});continue;}
   let receipt;
   if(job.status==='receipt')receipt=(await expo('getReceipts',{ids:[job.ticketId]}))[job.ticketId];
   else {const sent=await expo('send',[{to:job.token,title:job.title,body:job.body,data:job.data,sound:'default',channelId:'updates'}]);receipt=sent[0];}
   if(receipt?.status==='ok')await Delivery.updateOne({_id:job.id},{$set:{status:job.status==='receipt'?'delivered':'receipt',ticketId:receipt.id||job.ticketId,nextAttempt:new Date(Date.now()+180000),...(job.status==='receipt'?{}:{attempts:0})}});
   else if(receipt?.details?.error==='DeviceNotRegistered'){await Device.deleteOne({token:job.token});await Delivery.updateOne({_id:job.id},{$set:{status:'failed'}});}
   else if(job.status==='receipt'&&!receipt)await Delivery.updateOne({_id:job.id},{$set:{status:'receipt',nextAttempt:new Date(Date.now()+180000)}});
   else throw new Error('Push delivery rejected');
  }catch{await Delivery.updateOne({_id:job.id},{$set:{status:job.attempts>=4?'failed':job.status,nextAttempt:new Date(Date.now()+60000*2**job.attempts)}});}
 }
 await Delivery.updateMany({status:{$in:['queued','receipt']},attempts:{$gte:5}},{$set:{status:'failed'}});
}
