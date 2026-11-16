import mongoose from 'mongoose';
const schema=new mongoose.Schema({actor:{type:mongoose.Schema.Types.ObjectId,ref:'UserAuth',required:true},action:{type:String,required:true},target:{type:String,required:true},fields:[String],details:mongoose.Schema.Types.Mixed}, {timestamps:true});
export default mongoose.model('AuditEvent',schema);
