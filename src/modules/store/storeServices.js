import mongoose from 'mongoose';
import Product from '../../models/Products.js';
import Cart from '../../models/Cart.js';
import Order from '../../models/Order.js';
import Address from '../../models/Address.js';
import { httpError } from '../../utils/security.js';
import { quantity, orderLines } from '../../domain/commerce.js';
import Coupon from '../../models/Coupon.js';
import ProductReview from '../../models/ProductReview.js';
import UserProfile from '../../models/UserProfile.js';
import UserAuth from '../../models/UserAuth.js';
const fields = data => Object.fromEntries([
  'name', 'description', 'price', 'compareAtPrice', 'category', 'stock', 'images',
  'isActive', 'sizeGuide', 'artist', 'sizes', 'colors', 'colorImages', 'variantStock',
  'bundleMedia', 'bundleDiscountPercent', 'isFeatured', 'rating', 'reviewsCount'
].filter(k => data[k] !== undefined).map(k => [k, data[k]]));
const createProduct = data => Product.create(fields(data));
const updateProduct = (id, data) => Product.findByIdAndUpdate(id, { $set: fields(data) }, { new: true, runValidators: true }).populate('artist', 'name avatar thumbnailUrl').populate('bundleMedia', 'title coverImageUrl audioUrl duration');
const deleteProduct = id => Product.findByIdAndUpdate(id, { $set: { isActive: false } });
const getAllProducts = () => Product.find({ isActive: { $ne: false } }).populate('artist', 'name avatar thumbnailUrl').populate('bundleMedia', 'title coverImageUrl audioUrl duration').sort({ isFeatured: -1, createdAt: -1 }).limit(100).lean();
const getProductById = id => Product.findOne({ _id: id, isActive: { $ne: false } }).populate('artist', 'name avatar thumbnailUrl bio').populate('bundleMedia', 'title coverImageUrl audioUrl duration type');
const getCart = async user => (await Cart.findOne({ user }).populate('items.product')) || { user, items: [] };
const addToCart = async (user, { productId, quantity: value, size = '', color = '', replace = false }) => {
 quantity(value);
 const product = await getProductById(productId);
 if (!product) throw httpError(404, 'Product not found.');
 // Serialize cart edits with optimistic concurrency; retryable conflict is preferable to lost quantities.
 let cart = await Cart.findOne({ user });
 if (!cart) cart = new Cart({ user, items: [] });
 const cleanSize = (size || '').trim();
 const cleanColor = (color || '').trim();
 const item = cart.items.find(x =>
   String(x.product) === String(productId) &&
   (x.size || '') === cleanSize &&
   (x.color || '') === cleanColor
 );
 const next = replace ? value : (item?.quantity || 0) + value;
 quantity(next);
 if (next > product.stock) throw httpError(409, 'Not enough stock.');
 if (item) item.quantity = next; else cart.items.push({ product: productId, quantity: next, size: cleanSize, color: cleanColor });
 await cart.save(); return getCart(user);
};
const removeFromCart = (user, itemId) => Cart.findOneAndUpdate({ user }, { $pull: { items: { $or: [{ _id: itemId }, { product: itemId }] } } }, { new: true });
const getAddressByUserId = user => Address.findOne({ user, isDeleted: false });
const getOrderById = async (orderId, userId) => {
 const order = await Order.findOne({ _id: orderId, user: userId }).populate('items.product');
 if (!order) throw httpError(404, 'Order not found.'); return order;
};
const getOrderHistory = user => Order.find({ user }).sort({ createdAt: -1 }).limit(100).populate('items.product');
const checkout = async (user, { addressId, checkoutKey, couponCode }) => {
 if (!/^[a-zA-Z0-9_-]{16,100}$/.test(checkoutKey || '')) throw httpError(400, 'A valid checkout key is required.');
 const existing = await Order.findOne({ user, checkoutKey }); if (existing) return existing;
 if (process.env.COMMERCE_ENABLED === 'false') throw httpError(503, 'Checkout is disabled.');
 const session = await mongoose.startSession(); let order;
 try { await session.withTransaction(async () => {
  const duplicate = await Order.findOne({ user, checkoutKey }).session(session); if (duplicate) { order = duplicate; return; }
  const address = await Address.findOne({ _id: addressId, user, isDeleted: false }).session(session).lean();
  if (!address || !['USA','US'].includes(address.country)) throw httpError(400, 'Choose a US delivery address.');
  const cart = await Cart.findOne({ user }).populate('items.product').session(session);
  const items = orderLines(cart?.items || []);
  for (const item of items) {
   const changed = await Product.updateOne({ _id: item.product, stock: { $gte: item.quantity }, isActive: { $ne: false } }, { $inc: { stock: -item.quantity } }, { session });
   if (!changed.modifiedCount) throw httpError(409, 'Stock changed. Please review your cart.');
  }
  const subtotalCents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);

  let discountCents = 0;
  let appliedCouponCode = null;
  if (couponCode) {
    const coupon = await Coupon.findOne({ code: String(couponCode).toUpperCase().trim(), isActive: true }).session(session);
    if (coupon) {
      const subtotal = subtotalCents / 100;
      if (!coupon.minOrderAmount || subtotal >= coupon.minOrderAmount) {
        if (coupon.discountType === 'percentage') {
          discountCents = Math.round((subtotalCents * coupon.discountValue) / 100);
        } else {
          discountCents = Math.round(coupon.discountValue * 100);
        }
        if (coupon.maxDiscountAmount) {
          discountCents = Math.min(discountCents, Math.round(coupon.maxDiscountAmount * 100));
        }
        discountCents = Math.min(discountCents, subtotalCents);
        appliedCouponCode = coupon.code;
        await Coupon.updateOne({ _id: coupon._id }, { $inc: { usedCount: 1 } }, { session });
      }
    }
  }

  // A server-side quote provider must be configured; client-supplied tax/shipping are never trusted.
  const { quoteOrder } = await import('./taxService.js');
  const { taxCents, shippingCents, calculationId } = await quoteOrder(items, address);
  const totalAmount = Math.max(0, (subtotalCents - discountCents + taxCents + shippingCents) / 100);
  const [created] = await Order.create([{
    user,
    checkoutKey,
    items,
    subtotalCents,
    discountCents,
    couponCode: appliedCouponCode,
    taxCents,
    shippingCents,
    taxCalculationId: calculationId,
    totalAmount,
    addressSnapshot: address,
    reservationExpiresAt: new Date(Date.now() + 30 * 60_000)
  }], { session });
  order = created;
  await Cart.updateOne({ _id: cart._id }, { $set: { items: [] } }, { session });
 }); return order; } finally { await session.endSession(); }
};
const seedDefaultCoupons = async () => {
  const count = await Coupon.countDocuments();
  if (count === 0) {
    await Coupon.create([
      { code: 'WELCOME10', description: '10% off your entire order', discountType: 'percentage', discountValue: 10, minOrderAmount: 20 },
      { code: 'VIPFAN20', description: '20% VIP fan discount', discountType: 'percentage', discountValue: 20, minOrderAmount: 40 },
      { code: 'FREESHIP', description: 'Flat $5.00 shipping credit', discountType: 'fixed', discountValue: 5, minOrderAmount: 25 },
    ]);
  }
};

