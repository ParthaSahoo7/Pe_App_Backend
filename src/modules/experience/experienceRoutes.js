import Artist from '../../models/Artist.js';
import Follow from '../../models/UserFollowArtist.js';
import { publicAlbum, publicMedia } from '../../domain/catalog.js';
import express from 'express';
import mongoose from 'mongoose';
import authorizeUser from '../../middlewares/authorizeUser.js';
import Media from '../../models/Media.js';
import Album from '../../models/Album.js';
import SavedAlbum from '../../models/SavedAlbum.js';
import { resolveAlbumListCovers } from '../album/albumServices.js';
import Product from '../../models/Products.js';
import Wishlist from '../../models/ProductWishlist.js';
import Favourite from '../../models/Favourite.js';
import WatchLater from '../../models/WatchLater.js';
import MediaReaction from '../../models/MediaReaction.js';
import Progress from '../../models/PlaybackProgress.js';
import WatchingHistory from '../../models/WatchingHistory.js';
import Preferences from '../../models/ExperiencePreferences.js';
import { httpError } from '../../utils/security.js';
import { getBlockedContext } from '../safety/safetyHelpers.js';
const router = express.Router();
const action = fn => (req,res,next) => Promise.resolve(fn(req,res)).catch(next);
const id = value => { if(typeof value!=='string'||!mongoose.isValidObjectId(value))throw httpError(400,'Invalid ID.');return value; };
const mediaFields='title type thumbnailUrl isPremium genres tags duration language';
const productFields='name description price compareAtPrice images stock category sizeGuide';

// Public Catalog Search (Accessible to Guests and Authenticated Users)
router.get('/search',action(async(req,res)=>{
 const q=typeof req.query.q==='string'?req.query.q.trim().slice(0,100):'';
 const type=typeof req.query.type==='string'?req.query.type:'';
 if(!['','music','movie','podcast','product','album'].includes(type))throw httpError(400,'Invalid search category.');
 const page=Math.min(1000,Math.max(1,parseInt(req.query.page,10)||1)),limit=20;
 const pattern=q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const mediaExcluded = type==='product' || type==='album';
 const pipeline=[{$match:{...publicMedia(),...(type&&!mediaExcluded?{type}:{}),...(mediaExcluded?{_id:null}:{}),...(q?{title:{$regex:pattern,$options:'i'}}:{})}},
  {$project:{title:1,thumbnailUrl:1,type:1,isPremium:1,createdAt:1,kind:{$literal:'media'}}}];
 if(!type||type==='product')pipeline.push({$unionWith:{coll:Product.collection.name,pipeline:[{$match:{isActive:{$ne:false},...(q?{name:{$regex:pattern,$options:'i'}}:{})}},{$project:{title:'$name',thumbnailUrl:{$arrayElemAt:['$images',0]},type:{$literal:'product'},kind:{$literal:'product'},price:1,stock:1,createdAt:1}}]}});
 if(!type||type==='album')pipeline.push({$unionWith:{coll:Album.collection.name,pipeline:[{$match:{...publicAlbum(),...(q?{$or:[{title:{$regex:pattern,$options:'i'}},{artistName:{$regex:pattern,$options:'i'}}]}:{})}},{$project:{title:1,thumbnailUrl:'$coverUrl',type:{$literal:'album'},kind:{$literal:'album'},albumType:1,artistName:1,trackCount:1,isPremium:1,createdAt:1}}]}});
 pipeline.push({$sort:{createdAt:-1,kind:1,_id:1}},{$skip:(page-1)*limit},{$limit:limit+1});
 const items=await Media.aggregate(pipeline).option({maxTimeMS:5000});res.json({data:{items:items.slice(0,limit),hasMore:items.length>limit}});
}));

// Public Related Media & Products
router.get('/related/:mediaId',action(async(req,res)=>{
 const media=await Media.findOne({_id:id(req.params.mediaId),...publicMedia()}).select('relatedMediaIds relatedProductIds').lean();
 if(!media)throw httpError(404,'Content unavailable.');
 const [titles,products]=await Promise.all([Media.find({_id:{$in:media.relatedMediaIds||[]},...publicMedia()}).select(mediaFields).limit(20).lean(),Product.find({_id:{$in:media.relatedProductIds||[]},isActive:{$ne:false}}).select(productFields).limit(20).lean()]);
 res.json({data:{titles,products}});
}));

