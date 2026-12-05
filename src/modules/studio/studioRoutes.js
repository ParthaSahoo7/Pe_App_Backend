import express from 'express';
import mongoose from 'mongoose';
import {S3Client,GetObjectCommand} from '@aws-sdk/client-s3';
import {getSignedUrl} from '@aws-sdk/s3-request-presigner';
import authorizeUser,{requireRole} from '../../middlewares/authorizeUser.js';
import Application from '../../models/ArtistApplication.js';
import Artist from '../../models/Artist.js';
import Media from '../../models/Media.js';
import User from '../../models/UserAuth.js';
import Audit from '../../models/AuditEvent.js';
import {httpError} from '../../utils/security.js';
import {parseLyrics} from '../../domain/lyrics.js';
import Album from '../../models/Album.js';
import {recalculateAlbumMetrics} from '../album/albumServices.js';
import studioAlbumRoutes from '../album/studioAlbumRoutes.js';
const router=express.Router();router.use(authorizeUser);
router.use('/albums', studioAlbumRoutes);
const action=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const id=value=>{if(typeof value!=='string'||!mongoose.isValidObjectId(value))throw httpError(400,'Invalid ID.');return value;};
const text=(value,name,max,required=false)=>{if(typeof value!=='string'||value.length>max||(required&&!value.trim()))throw httpError(400,`Enter a valid ${name}.`);return value.trim();};
const page=req=>Math.max(1,Math.min(1000,parseInt(req.query.page,10)||1));
const safeFields='-s3KeyOriginal -downloadS3Key -downloadRenditions -uploadId -mediaConvertJobId -mediaUrl';
async function creator(req){if(req.user.role==='admin')return; if(req.user.role!=='artist'||!await Artist.exists({ownerId:req.user.userId,isActive:true}))throw httpError(403,'An approved artist account is required.');}
async function transaction(req, actionName, target, fn) {
  return mongoose.connection.transaction(async session => {
    const result = await fn(session);
    const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || req.ip;
    const userAgent = req.headers['user-agent'] || undefined;
    await Audit.create([{
      actor: req.user.userId,
      action: actionName,
      target: String(target),
      targetType: typeof actionName === 'string' ? actionName.split('.')[0] : 'studio',
      targetTitle: result?.title || result?.stageName || result?.name || undefined,
      fields: [],
      ip: clientIp,
      userAgent,
      details: {
        note: typeof req.body.note === 'string' ? req.body.note.slice(0, 3000) : undefined,
        revision: req.body.revision,
      },
    }], { session });
    return result;
  }).catch(error => {
    if (error.code === 11000) throw httpError(409, 'An artist name or application already exists. Refresh and check the details.');
    throw error;
  });
}
router.get('/me',action(async(req,res)=>res.json({data:{role:req.user.role,application:await Application.findOne({userId:req.user.userId}).lean(),artist:await Artist.findOne({ownerId:req.user.userId}).select('name bio isActive profilePicture genres socialLinks').lean()}})));
router.put('/application',action(async(req,res)=>{
 if(req.user.role==='admin')throw httpError(400,'Administrators do not need to apply.');
 const stageName=text(req.body.stageName,'artist name',100,true),bio=text(req.body.bio,'biography',5000,true),portfolioUrl=text(req.body.portfolioUrl||'','portfolio URL',2000);
 if(portfolioUrl){try{if(new URL(portfolioUrl).protocol!=='https:')throw Error();}catch{throw httpError(400,'Use an HTTPS portfolio URL.');}}
 if(req.body.rightsConfirmed!==true)throw httpError(400,'Confirm that you can submit this content.');
 const profilePicture=typeof req.body.profilePicture==='string'&&req.body.profilePicture.trim()?req.body.profilePicture.trim().slice(0,2000):'';
 if(profilePicture){try{if(!['http:','https:'].includes(new URL(profilePicture).protocol))throw Error();}catch{throw httpError(400,'Enter a valid profile picture URL.');}}
 const genres=Array.isArray(req.body.genres)?req.body.genres.filter(g=>typeof g==='string'&&g.trim()).map(g=>g.trim().toLowerCase().slice(0,50)).slice(0,20):[];
 const socialLinks={};
 if(req.body.socialLinks&&typeof req.body.socialLinks==='object'&&!Array.isArray(req.body.socialLinks)){
  for(const k of ['spotify','instagram','twitter','youtube','website']){
   if(typeof req.body.socialLinks[k]==='string'&&req.body.socialLinks[k].trim()){
    socialLinks[k]=req.body.socialLinks[k].trim().slice(0,500);
   }
  }
 }
 await transaction(req,'artist.application.submit',req.user.userId,async session=>{
  const previous=await Application.findOne({userId:req.user.userId}).session(session);
  if(previous?.status==='pending')throw httpError(409,'Your application is already awaiting review.');
  const appData={stageName,bio,portfolioUrl,profilePicture:profilePicture||undefined,genres,socialLinks,rightsConfirmed:true,status:'pending',reviewNote:'',reviewedAt:null,reviewedBy:null};
  if(previous){Object.assign(previous,appData,{revision:previous.revision+1});await previous.save({session});}
  else await Application.create([{userId:req.user.userId,...appData}],{session});
 });res.json({data:{submitted:true}});
}));
router.get('/content',action(async(req,res)=>{await creator(req);res.json({data:await Media.find({uploadedBy:req.user.userId}).select(safeFields).sort({updatedAt:-1,_id:-1}).skip((page(req)-1)*30).limit(30).lean()});}));
router.get('/content/:id',action(async(req,res)=>{await creator(req);const item=await Media.findOne({_id:id(req.params.id),uploadedBy:req.user.userId}).select(safeFields).lean();if(!item)throw httpError(404,'Content not found.');res.json({data:item});}));
router.patch('/content/:id',action(async(req,res)=>{
 await creator(req);const mediaId=id(req.params.id);const patch={};
 for(const [key,max] of [['title',200],['description',10000],['language',100],['thumbnailUrl',2000]])if(req.body[key]!==undefined)patch[key]=text(req.body[key],key,max,key==='title');
 if(patch.thumbnailUrl){try{if(new URL(patch.thumbnailUrl).protocol!=='https:')throw Error();}catch{throw httpError(400,'Use an HTTPS artwork URL.');}}
 if(req.body.lyricsText!==undefined){try{patch.lyrics=parseLyrics(req.body.lyricsText);}catch(e){throw httpError(400,e.message);}}
 const item=await transaction(req,'content.draft.edit',mediaId,async session=>{
  const doc=await Media.findOne({_id:mediaId,uploadedBy:req.user.userId}).session(session);if(!doc)throw httpError(404,'Content not found.');
  if(doc.reviewStatus==='pending')throw httpError(409,'Withdraw the submission before editing.');
  Object.assign(doc,patch,{reviewStatus:'draft',isPublished:false,visibility:'private',reviewRevision:(doc.reviewRevision||0)+1});await doc.save({session});return {saved:true};
 });res.json({data:item});
}));
router.post('/content/:id/submit',action(async(req,res)=>{
 await creator(req);const mediaId=id(req.params.id);
 await transaction(req,'content.submit',mediaId,async session=>{
  const doc=await Media.findOne({_id:mediaId,uploadedBy:req.user.userId}).session(session);if(!doc)throw httpError(404,'Content not found.');
  if(!['draft','changes_requested','rejected'].includes(doc.reviewStatus))throw httpError(409,'This content cannot be submitted in its current state.');
  if(doc.transcodingStatus!=='completed')throw httpError(409,'Wait for media processing to complete.');
  if(!doc.title?.trim()||!doc.description?.trim())throw httpError(400,'Add a title and description before submitting.');
  Object.assign(doc,{reviewStatus:'pending',reviewRevision:(doc.reviewRevision||0)+1,submittedAt:new Date(),reviewNote:'',isPublished:false,visibility:'private'});await doc.save({session});
 });res.json({data:{submitted:true}});
}));
router.post('/content/:id/withdraw',action(async(req,res)=>{
 await creator(req);const mediaId=id(req.params.id);
 await transaction(req,'content.withdraw',mediaId,async session=>{const doc=await Media.findOneAndUpdate({_id:mediaId,uploadedBy:req.user.userId,reviewStatus:'pending'},{$set:{reviewStatus:'draft',isPublished:false,visibility:'private'},$inc:{reviewRevision:1}},{session});if(!doc)throw httpError(409,'This submission is no longer pending.');});res.json({data:{withdrawn:true}});
}));
router.post('/content/:id/preview',action(async(req,res)=>{
 await creator(req);const item=await Media.findOne({_id:id(req.params.id),...(req.user.role==='admin'?{}:{uploadedBy:req.user.userId})}).lean();
 if(!item)throw httpError(404,'Content not found.');const key=item.downloadRenditions?.[0]?.key||item.downloadS3Key||item.s3KeyOriginal;
 if(!key)throw httpError(409,'No preview file is available.');
 const url=await getSignedUrl(new S3Client({region:process.env.AWS_REGION}),new GetObjectCommand({Bucket:process.env.AWS_S3_BUCKET,Key:key}),{expiresIn:300});
 res.json({data:{url,type:item.type,title:item.title,expiresAt:new Date(Date.now()+300000).toISOString()}});
}));
router.get('/applications',requireRole('admin'),action(async(req,res)=>{const status=req.query.status||'pending';if(!['pending','approved','rejected','changes_requested'].includes(status))throw httpError(400,'Invalid status.');res.json({data:await Application.find({status}).populate('userId','username email').sort({updatedAt:1,_id:1}).skip((page(req)-1)*30).limit(30).lean()});}));
router.post('/applications/:id/review',requireRole('admin'),action(async(req,res)=>{
 const applicationId=id(req.params.id),{decision,revision}=req.body,note=text(req.body.note||'','review note',3000);
 if(!['approved','changes_requested','rejected'].includes(decision)||!Number.isInteger(revision))throw httpError(400,'Invalid review decision.');
 if(decision!=='approved'&&!note)throw httpError(400,'Explain the decision for the applicant.');
 await transaction(req,`artist.application.${decision}`,applicationId,async session=>{
  const application=await Application.findOne({_id:applicationId,status:'pending',revision}).session(session);if(!application)throw httpError(409,'Application changed. Refresh before reviewing.');
  if(String(application.userId)===req.user.userId)throw httpError(403,'You cannot approve your own application.');
  if(decision==='approved'){
   const user=await User.findById(application.userId).session(session);if(!user||user.role==='admin'||user.isBan||user.isDeleted||user.isDeactivated)throw httpError(409,'Applicant account is unavailable.');
   const artistUpdate={name:application.stageName,bio:application.bio,isActive:true};
   if(application.profilePicture)artistUpdate.profilePicture=application.profilePicture;
   if(Array.isArray(application.genres)&&application.genres.length)artistUpdate.genres=application.genres;
   if(application.socialLinks)artistUpdate.socialLinks=application.socialLinks;
   await Artist.findOneAndUpdate({ownerId:user._id},{$set:artistUpdate},{upsert:true,runValidators:true,session});
   user.role='artist';await user.save({session});
  }
  Object.assign(application,{status:decision,reviewNote:note,reviewedBy:req.user.userId,reviewedAt:new Date()});await application.save({session});
 });res.json({data:{reviewed:true}});
}));
router.post('/reviews/:id',requireRole('admin'),action(async(req,res)=>{
 const mediaId=id(req.params.id),{decision,revision}=req.body,note=text(req.body.note||'','review note',3000);
 if(!['approved','changes_requested','rejected'].includes(decision)||!Number.isInteger(revision))throw httpError(400,'Invalid review decision.');
 for(const key of ['isPremium','downloadEnabled'])if(req.body[key]!==undefined&&typeof req.body[key]!=='boolean')throw httpError(400,'Publication options must be booleans.');
 if(decision!=='approved'&&!note)throw httpError(400,'Explain the decision for the artist.');
 await transaction(req,`content.${decision}`,mediaId,async session=>{
  const doc=await Media.findOne({_id:mediaId,reviewStatus:'pending',reviewRevision:revision}).session(session);if(!doc)throw httpError(409,'Submission changed. Refresh before reviewing.');
  if(decision==='approved'&&doc.transcodingStatus!=='completed')throw httpError(409,'Processing must finish before publication.');
  if(decision==='approved'&&doc.uploaderType==='artist'&&!await Artist.exists({ownerId:doc.uploadedBy,isActive:true}).session(session))throw httpError(409,'Artist account is unavailable.');
  if(decision==='approved')for(const key of ['isPremium','downloadEnabled'])if(req.body[key]!==undefined)doc[key]=req.body[key];
  Object.assign(doc,{...(decision==='approved'?{isActive:true}:{}),reviewStatus:decision,reviewNote:note,reviewedAt:new Date(),reviewedBy:req.user.userId,isPublished:decision==='approved',visibility:decision==='approved'?'public':'private'});await doc.save({session});
  if(decision==='approved')await Artist.updateOne({ownerId:doc.uploadedBy},{$addToSet:{media:doc._id}},{session});
  if(doc.albumId){const parentAlbum=await Album.findById(doc.albumId).session(session);if(parentAlbum){await recalculateAlbumMetrics(parentAlbum,session);await parentAlbum.save({session});}}
 });res.json({data:{reviewed:true}});
}));
export default router;
