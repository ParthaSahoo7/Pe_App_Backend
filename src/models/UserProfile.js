// const mongoose = require('mongoose')
// const { Schema } = mongoose;
import mongoose from 'mongoose';
const { Schema } = mongoose;

const UserProfileSchema = new mongoose.Schema({
    userId:{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'UserAuth',
        required: true,
        unique: true
    },
    bio: {
        type: String,
        default: ''
    },
    avatarUrl: {
        type: String,
        default: ''
    },
    isVerified: {
        type: Boolean,
        default: false
    },
    status : {
        type: String,
        enum: ['active','deactivated','suspended','deleted'],
        default: 'active'
    },
    role: {
        type: String,
        enum: ['user','admin','artist'],
        default: 'user'
    },
    preferences: {
        type: Object,
        default: {}
    },
    language: {
        type: String,
        default: 'en'
    },
    theme: {
        type: String,
        enum: ['light','dark'], 
        default: 'dark'
    },
    socialLinks: {
        type: Object,
        default: {}
    },
    loyaltyPoints: {
        type: Number,
        default: 100
    },
    loyaltyTier: {
        type: String,
        enum: ['Bronze', 'Silver', 'Gold', 'VIP Platinum'],
        default: 'Bronze'
    }
},{timestamps:true});

const UserProfile = mongoose.model("UserProfile", UserProfileSchema);

export default UserProfile; // ✅ Use ESM export