// User Protected Experience Endpoints
router.use(authorizeUser);
router.get('/artists/following',action(async(req,res)=>{
 const ctx=await getBlockedContext(req.user.userId);
 const follows=await Follow.find({userId:req.user.userId,isActive:true,artistId:{$nin:ctx.blockedArtistIds}}).sort({followedAt:-1}).limit(100).populate({path:'artistId',match:{isActive:true,ownerId:{$nin:ctx.blockedUserIds}},select:'name bio profilePicture'}).lean();
 res.json({data:follows.filter(x=>x.artistId)});
}));
router.get('/artists/:artistId/follow',action(async(req,res)=>res.json({data:{following:!!await Follow.exists({userId:req.user.userId,artistId:id(req.params.artistId),isActive:true})}})));
router.put('/artists/:artistId/follow',action(async(req,res)=>{
 const artistId=id(req.params.artistId);
 if(!await Artist.exists({_id:artistId,isActive:true}))throw httpError(404,'Artist unavailable.');
 const query={userId:req.user.userId,artistId};
 try{await Follow.updateOne(query,{$set:{isActive:true},$setOnInsert:{followedAt:new Date()}},{upsert:true});}catch(e){if(e.code!==11000)throw e;await Follow.updateOne(query,{$set:{isActive:true}});}
 res.json({data:{following:true}});
}));
router.delete('/artists/:artistId/follow',action(async(req,res)=>{await Follow.updateOne({userId:req.user.userId,artistId:id(req.params.artistId)},{$set:{isActive:false}});res.json({data:{following:false}});}));
router.get('/albums/saved',action(async(req,res)=>{
 const saved=await SavedAlbum.find({userId:req.user.userId}).sort({createdAt:-1}).limit(100).populate({path:'albumId',match:publicAlbum(),populate:{path:'artist',select:'name profilePicture'}}).lean();
 const albums=saved.map(s=>s.albumId).filter(Boolean).map(a=>({...a,artistName:a.artistName||a.artist?.name||''}));
 res.json({data:await resolveAlbumListCovers(albums)});
}));
router.put('/albums/:albumId/save',action(async(req,res)=>{
 const albumId=id(req.params.albumId);
 const album=await Album.findOne({_id:albumId,...publicAlbum()}).select('_id').lean();
 if(!album)throw httpError(404,'Album unavailable.');
 const existing=await SavedAlbum.exists({userId:req.user.userId,albumId});
 if(!existing){
  try{await SavedAlbum.create({userId:req.user.userId,albumId});await Album.updateOne({_id:albumId},{$inc:{likesCount:1}});}catch(e){if(e.code!==11000)throw e;}
 }
 res.json({data:{saved:true}});
}));
router.delete('/albums/:albumId/save',action(async(req,res)=>{
 const albumId=id(req.params.albumId);
 const deleted=await SavedAlbum.findOneAndDelete({userId:req.user.userId,albumId});
 if(deleted)await Album.updateOne({_id:albumId,likesCount:{$gt:0}},{$inc:{likesCount:-1}});
 res.json({data:{saved:false}});
}));
router.get('/following-releases',action(async(req,res)=>{
 const ctx=await getBlockedContext(req.user.userId);
 const follows=await Follow.find({userId:req.user.userId,isActive:true,artistId:{$nin:ctx.blockedArtistIds}}).select('artistId').limit(100).lean();
 const artists=await Artist.find({_id:{$in:follows.map(x=>x.artistId)},isActive:true,ownerId:{$nin:ctx.blockedUserIds}}).select('media').lean();
 const items=await Media.find({_id:{$in:artists.flatMap(x=>x.media||[])},uploadedBy:{$nin:ctx.blockedUserIds},...publicMedia()}).select(mediaFields).sort({releaseDate:-1,_id:-1}).limit(30).lean();
 res.json({data:items});
}));
router.get('/preferences',action(async(req,res)=>res.json({data:await Preferences.findOne({userId:req.user.userId}).select('saveHistory recommendations -_id').lean()||{saveHistory:true,recommendations:true}})));
router.patch('/preferences',action(async(req,res)=>{
 const patch={};for(const key of ['saveHistory','recommendations'])if(req.body[key]!==undefined){if(typeof req.body[key]!=='boolean')throw httpError(400,'Preferences must be booleans.');patch[key]=req.body[key];}
 res.json({data:await Preferences.findOneAndUpdate({userId:req.user.userId},{$set:patch},{upsert:true,new:true,runValidators:true}).select('saveHistory recommendations -_id')});
}));
router.delete('/history',action(async(req,res)=>{
 await Promise.all([Progress.deleteMany({userId:req.user.userId}),WatchingHistory.deleteMany({userId:req.user.userId})]);res.json({data:{cleared:true}});
}));
router.delete('/history/:mediaId',action(async(req,res)=>{
 const mediaId=id(req.params.mediaId);await Promise.all([Progress.deleteOne({userId:req.user.userId,mediaId}),WatchingHistory.deleteOne({userId:req.user.userId,mediaId})]);res.json({data:{removed:true}});
}));
router.get('/saved/:mediaId',action(async(req,res)=>{
 const mediaId=id(req.params.mediaId),query={userId:req.user.userId,mediaId};
 const [favorite,watchLater,reaction,mediaStats]=await Promise.all([
  Favourite.exists(query),
  WatchLater.exists(query),
  MediaReaction.findOne(query).select('value').lean(),
  Media.findById(mediaId).select('likeCount dislikeCount sharesCount views').lean(),
 ]);
 res.json({data:{
  favorite:!!favorite,
  watchLater:!!watchLater,
  reaction:reaction?.value||null,
  likeCount:mediaStats?.likeCount||0,
  dislikeCount:mediaStats?.dislikeCount||0,
  sharesCount:mediaStats?.sharesCount||0,
  views:mediaStats?.views||0,
 }});
}));
router.get('/wishlist',action(async(req,res)=>{
 const items=await Wishlist.find({userId:req.user.userId}).sort({createdAt:-1}).limit(100).populate({path:'productId',match:{isActive:{$ne:false}},select:productFields}).lean();
 res.json({data:items.filter(x=>x.productId)});
}));
router.get('/wishlist/:productId',action(async(req,res)=>res.json({data:{saved:!!await Wishlist.exists({userId:req.user.userId,productId:id(req.params.productId)})}})));
router.put('/wishlist/:productId',action(async(req,res)=>{
 const productId=id(req.params.productId);if(!await Product.exists({_id:productId,isActive:{$ne:false}}))throw httpError(404,'Product is unavailable.');
 try{await Wishlist.updateOne({userId:req.user.userId,productId},{$setOnInsert:{userId:req.user.userId,productId}},{upsert:true});}catch(e){if(e.code!==11000)throw e;}
 res.json({data:{saved:true}});
}));
router.delete('/wishlist/:productId',action(async(req,res)=>{await Wishlist.deleteOne({userId:req.user.userId,productId:id(req.params.productId)});res.json({data:{saved:false}});}));

router.get('/recommendations',action(async(req,res)=>{
 const prefs=await Preferences.findOne({userId:req.user.userId}).lean();
 if(prefs?.recommendations===false)return res.json({data:{items:[],personalized:false}});
 const history=prefs?.saveHistory===false?[]:await Progress.find({userId:req.user.userId}).sort({updatedAt:-1}).limit(20).populate({path:'mediaId',select:'genres',match:publicMedia()}).lean();
 const ids=history.filter(x=>x.mediaId).map(x=>x.mediaId._id),genres=[...new Set(history.flatMap(x=>x.mediaId?.genres||[]))].slice(0,20);
 const items=await Media.find({...publicMedia(),_id:{$nin:ids},...(genres.length?{genres:{$in:genres}}:{})}).select(mediaFields).sort({releaseDate:-1,_id:-1}).limit(12).lean();
 res.json({data:{items,personalized:genres.length>0}});
}));
export default router;
