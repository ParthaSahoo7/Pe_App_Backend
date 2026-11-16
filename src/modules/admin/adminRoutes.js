import Application from '../../models/ArtistApplication.js';
import Product from '../../models/Products.js';
import User from '../../models/UserAuth.js';
import ReleaseArtist from '../../models/Artist.js';
import {queuePush} from '../push/pushService.js';
import {publicMedia} from '../../domain/catalog.js';
import {parseLyrics} from '../../domain/lyrics.js';
import express from 'express';
import mongoose from 'mongoose';
import authorizeUser,{requireRole} from '../../middlewares/authorizeUser.js';
import Media from '../../models/Media.js';
import Order from '../../models/Order.js';
import Subscription from '../../models/Subscription.js';
import Audit from '../../models/AuditEvent.js';
import {httpError} from '../../utils/security.js';
const router=express.Router();router.use(authorizeUser,requireRole('admin'));
const action=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const id=value=>{if(!mongoose.isValidObjectId(value))throw httpError(400,'Invalid ID.');return value;};
const pick=(body,keys)=>Object.fromEntries(keys.filter(k=>body[k]!==undefined).map(k=>[k,body[k]]));
async function audited(req,action,target,fields,mutation){const session=await mongoose.startSession();let result;try{await session.withTransaction(async()=>{result=await mutation(session);await Audit.create([{actor:req.user.userId,action,target,fields,details:{note:typeof req.body.note==='string'?req.body.note.slice(0,3000):undefined}}],{session});});return result;}finally{await session.endSession();}}
router.get('/overview',action(async(req,res)=>{
 const [applications,review,processing,published,orders,artists]=await Promise.all([Application.countDocuments({status:'pending'}),Media.countDocuments({reviewStatus:'pending'}),Media.countDocuments({transcodingStatus:{$in:['pending','processing']}}),Media.countDocuments({isPublished:true,reviewStatus:'approved'}),Order.countDocuments({status:'paid'}),ReleaseArtist.countDocuments({isActive:true})]);res.json({data:{applications,review,processing,published,orders,artists}});
}));
router.get('/artists',action(async(req,res)=>res.json({data:await ReleaseArtist.find().select('name bio ownerId isActive').sort({updatedAt:-1}).limit(100).lean()})));
router.post('/artists/:id/link-owner',action(async(req,res)=>{
 const artistId=id(req.params.id),email=typeof req.body.email==='string'?req.body.email.trim().toLowerCase():'';
 if(!email||typeof req.body.note!=='string'||!req.body.note.trim()||req.body.note.length>3000)throw httpError(400,'Supply the verified account email and explain the ownership decision.');
 await audited(req,'artist.owner.approve',artistId,['ownerId','role'],async session=>{
  const artist=await ReleaseArtist.findById(artistId).session(session);if(!artist||artist.ownerId)throw httpError(409,'Only an unlinked legacy artist can be linked here.');
  const user=await User.findOne({email,isEmailVerified:true,isDeleted:{$ne:true},isBan:{$ne:true},isDeactivated:{$ne:true}}).session(session);
  if(!user||user.role==='admin')throw httpError(409,'Choose an available verified user or artist account.');
  if(await ReleaseArtist.exists({ownerId:user._id}).session(session))throw httpError(409,'This account already owns an artist profile.');
  artist.ownerId=user._id;artist.isActive=true;await artist.save({session});user.role='artist';await user.save({session});
 });res.json({data:{linked:true}});
}));
router.post('/artists/:id/suspend',action(async(req,res)=>{
 const artistId=id(req.params.id);if(typeof req.body.note!=='string'||!req.body.note.trim()||req.body.note.length>3000)throw httpError(400,'Explain the suspension.');
 await audited(req,'artist.suspend',artistId,['isActive'],async session=>{const artist=await ReleaseArtist.findById(artistId).session(session);if(!artist?.ownerId)throw httpError(409,'Link this legacy artist to an account before suspension.');artist.isActive=false;await artist.save({session});await User.updateOne({_id:artist.ownerId,role:'artist'},{$set:{role:'user'}},{session});await Media.updateMany({uploadedBy:artist.ownerId},{$set:{isPublished:false,isActive:false,reviewStatus:'changes_requested',reviewNote:req.body.note},$inc:{reviewRevision:1}},{session});});res.json({data:{suspended:true}});
}));
router.post('/products',action(async(req,res)=>{
 const patch=pick(req.body,['name','description','price','stock','category','isActive','sizeGuide']);
 for(const key of ['name','description','category'])if(typeof patch[key]!=='string'||!patch[key].trim())throw httpError(400,'Name, description and category are required.');
 if(!Number.isFinite(patch.price)||patch.price<0||!Number.isInteger(patch.stock)||patch.stock<0)throw httpError(400,'Enter a valid price and whole-number stock.');
 const productId=new mongoose.Types.ObjectId();const item=await audited(req,'product.create',productId,Object.keys(patch),async session=>(await Product.create([{_id:productId,...patch,images:[],isActive:patch.isActive===true}],{session}))[0]);res.status(201).json({data:item});
}));
router.post('/plans',action(async(req,res)=>{
 const patch=pick(req.body,['name','price','description','durationMonths','appleProductId','googleProductId','capabilities']);
 if(!['Free','Premium','Premium+'].includes(patch.name)||typeof patch.description!=='string'||!patch.description.trim()||!Number.isFinite(patch.price)||patch.price<0||!Number.isInteger(patch.durationMonths)||patch.durationMonths<0)throw httpError(400,'Enter a supported name, description, price and duration.');
 if(patch.capabilities){for(const key of ['musicStream','movieStream','audioDownload','videoDownload'])if(typeof patch.capabilities[key]!=='boolean')throw httpError(400,'Capability switches must be booleans.');if(![480,720,1080].includes(patch.capabilities.maxVideoHeight))throw httpError(400,'Choose a supported resolution.');}
 const planId=new mongoose.Types.ObjectId();const plan=await audited(req,'plan.create',planId,Object.keys(patch),async session=>(await Subscription.create([{_id:planId,...patch,isActive:false,currency:'USD'}],{session}))[0]);res.status(201).json({data:plan});
}));
router.get('/products',action(async(req,res)=>res.json({data:await Product.find().sort({updatedAt:-1}).limit(100).lean()})));
router.patch('/products/:id',action(async(req,res)=>{
 if(typeof req.body.updatedAt!=='string'||!Number.isFinite(Date.parse(req.body.updatedAt)))throw httpError(400,'Refresh the product before saving.');
 const productId=id(req.params.id),patch=pick(req.body,['name','description','price','stock','category','isActive','sizeGuide']);
 for(const key of ['price','stock'])if(patch[key]!==undefined&&(!Number.isFinite(patch[key])||patch[key]<0||(key==='stock'&&!Number.isInteger(patch[key]))))throw httpError(400,'Price and stock must be nonnegative; stock must be a whole number.');
 const item=await audited(req,'product.update',productId,Object.keys(patch),async session=>{const value=await Product.findOneAndUpdate({_id:productId,updatedAt:req.body.updatedAt},{$set:patch},{new:true,runValidators:true,session});if(!value)throw httpError(409,'Product changed. Refresh before saving.');return value;});res.json({data:item});
}));
router.get('/plans',action(async(req,res)=>res.json({data:await Subscription.find().sort({price:1}).lean()})));
router.get('/media',action(async(req,res)=>{const page=Math.max(1,Math.min(1000,parseInt(req.query.page,10)||1));res.json({data:await Media.find(req.query.status?{reviewStatus:{$eq:String(req.query.status)}}:{}).sort({_id:-1}).skip((page-1)*30).limit(30)});}));
router.get('/media/:id',action(async(req,res)=>{const media=await Media.findById(id(req.params.id)).populate('relatedMediaIds','title').populate('relatedProductIds','name');if(!media)throw httpError(404,'Media not found.');res.json({data:media});}));
router.patch('/media/:id',action(async(req,res)=>{
 const mediaId=id(req.params.id),patch=pick(req.body,['title','description','genres','tags','language','ageRating','visibility','isPublished','isActive','isPremium','availableFrom','availableUntil','downloadEnabled','lyrics','relatedMediaIds','relatedProductIds']);
 for(const key of ['relatedMediaIds','relatedProductIds'])if(patch[key]!==undefined&&(!Array.isArray(patch[key])||patch[key].length>20||patch[key].some(v=>typeof v!=='string'||!mongoose.isValidObjectId(v))))throw httpError(400,'Related content must contain at most 20 valid IDs.');
 if(req.body.lyricsText!==undefined){try{patch.lyrics=parseLyrics(req.body.lyricsText);}catch(e){throw httpError(400,e.message);}}
 if(patch.lyrics){const lines=patch.lyrics.lines||[];if(lines.length>10000||lines.some((x,i)=>!Number.isFinite(x.time)||x.time<0||typeof x.text!=='string'||x.text.length>1000||(i>0&&x.time<lines[i-1].time)))throw httpError(400,'Lyrics must have ordered nonnegative timestamps.');}
 const media=await audited(req,'media.update',mediaId,Object.keys(patch),async session=>{const item=await Media.findById(mediaId).session(session);if(!item)throw httpError(404,'Media not found.');if(item.reviewStatus==='pending')throw httpError(409,'Decide the pending review before editing this title.');Object.assign(item,patch);if(patch.isPublished===true){if(!item.isActive)throw httpError(409,'Enable content availability before publishing.');item.reviewStatus='approved';item.reviewedBy=req.user.userId;item.reviewedAt=new Date();}item.reviewRevision=(item.reviewRevision||0)+1;if(item.isPublished&&item.transcodingStatus!=='completed')throw httpError(409,'Complete ingest before publishing.');if(item.availableFrom&&item.availableUntil&&item.availableUntil<=item.availableFrom)throw httpError(400,'Invalid availability window.');return item.save({session});});res.json({data:media});
}));
router.put('/plans/:id',action(async(req,res)=>{
 const planId=id(req.params.id),patch=pick(req.body,['name','price','currency','description','features','durationMonths','isActive','planLevel','capabilities','appleProductId','googleProductId']);
 for(const key of ['price','durationMonths'])if(patch[key]!==undefined&&(!Number.isFinite(patch[key])||patch[key]<0||(key==='durationMonths'&&!Number.isInteger(patch[key]))))throw httpError(400,'Enter a valid nonnegative price and whole-month duration.');
 if(patch.capabilities){for(const key of ['musicStream','movieStream','audioDownload','videoDownload'])if(typeof patch.capabilities[key]!=='boolean')throw httpError(400,'Capability switches must be booleans.');if(![480,720,1080].includes(patch.capabilities.maxVideoHeight))throw httpError(400,'Choose a supported video resolution.');}
 const result=await audited(req,'plan.update',planId,Object.keys(patch),async session=>{const plan=await Subscription.findById(planId).session(session)||new Subscription({_id:planId});Object.assign(plan,patch);return plan.save({session});});res.json({data:result});
}));
router.get('/orders',action(async(req,res)=>res.json({data:await Order.find().sort({createdAt:-1}).limit(100)})));
router.patch('/orders/:id',action(async(req,res)=>{
 const orderId=id(req.params.id);const{status,trackingNumber}=req.body;if(!['shipped','delivered'].includes(status))throw httpError(400,'Invalid fulfillment status.');if(status==='shipped'&&(typeof trackingNumber!=='string'||!trackingNumber.trim()||trackingNumber.length>200))throw httpError(400,'Tracking number required.');
 const order=await audited(req,'order.fulfill',orderId,['status','trackingNumber'],async session=>{const item=await Order.findOneAndUpdate({_id:orderId,status:status==='shipped'?'paid':'shipped'},{$set:{status,...(trackingNumber?{trackingNumber}: {})}},{new:true,runValidators:true,session});if(!item)throw httpError(409,'Order cannot transition to that state.');return item;});res.json({data:order});
}));
router.post('/orders/:id/notify',action(async(req,res)=>{const order=await Order.findById(id(req.params.id));if(!order||!['shipped','delivered'].includes(order.status))throw httpError(409,'Order is not shipped or delivered.');res.json({data:await queuePush({eventKey:`order:${order.id}:${order.status}`,category:'orders',title:'Order update',body:'Open MusicApp to view your order status.',data:{type:'orders'},userId:order.user})});}));
router.post('/media/:id/announce',action(async(req,res)=>{if(process.env.PUSH_ENABLED!=='true')throw httpError(503,'Notifications are awaiting developer setup.');const media=await Media.findOne({_id:id(req.params.id),...publicMedia()});if(!media)throw httpError(409,'Publish an available title first.');res.json({data:await queuePush({artistIds:(await ReleaseArtist.find({media:media._id,isActive:true}).select('_id').lean()).map(x=>x._id),eventKey:`release:${media.id}`,category:'releases',title:'New release',body:'A new title is available in MusicApp.',data:{type:'media',id:media.id}})});}));
router.get('/audit',action(async(req,res)=>res.json({data:await Audit.find().sort({createdAt:-1}).limit(100)})));
export default router;
