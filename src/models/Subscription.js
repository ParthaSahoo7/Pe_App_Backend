import mongoose from 'mongoose';
const { Schema } = mongoose;

const SubscriptionSchema = new Schema({
    planLevel: { type: Number, default: 0 },
    capabilities: {
      musicStream: { type: Boolean, default: false }, movieStream: { type: Boolean, default: false },
      audioDownload: { type: Boolean, default: false }, videoDownload: { type: Boolean, default: false },
      maxVideoHeight: { type: Number, default: 480 },
    },
    appleProductId: String,
    googleProductId: String,
    name: {
        type: String,
        required: true,
        unique: true,
        enum: ['Free', 'Premium', 'Premium+'],
        trim: true
    },
    price: {
        type: Number,
        required: true,
        min: 0
    },
    currency: {
        type: String,
        required: true,
        default: 'USD',
        trim: true
    },
    description: {
        type: String,
        required: true,
        trim: true
    },
    features: [{
        type: String,
        trim: true
    }],
    durationMonths: {
        type: Number,
        required: true,
        min: 0
    },
    isActive: {
        type: Boolean,
        default: true
    },
    stripePriceId: {
        type: String,
        required: false
    }
}, { timestamps: true });

const Subscription = mongoose.model('Subscription', SubscriptionSchema);

export default Subscription;