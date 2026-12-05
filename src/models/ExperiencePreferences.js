import mongoose from 'mongoose';
const schema = new mongoose.Schema({
 userId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
 releaseNotifications:{type:Boolean,default:false},
 orderNotifications:{type:Boolean,default:false},
 liveNotifications:{type:Boolean,default:true},
 promoNotifications:{type:Boolean,default:false},
 saveHistory: { type: Boolean, default: true },
 recommendations: { type: Boolean, default: true },
}, { timestamps: true });
export default mongoose.model('ExperiencePreferences', schema);
