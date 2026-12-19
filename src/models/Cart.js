import mongoose from "mongoose";
const { Schema } = mongoose;

const CartSchema = new Schema({
  items: [{
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
    },
    quantity: { type: Number, required: true, min: 1 },
    size: { type: String, default: '' },
    color: { type: String, default: '' },
  }],
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'UserAuth',
    required: true,
  },
  recoveryNotifiedAt: { type: Date, default: null },
  recoveryCount: { type: Number, default: 0, min: 0 },
}, { timestamps: true, optimisticConcurrency: true });
CartSchema.index({ user: 1 }, { unique: true });


// Export the Cart model
const Cart = mongoose.model('Cart', CartSchema);
export default Cart; // ✅ Use ESM export