// const mongoose = require('mongoose');
import mongoose from 'mongoose';
// const { Schema } = mongoose;
const { Schema } = mongoose;

const PasswordResetTokenSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'UserAuth'
    },
    token: {
        type: String,
        required: true
    },
    expiresAt: {
        type: Date,
        required: true
    },
    attempts: { type: Number, default: 0 },
    isUsed: {
        type: Boolean,
        default: false
    }
},{timestamps:true})

const PasswordResetToken = mongoose.model('PasswordResetToken', PasswordResetTokenSchema);

export default PasswordResetToken; // ✅ Use ESM export