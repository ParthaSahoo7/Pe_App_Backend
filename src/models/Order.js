import mongoose from 'mongoose';
const schema = new mongoose.Schema({
 user: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAuth', required: true, index: true },
 checkoutKey: { type: String, required: true },
 items: [{ product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true }, quantity: { type: Number, min: 1, required: true }, title: String, unitPriceCents: Number, size: { type: String, default: '' }, color: { type: String, default: '' } }],
 totalAmount: { type: Number, required: true, min: 0 }, subtotalCents: Number, shippingCents: Number, taxCents: Number, discountCents: { type: Number, default: 0 }, couponCode: String,
 currency: { type: String, default: 'usd' }, addressSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
 status: { type: String, enum: ['pending', 'paid', 'shipped', 'delivered', 'cancelled', 'refunded', 'completed'], default: 'pending' },
 inventoryReleased: { type: Boolean, default: false },
 taxCalculationId: String, taxTransactionId: String, taxReversalId: String,
 reservationExpiresAt: Date, stripePaymentIntentId: String, trackingNumber: String,
 carrier: { type: String, default: 'USPS' }, trackingUrl: String,
}, { timestamps: true });
schema.index({ user: 1, checkoutKey: 1 }, { unique: true });
export default mongoose.model('Order', schema);
