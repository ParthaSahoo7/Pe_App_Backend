import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAuth', required: true, unique: true },
  stageName: { type: String, required: true, maxlength: 100 },
  bio: { type: String, required: true, maxlength: 5000 },
  portfolioUrl: { type: String, maxlength: 2000 },
  profilePicture: { type: String, maxlength: 2000 },
  genres: { type: [String], default: [] },
  socialLinks: { type: Map, of: String },
  rightsConfirmed: { type: Boolean, required: true },
  status: { type: String, enum: ['pending', 'approved', 'changes_requested', 'rejected'], default: 'pending' },
  revision: { type: Number, default: 1 },
  reviewNote: { type: String, maxlength: 3000 },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAuth' },
  reviewedAt: Date,
}, { timestamps: true });
schema.index({ status: 1, updatedAt: -1 });
export default mongoose.model('ArtistApplication', schema);

