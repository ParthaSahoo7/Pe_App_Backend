import mongoose from 'mongoose';
import Product from '../../models/Products.js';
import Cart from '../../models/Cart.js';
import Order from '../../models/Order.js';
import Address from '../../models/Address.js';
import { httpError } from '../../utils/security.js';
import { quantity, orderLines } from '../../domain/commerce.js';
const fields = data => Object.fromEntries(['name','description','price','category','stock','images','isActive','sizeGuide'].filter(k => data[k] !== undefined).map(k => [k,data[k]]));
const createProduct = data => Product.create(fields(data));
const updateProduct = (id, data) => Product.findByIdAndUpdate(id, { $set: fields(data) }, { new: true, runValidators: true });
const deleteProduct = id => Product.findByIdAndUpdate(id, { $set: { isActive: false } });
const getAllProducts = () => Product.find({ isActive: { $ne: false } }).limit(100).lean();
const getProductById = id => Product.findOne({ _id: id, isActive: { $ne: false } });
const getCart = async user => await Cart.findOne({ user }).populate('items.product') || { user, items: [] };
const addToCart = async (user, { productId, quantity: value, replace = false }) => {
 quantity(value);
 const product = await getProductById(productId);
 if (!product) throw httpError(404, 'Product not found.');
 // Serialize cart edits with optimistic concurrency; retryable conflict is preferable to lost quantities.
 let cart = await Cart.findOne({ user });
 if (!cart) cart = new Cart({ user, items: [] });
 const item = cart.items.find(x => String(x.product) === String(productId));
 const next = replace ? value : (item?.quantity || 0) + value;
 quantity(next);
 if (next > product.stock) throw httpError(409, 'Not enough stock.');
 if (item) item.quantity = next; else cart.items.push({ product: productId, quantity: next });
 await cart.save(); return getCart(user);
};
const removeFromCart = (user, productId) => Cart.findOneAndUpdate({ user }, { $pull: { items: { product: productId } } }, { new: true });
const getAddressByUserId = user => Address.findOne({ user, isDeleted: false });
const getOrderById = async (orderId, userId) => {
 const order = await Order.findOne({ _id: orderId, user: userId }).populate('items.product');
 if (!order) throw httpError(404, 'Order not found.'); return order;
};
const getOrderHistory = user => Order.find({ user }).sort({ createdAt: -1 }).limit(100).populate('items.product');
const checkout = async (user, { addressId, checkoutKey }) => {
 if (!/^[a-zA-Z0-9_-]{16,100}$/.test(checkoutKey || '')) throw httpError(400, 'A valid checkout key is required.');
 const existing = await Order.findOne({ user, checkoutKey }); if (existing) return existing;
 // Taxes/shipping must be explicitly configured before accepting paid orders.
 if (process.env.COMMERCE_ENABLED !== 'true') throw httpError(503, 'Checkout is not available yet.');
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
  // A server-side quote provider must be configured; client-supplied tax/shipping are never trusted.
  const { quoteOrder } = await import('./taxService.js');
  const { taxCents, shippingCents, calculationId } = await quoteOrder(items, address);
  const [created] = await Order.create([{ user, checkoutKey, items, subtotalCents, taxCents, shippingCents, taxCalculationId: calculationId,
   totalAmount: (subtotalCents + taxCents + shippingCents) / 100, addressSnapshot: address,
   reservationExpiresAt: new Date(Date.now() + 30 * 60_000) }], { session });
  order = created;
  await Cart.updateOne({ _id: cart._id }, { $set: { items: [] } }, { session });
 }); return order; } finally { await session.endSession(); }
};
export async function releaseInventory(orderId, status = 'cancelled', session) {
 const order = await Order.findOneAndUpdate({ _id: orderId, inventoryReleased: false, status: { $in: ['pending', 'paid'] } },
  { $set: { inventoryReleased: true, status } }, { session, new: true });
 if (!order) return;
 for (const item of order.items) await Product.updateOne({ _id: item.product }, { $inc: { stock: item.quantity } }, { session });
}
export default { createProduct, updateProduct, deleteProduct, getAllProducts, getProductById, getCart, addToCart, removeFromCart, getAddressByUserId, getOrderById, getOrderHistory, checkout };
