// const mongoose = require('mongoose');
// const { Schema } = mongoose;
import mongoose from 'mongoose';
const { Schema } = mongoose;
const ArtistSchema = new Schema({
  ownerId: {type:Schema.Types.ObjectId,ref:"UserAuth"},
  name: {
    type: String,
    required: true,
    trim: true,
  },
  bio: {
    type: String,
    trim: true,
  },
  profilePicture: {
    type: String, 
    trim: true,
  },
  socialLinks: {
    type: Map,
    of: String, 
  },
  media:{
    type: [Schema.Types.ObjectId], 
    ref: 'Media', 
    default: [],
  },
  genres: {
    type: [String], 
    default: [],
  },
  isActive: {
    type: Boolean,
    default: true, 
  },
  tourDates: [{
    city: { type: String, required: true },
    venue: { type: String, required: true },
    date: { type: Date, required: true },
    ticketUrl: { type: String, default: '' },
    status: { type: String, enum: ['On Sale', 'Selling Fast', 'Sold Out'], default: 'On Sale' }
  }],
  communityPosts: [{
    title: { type: String, required: true },
    content: { type: String, required: true },
    mediaUrl: { type: String, default: '' },
    likesCount: { type: Number, default: 0 },
    createdAt: { type: Date, default: Date.now }
  }],
}, { timestamps: true });   

ArtistSchema.index({ownerId:1},{unique:true,partialFilterExpression:{ownerId:{$type:"objectId"}}});
ArtistSchema.index({ name: 1 }, { unique: true });  

const Artist = mongoose.model('Artist', ArtistSchema);
export default Artist; // ✅ Use ESM export