const getCoupons = async () => {
  await seedDefaultCoupons();
  return Coupon.find({ isActive: true }).select('code description discountType discountValue minOrderAmount').lean();
};

const validateCoupon = async (code, subtotal) => {
  await seedDefaultCoupons();
  const cleanCode = (code || '').trim().toUpperCase();
  if (!cleanCode) throw httpError(400, 'Please enter a coupon code.');
  const coupon = await Coupon.findOne({ code: cleanCode, isActive: true });
  if (!coupon) throw httpError(404, `Coupon "${cleanCode}" is invalid or expired.`);
  if (coupon.expiresAt && new Date() > coupon.expiresAt) throw httpError(400, `Coupon "${cleanCode}" has expired.`);
  if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) throw httpError(400, 'Coupon usage limit reached.');
  const orderSubtotal = Number(subtotal) || 0;
  if (coupon.minOrderAmount && orderSubtotal < coupon.minOrderAmount) {
    throw httpError(400, `Coupon requires a minimum order of $${coupon.minOrderAmount.toFixed(2)}.`);
  }

  let discountAmount = 0;
  if (coupon.discountType === 'percentage') {
    discountAmount = (orderSubtotal * coupon.discountValue) / 100;
    if (coupon.maxDiscountAmount > 0 && discountAmount > coupon.maxDiscountAmount) {
      discountAmount = coupon.maxDiscountAmount;
    }
  } else {
    discountAmount = Math.min(coupon.discountValue, orderSubtotal);
  }

  const finalTotal = Math.max(0, orderSubtotal - discountAmount);
  return {
    valid: true,
    code: coupon.code,
    description: coupon.description,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    discountAmount: Number(discountAmount.toFixed(2)),
    finalTotal: Number(finalTotal.toFixed(2)),
  };
};

