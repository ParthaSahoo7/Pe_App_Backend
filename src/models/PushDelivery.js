import mongoose from 'mongoose';
const schema=new mongoose.Schema({userId:mongoose.Schema.Types.ObjectId,token:String,eventKey:String,category:{type:String,enum:['releases','orders','broadcast']},title:String,body:String,data:mongoose.Schema.Types.Mixed,status:{type:String,enum:['queued','processing','receipt','delivered','failed'],default:'queued'},attempts:{type:Number,default:0},audienceArtistIds:{type:[mongoose.Schema.Types.ObjectId],default:undefined},ticketId:String,nextAttempt:{type:Date,default:Date.now},leaseUntil:Date,expiresAt:{type:Date,required:true}}, {timestamps:true});
schema.index({eventKey:1,token:1},{unique:true});schema.index({status:1,nextAttempt:1});schema.index({expiresAt:1},{expireAfterSeconds:0});
export default mongoose.model('PushDelivery',schema);
