import Artist from '../models/Artist.js';
export default async function approvedUploader(req,res,next){
 try{if(req.user.role==='admin'||req.user.role==='artist'&&await Artist.exists({ownerId:req.user.userId,isActive:true}))return next();res.status(403).json({message:'Administrator-approved artist access is required.'});}catch(e){next(e);}
}