const getProductReviews = async (productId) => {
  return ProductReview.find({ productId }).sort({ createdAt: -1 }).limit(50).lean();
};

const addProductReview = async (userId, { productId, rating, comment, photos = [] }) => {
  const numericRating = Number(rating);
  if (!numericRating || numericRating < 1 || numericRating > 5) {
    throw httpError(400, 'Rating must be between 1 and 5 stars.');
  }
  const cleanComment = (comment || '').trim();
  if (!cleanComment) throw httpError(400, 'Review comment is required.');

  const [profile, auth] = await Promise.all([
    UserProfile.findOne({ userId }).lean(),
    UserAuth.findById(userId).lean(),
  ]);
  const userName = auth?.name || auth?.email?.split('@')[0] || 'Music Fan';
  const userAvatar = profile?.avatarUrl || '';

  const review = await ProductReview.create({
    productId,
    userId,
    userName,
    userAvatar,
    rating: numericRating,
    comment: cleanComment,
    photos: Array.isArray(photos) ? photos : [],
    verifiedPurchase: true,
  });

  const allReviews = await ProductReview.find({ productId });
  const reviewsCount = allReviews.length;
  const avgRating = reviewsCount > 0
    ? Number((allReviews.reduce((sum, r) => sum + r.rating, 0) / reviewsCount).toFixed(1))
    : 5.0;

  await Product.findByIdAndUpdate(productId, { $set: { rating: avgRating, reviewsCount } });

  if (profile) {
    const nextPoints = (profile.loyaltyPoints || 100) + 50;
    let tier = 'Bronze';
    if (nextPoints >= 500) tier = 'VIP Platinum';
    else if (nextPoints >= 300) tier = 'Gold';
    else if (nextPoints >= 200) tier = 'Silver';
    await UserProfile.updateOne({ userId }, { $set: { loyaltyPoints: nextPoints, loyaltyTier: tier } });
  }

  return review;
};

export async function releaseInventory(orderId, status = 'cancelled', session) {
  const order = await Order.findOneAndUpdate({ _id: orderId, inventoryReleased: false, status: { $in: ['pending', 'paid'] } },
   { $set: { inventoryReleased: true, status } }, { session, new: true });
  if (!order) return;
  for (const item of order.items) await Product.updateOne({ _id: item.product }, { $inc: { stock: item.quantity } }, { session });
}

export async function cancelOrder(orderId, userId, reason = 'User requested cancellation') {
  const order = await Order.findOne({ _id: orderId, user: userId });
  if (!order) throw httpError(404, 'Order not found.');
  if (['cancelled', 'delivered', 'refunded'].includes(order.status)) {
    throw httpError(400, `Order cannot be cancelled because it is already ${order.status}.`);
  }
  if (order.status === 'shipped') {
    throw httpError(400, 'Order has already been shipped. Please request a return upon delivery.');
  }
  await releaseInventory(orderId, 'cancelled');
  order.status = 'cancelled';
  order.cancellationReason = reason;
  await order.save();
  return order;
}

export default {
  createProduct,
  updateProduct,
  deleteProduct,
  getAllProducts,
  getProductById,
  getCart,
  addToCart,
  removeFromCart,
  getAddressByUserId,
  getOrderById,
  getOrderHistory,
  checkout,
  cancelOrder,
  getCoupons,
  validateCoupon,
  getProductReviews,
  addProductReview,
};
