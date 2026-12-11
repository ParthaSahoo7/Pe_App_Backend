import mongoose from "mongoose";
const { Schema } = mongoose;

const AddressSchema = new Schema({
  name: { type: String, trim: true, default: '' }, // Recipient / address label
  street: { type: String, required: true },        // "123 Main St"
  street2: { type: String },                       // "Apt 4B", optional
  landmark: { type: String },                      // "Near Central Park", optional
  city: { type: String, required: true },
  state: {
    type: String,
    required: true,
    uppercase: true,
    match: [/^[A-Z]{2}$/, 'State should be a 2-letter abbreviation']
  },
  postalCode: {
    type: String,
    required: true,
    match: [/^\d{5}(-\d{4})?$/, 'Invalid ZIP code format']
  },
  country: { type: String, required: true, default: "USA" },
  phoneNumber: {
    type: String,
    required: true,
    match: [/^\+?1?\d{10,15}$/, 'Invalid phone number']
  },
  deliveryInstructions: { type: String },          // Optional delivery notes
  billingSameAsShipping: { type: Boolean, default: true },
  billingAddress: {
    name: { type: String, trim: true, default: '' },
    street: { type: String, trim: true, default: '' },
    street2: { type: String, trim: true, default: '' },
    landmark: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: '' },
    state: { type: String, uppercase: true, trim: true, default: '' },
    postalCode: { type: String, trim: true, default: '' },
    country: { type: String, trim: true, default: 'USA' },
    phoneNumber: { type: String, trim: true, default: '' },
  },
  isDefault: { type: Boolean, default: false },
  isDeleted: { type: Boolean, default: false },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'UserAuth',
    required: true,
    index: true,
  },
}, { timestamps: true });

const Address = mongoose.model('Address', AddressSchema);
export default Address;
