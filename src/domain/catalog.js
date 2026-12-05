export const publicMedia = () => ({reviewStatus:'approved',isActive:true,isPublished:true,visibility:'public',transcodingStatus:'completed',
 $and:[{$or:[{availableFrom:null},{availableFrom:{$lte:new Date()}}]},{$or:[{availableUntil:null},{availableUntil:{$gt:new Date()}}]}]});

export const publicAlbum = () => ({
 reviewStatus: 'approved',
 isActive: { $ne: false },
 isDeleted: { $ne: true },
 isPublished: true,
 visibility: 'public',
 $and: [
  { $or: [{ availableFrom: null }, { availableFrom: { $lte: new Date() } }] },
  { $or: [{ availableUntil: null }, { availableUntil: { $gt: new Date() } }] },
 ],
});
