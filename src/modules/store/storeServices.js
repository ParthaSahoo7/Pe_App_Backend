import mongoose from 'mongoose';
import crypto from 'crypto';
import Product from '../../models/Products.js';
import Cart from '../../models/Cart.js';
import Order from '../../models/Order.js';
import Payment from '../../models/Payment.js';
import Address from '../../models/Address.js';
import Coupon from '../../models/Coupon.js';
import ProductReview from '../../models/ProductReview.js';
import UserProfile from '../../models/UserProfile.js';
import UserAuth from '../../models/UserAuth.js';
import UserSubscription from '../../models/UserSubscription.js';
import CourierIntegration from '../../models/CourierIntegration.js';
import Notification from '../../models/Notification.js';
import { httpError } from '../../utils/security.js';
import {
  quantity,
  orderLines,
  resolveProductStock,
  calculateCouponDiscountCents,
  isPublicRedeemableCoupon,
} from '../../domain/commerce.js';
import {
  buildCarrierTrackingUrl,
  normalizeExternalOrderStatus,
} from './courierService.js';
import { loadStoreSettings, quoteOrder, resolveAutomaticCartPerk } from './taxService.js';
import { dispatchOpsAlert } from '../admin/opsAlertService.js';
import { sendOrderFulfillmentEmail } from '../../utils/emailServices.js';
import { resolveOrderBilling } from '../../utils/addressBilling.js';
import { getBlockedContext } from '../safety/safetyHelpers.js';

const fields = (data) =>
  Object.fromEntries(
    [
      'name',
      'description',
      'price',
      'compareAtPrice',
      'category',
      'stock',
      'images',
      'isActive',
      'sizeGuide',
      'artist',
      'sizes',
      'colors',
      'colorImages',
      'variantStock',
      'bundleMedia',
      'bundleDiscountPercent',
      'isFeatured',
      'editorialPriority',
      'rating',
      'reviewsCount',
    ]
      .filter((k) => data[k] !== undefined)
      .map((k) => [k, data[k]])
  );

const createProduct = (data) => Product.create(fields(data));
const updateProduct = (id, data) =>
  Product.findByIdAndUpdate(id, { $set: fields(data) }, { new: true, runValidators: true })
    .populate('artist', 'name avatar thumbnailUrl')
    .populate('bundleMedia', 'title coverImageUrl audioUrl duration');
const deleteProduct = (id) =>
  Product.findByIdAndUpdate(id, { $set: { isActive: false } });
const getAllProducts = () =>
  Product.find({ isActive: { $ne: false } })
    .populate('artist', 'name avatar thumbnailUrl')
    .populate('bundleMedia', 'title coverImageUrl audioUrl duration')
    .sort({ isFeatured: -1, editorialPriority: -1, createdAt: -1 })
    .limit(100)
    .lean();
const getProductById = (id) =>
  Product.findOne({ _id: id, isActive: { $ne: false } })
    .populate('artist', 'name avatar thumbnailUrl bio')
    .populate('bundleMedia', 'title coverImageUrl audioUrl duration type');

const getCart = async (user) =>
  (await Cart.findOne({ user }).populate('items.product')) || { user, items: [] };

const addToCart = async (
  user,
  { productId, quantity: value, size = '', color = '', replace = false }
) => {
  quantity(value);
  const product = await getProductById(productId);
  if (!product) throw httpError(404, 'Product not found.');
  let cart = await Cart.findOne({ user });
  if (!cart) cart = new Cart({ user, items: [] });
  const cleanSize = (size || '').trim();
  const cleanColor = (color || '').trim();
  const item = cart.items.find(
    (x) =>
      String(x.product) === String(productId) &&
      (x.size || '') === cleanSize &&
      (x.color || '') === cleanColor
  );
  const next = replace ? value : (item?.quantity || 0) + value;
  quantity(next);
  const availableStock = resolveProductStock(product, cleanSize, cleanColor);
  if (availableStock <= 0) {
    throw httpError(409, 'This item or selected variant is currently out of stock.');
  }
  if (next > availableStock) {
    throw httpError(409, `Only ${availableStock} left in stock for this selection.`);
  }
  if (item) item.quantity = next;
  else cart.items.push({ product: productId, quantity: next, size: cleanSize, color: cleanColor });
  await cart.save();
  return getCart(user);
};

const removeFromCart = async (user, itemId) => {
  const updated = await Cart.findOneAndUpdate(
    { user },
    { $pull: { items: { $or: [{ _id: itemId }, { product: itemId }] } } },
    { new: true }
  ).populate('items.product');
  return updated || { user, items: [] };
};

const getAddressByUserId = (user) => Address.findOne({ user, isDeleted: false });

const getOrderById = async (orderId, userId) => {
  const order = await Order.findOne({ _id: orderId, user: userId }).populate('items.product');
  if (!order) throw httpError(404, 'Order not found.');
  return order;
};

const getOrderHistory = (user) =>
  Order.find({ user }).sort({ createdAt: -1 }).limit(100).populate('items.product');

export async function releaseInventory(orderId, status = 'cancelled', session) {
  const order = await Order.findOneAndUpdate(
    { _id: orderId, inventoryReleased: false, status: { $in: ['pending', 'paid', 'processing'] } },
    { $set: { inventoryReleased: true, status } },
    { session, new: true }
  );
  if (!order) return null;
  for (const item of order.items) {
    const inc = { stock: item.quantity };
    if (item.variantKey) {
      inc[`variantStock.${item.variantKey}`] = item.quantity;
    }
    await Product.updateOne({ _id: item.product }, { $inc: inc }, { session });
  }
  return order;
}

export async function releaseExpiredPendingOrders(user) {
  const filter = {
    status: 'pending',
    inventoryReleased: false,
    reservationExpiresAt: { $lte: new Date() },
    ...(user ? { user } : {}),
  };
  const expired = await Order.find(filter).select('_id').limit(20).lean();
  for (const row of expired) {
    await releaseInventory(row._id, 'cancelled');
    await Order.updateOne(
      { _id: row._id, status: 'cancelled' },
      {
        $set: {
          cancelledAt: new Date(),
          cancellationReason: 'Payment window expired',
        },
        $push: {
          trackingEvents: {
            status: 'cancelled',
            title: 'Reservation Expired',
            description: 'Unpaid reservation expired and stock was released.',
            source: 'system',
            timestamp: new Date(),
          },
        },
      }
    );
  }
}

async function resolveCouponDiscount(couponCode, subtotalCents, { incrementUsage = false, session = null } = {}) {
  if (!couponCode || subtotalCents <= 0) {
    return { discountCents: 0, appliedCouponCode: null, coupon: null };
  }
  const cleanCode = String(couponCode).toUpperCase().trim();
  const query = Coupon.findOne({ code: cleanCode, isActive: true });
  if (session) query.session(session);
  const coupon = await query;
  if (!coupon) return { discountCents: 0, appliedCouponCode: null, coupon: null };
  if (coupon.expiresAt && new Date() > coupon.expiresAt) {
    return { discountCents: 0, appliedCouponCode: null, coupon: null };
  }
  if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
    return { discountCents: 0, appliedCouponCode: null, coupon: null };
  }
  const discountCents = calculateCouponDiscountCents(coupon, subtotalCents);
  if (discountCents <= 0) {
    return { discountCents: 0, appliedCouponCode: null, coupon: null };
  }
  if (incrementUsage) {
    await Coupon.updateOne({ _id: coupon._id }, { $inc: { usedCount: 1 } }, { session });
  }
  return { discountCents, appliedCouponCode: coupon.code, coupon };
}

async function resolveActiveSubscriberPlanName(userId) {
  if (!userId) return '';
  const activeSub = await UserSubscription.findOne({
    userId,
    status: { $in: ['active', 'grace'] },
    endDate: { $gt: new Date() },
  })
    .populate('subscriptionId', 'name')
    .sort({ endDate: -1 })
    .lean()
    .catch(() => null);
  return String(activeSub?.subscriptionId?.name || '').trim();
}

const quoteCart = async (user, { addressId, couponCode } = {}) => {
  await releaseExpiredPendingOrders(user);
  const cart = await Cart.findOne({ user }).populate('items.product').lean();
  const validRows = (cart?.items || []).filter((x) => x?.product && x.product.isActive !== false);
  if (!validRows.length) {
    return {
      subtotalCents: 0,
      discountCents: 0,
      couponDiscountCents: 0,
      autoDiscountCents: 0,
      autoDiscountLabel: '',
      shippingCents: 0,
      taxCents: 0,
      totalCents: 0,
      totalAmount: 0,
      appliedCoupon: null,
      itemCount: 0,
    };
  }

  const items = orderLines(validRows);
  const subtotalCents = items.reduce((sum, it) => sum + it.unitPriceCents * it.quantity, 0);
  const [couponResult, storeSettings, activePlanName] = await Promise.all([
    resolveCouponDiscount(couponCode, subtotalCents),
    loadStoreSettings(),
    resolveActiveSubscriberPlanName(user),
  ]);
  const { discountCents: couponDiscountCents, appliedCouponCode } = couponResult;
  const autoPerk = resolveAutomaticCartPerk({
    subtotalCents,
    storeSettings,
    activePlanName,
  });
  const discountCents = Math.min(subtotalCents, couponDiscountCents + autoPerk.autoDiscountCents);

  let address = null;
  if (addressId && mongoose.isValidObjectId(addressId)) {
    address = await Address.findOne({ _id: addressId, user, isDeleted: false }).lean();
  }
  if (!address) {
    address =
      (await Address.findOne({ user, isDefault: true, isDeleted: false }).lean()) ||
      (await Address.findOne({ user, isDeleted: false }).lean());
  }

  const quoted = await quoteOrder(items, address, {
    discountCents,
    subscriberFreeShippingApplied: autoPerk.subscriberFreeShippingApplied,
  });

  const totalCents = Math.max(
    0,
    subtotalCents - discountCents + quoted.taxCents + quoted.shippingCents
  );
  return {
    subtotalCents,
    discountCents,
    couponDiscountCents,
    autoDiscountCents: autoPerk.autoDiscountCents,
    autoDiscountLabel: autoPerk.autoDiscountLabel,
    shippingEnabled: quoted.shippingEnabled,
    shippingLabel: quoted.shippingLabel,
    shippingCents: quoted.shippingCents,
    freeShippingApplied: quoted.freeShippingApplied,
    freeShippingThresholdCents: quoted.freeShippingThresholdCents,
    taxEnabled: quoted.taxEnabled,
    taxLabel: quoted.taxLabel,
    taxRatePercent: quoted.taxRatePercent,
    taxCents: quoted.taxCents,
    totalCents,
    totalAmount: Number((totalCents / 100).toFixed(2)),
    appliedCoupon: appliedCouponCode,
    itemCount: items.reduce((sum, it) => sum + it.quantity, 0),
  };
};

const checkout = async (user, { addressId, checkoutKey, couponCode, billingSameAsShipping, billingAddress }) => {
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(checkoutKey || '')) {
    throw httpError(400, 'A valid checkout key is required.');
  }
  const existing = await Order.findOne({ user, checkoutKey });
  if (existing) return existing;
  if (process.env.COMMERCE_ENABLED === 'false') throw httpError(503, 'Checkout is disabled.');

  const storeSettings = await loadStoreSettings();
  if (storeSettings?.storePaused) {
    throw httpError(
      503,
      storeSettings.storePauseMessage || 'Store checkout is temporarily paused.'
    );
  }
  const reservationMinutes = Math.max(
    5,
    Math.min(180, Number(storeSettings?.orderReservationMinutes) || 30)
  );

  await releaseExpiredPendingOrders(user);

  const session = await mongoose.startSession();
  let order;
  try {
    await session.withTransaction(async () => {
      const duplicate = await Order.findOne({ user, checkoutKey }).session(session);
      if (duplicate) {
        order = duplicate;
        return;
      }
      const address = await Address.findOne({ _id: addressId, user, isDeleted: false })
        .session(session)
        .lean();
      if (!address || !['USA', 'US'].includes(String(address.country || '').toUpperCase())) {
        throw httpError(400, 'Choose a US delivery address.');
      }
      const billingResolved = resolveOrderBilling({
        shippingAddress: address,
        billingSameAsShipping,
        billingAddress,
      });
      const cart = await Cart.findOne({ user }).populate('items.product').session(session);
      const items = orderLines(cart?.items || []);
      for (const item of items) {
        const query = {
          _id: item.product,
          stock: { $gte: item.quantity },
          isActive: { $ne: false },
        };
        const inc = { stock: -item.quantity };
        if (item.variantKey) {
          query[`variantStock.${item.variantKey}`] = { $gte: item.quantity };
          inc[`variantStock.${item.variantKey}`] = -item.quantity;
        }
        const changed = await Product.updateOne(query, { $inc: inc }, { session });
        if (!changed.modifiedCount) {
          throw httpError(409, 'Stock changed. Please review your cart.');
        }
      }
      const subtotalCents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
      const { discountCents: couponDiscountCents, appliedCouponCode } = await resolveCouponDiscount(
        couponCode,
        subtotalCents,
        { incrementUsage: true, session }
      );
      const activePlanName = await resolveActiveSubscriberPlanName(user);
      const autoPerk = resolveAutomaticCartPerk({
        subtotalCents,
        storeSettings,
        activePlanName,
      });
      const discountCents = Math.min(subtotalCents, couponDiscountCents + autoPerk.autoDiscountCents);

      // A server-side quote provider must be configured; client-supplied tax/shipping are never trusted.
      const {
        taxCents,
        taxEnabled,
        taxLabel,
        shippingCents,
        shippingEnabled,
        shippingLabel,
        calculationId,
      } = await quoteOrder(items, address, {
        discountCents,
        subscriberFreeShippingApplied: autoPerk.subscriberFreeShippingApplied,
      });
      const totalAmount = Math.max(0, (subtotalCents - discountCents + taxCents + shippingCents) / 100);
      const [created] = await Order.create(
        [
          {
            user,
            checkoutKey,
            items,
            subtotalCents,
            discountCents,
            couponCode: appliedCouponCode,
            autoDiscountCents: autoPerk.autoDiscountCents,
            autoDiscountLabel: autoPerk.autoDiscountLabel,
            taxCents,
            taxEnabled,
            taxLabel,
            shippingCents,
            shippingEnabled,
            shippingLabel,
            taxCalculationId: calculationId,
            totalAmount,
            addressSnapshot: address,
            billingSameAsShipping: billingResolved.billingSameAsShipping,
            billingAddressSnapshot: billingResolved.billingAddressSnapshot,
            reservationExpiresAt: new Date(Date.now() + reservationMinutes * 60_000),
            trackingEvents: [
              {
                status: 'pending',
                title: 'Order Initiated',
                description: 'Order created and awaiting payment confirmation.',
                source: 'system',
                timestamp: new Date(),
              },
            ],
          },
        ],
        { session }
      );
      order = created;
      await Cart.updateOne({ _id: cart._id }, { $set: { items: [] } }, { session });
    });

    // Notify admins if any ordered product just dropped to zero stock
    if (order?.items?.length) {
      const productIds = order.items.map((it) => it.product).filter(Boolean);
      void Product.find({ _id: { $in: productIds }, stock: { $lte: 0 } })
        .select('name stock')
        .lean()
        .then((depleted) => {
          if (depleted.length > 0) {
            return dispatchOpsAlert({
              type: 'out_of_stock',
              title: `Merch Out of Stock: ${depleted.map((p) => p.name).join(', ')}`,
              details: 'An order depleted remaining inventory to 0. Review Stock Alerts in Store Management.',
              severity: 'warning',
            });
          }
          return null;
        })
        .catch(() => {});
    }

    return order;
  } finally {
    await session.endSession();
  }
};

const releasePendingOrder = async (orderId, userId, { reason = 'Payment canceled or did not complete', restoreCart = true } = {}) => {
  if (!mongoose.isValidObjectId(orderId)) throw httpError(400, 'Invalid order ID.');
  const existing = await Order.findOne({ _id: orderId, user: userId });
  if (!existing) throw httpError(404, 'Order not found.');
  if (existing.status !== 'pending') {
    return { released: false, status: existing.status, restoredItems: 0 };
  }

  // Never release an order whose PaymentIntent already succeeded at Stripe.
  if (existing.stripePaymentIntentId && process.env.STRIPE_SECRET_KEY) {
    try {
      const { getStripe } = await import('../../config/stripe.js');
      const stripe = getStripe();
      const intent = await stripe.paymentIntents.retrieve(existing.stripePaymentIntentId);
      if (intent?.status === 'succeeded') {
        throw httpError(409, 'Payment already completed for this order.');
      }
      if (['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(intent?.status)) {
        await stripe.paymentIntents.cancel(intent.id).catch(() => {});
      }
    } catch (err) {
      if (err.status === 409) throw err;
    }
  }

  const session = await mongoose.startSession();
  let restoredItems = 0;
  try {
    await session.withTransaction(async () => {
      const released = await releaseInventory(existing._id, 'cancelled', session);
      if (!released) return;

      await Order.updateOne(
        { _id: existing._id },
        {
          $set: {
            cancelledAt: new Date(),
            cancellationReason: reason,
          },
          $push: {
            trackingEvents: {
              status: 'cancelled',
              title: 'Checkout Canceled',
              description: reason,
              source: 'system',
              timestamp: new Date(),
            },
          },
        },
        { session }
      );

      await Payment.updateMany(
        { orderId: existing._id, status: 'pending' },
        { $set: { status: 'canceled' } },
        { session }
      );

      if (restoreCart && existing.items?.length) {
        let cart = await Cart.findOne({ user: userId }).session(session);
        if (!cart) {
          cart = new Cart({ user: userId, items: [] });
        }
        for (const item of existing.items) {
          const idx = cart.items.findIndex(
            (c) =>
              String(c.product) === String(item.product) &&
              (c.size || '') === (item.size || '') &&
              (c.color || '') === (item.color || '')
          );
          if (idx >= 0) {
            cart.items[idx].quantity = Math.min(99, cart.items[idx].quantity + item.quantity);
          } else {
            cart.items.push({
              product: item.product,
              quantity: item.quantity,
              size: item.size || '',
              color: item.color || '',
            });
          }
          restoredItems += item.quantity;
        }
        await cart.save({ session });
      }
    });
  } finally {
    await session.endSession();
  }

  return { released: true, status: 'cancelled', restoredItems };
};

const seedDefaultCoupons = async () => {
  const count = await Coupon.countDocuments();
  if (count === 0) {
    await Coupon.create([
      {
        code: 'WELCOME10',
        description: '10% off your entire order',
        discountType: 'percentage',
        discountValue: 10,
        minOrderAmount: 20,
        visibility: 'public',
      },
      {
        code: 'VIPFAN20',
        description: '20% VIP fan discount',
        discountType: 'percentage',
        discountValue: 20,
        minOrderAmount: 40,
        visibility: 'public',
      },
      {
        code: 'FREESHIP',
        description: 'Flat $5.00 shipping credit',
        discountType: 'fixed',
        discountValue: 5,
        minOrderAmount: 25,
        visibility: 'public',
      },
    ]);
  }
};

const getCoupons = async () => {
  await seedDefaultCoupons();
  const now = new Date();
  const docs = await Coupon.find({
    isActive: true,
    visibility: { $ne: 'private' },
    $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }],
  })
    .select(
      'code description discountType discountValue minOrderAmount maxDiscountAmount expiresAt usageLimit usedCount visibility'
    )
    .sort({ createdAt: -1 })
    .lean();

  return docs
    .filter((coupon) => isPublicRedeemableCoupon(coupon, now))
    .map(({ usageLimit: _usageLimit, usedCount: _usedCount, ...rest }) => ({
      ...rest,
      visibility: rest.visibility === 'private' ? 'private' : 'public',
    }));
};

const validateCoupon = async (code, subtotal) => {
  await seedDefaultCoupons();
  const cleanCode = (code || '').trim().toUpperCase();
  if (!cleanCode) throw httpError(400, 'Please enter a coupon code.');
  const coupon = await Coupon.findOne({ code: cleanCode, isActive: true });
  if (!coupon) throw httpError(404, `Coupon "${cleanCode}" is invalid or expired.`);
  if (coupon.expiresAt && new Date() > coupon.expiresAt) {
    throw httpError(400, `Coupon "${cleanCode}" has expired.`);
  }
  if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
    throw httpError(400, 'Coupon usage limit reached.');
  }
  const orderSubtotal = Number(subtotal) || 0;
  if (coupon.minOrderAmount && orderSubtotal < coupon.minOrderAmount) {
    throw httpError(400, `Coupon requires a minimum order of $${coupon.minOrderAmount.toFixed(2)}.`);
  }

  const subtotalCents = Math.round(orderSubtotal * 100);
  const discountCents = calculateCouponDiscountCents(coupon, subtotalCents);
  const discountAmount = Number((discountCents / 100).toFixed(2));
  const finalTotal = Number(Math.max(0, orderSubtotal - discountAmount).toFixed(2));
  return {
    valid: true,
    code: coupon.code,
    description: coupon.description,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    discountAmount,
    discount: discountAmount,
    discountCents,
    finalTotal,
  };
};

const getProductReviews = async (productId, viewerUserId = null) => {
  const blockCtx = await getBlockedContext(viewerUserId);
  const filter = { productId, isHidden: { $ne: true } };
  if (blockCtx.blockedUserIds.length > 0) {
    filter.userId = { $nin: blockCtx.blockedUserIds };
  }
  return ProductReview.find(filter)
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
};

export async function recalculateProductRating(productId) {
  const visibleReviews = await ProductReview.find({ productId, isHidden: { $ne: true } });
  const reviewsCount = visibleReviews.length;
  const avgRating =
    reviewsCount > 0
      ? Number(
          (visibleReviews.reduce((sum, r) => sum + r.rating, 0) / reviewsCount).toFixed(1)
        )
      : 5.0;
  await Product.findByIdAndUpdate(productId, { $set: { rating: avgRating, reviewsCount } });
  return { avgRating, reviewsCount };
}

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

  await recalculateProductRating(productId);

  if (profile) {
    const nextPoints = (profile.loyaltyPoints || 100) + 50;
    let tier = 'Bronze';
    if (nextPoints >= 500) tier = 'VIP Platinum';
    else if (nextPoints >= 300) tier = 'Gold';
    else if (nextPoints >= 200) tier = 'Silver';
    await UserProfile.updateOne(
      { userId },
      { $set: { loyaltyPoints: nextPoints, loyaltyTier: tier } }
    );
  }

  return review;
};

export async function cancelOrder(orderId, userId, reason = 'User requested cancellation') {
  const order = await Order.findOne({ _id: orderId, user: userId });
  if (!order) throw httpError(404, 'Order not found.');
  if (['cancelled', 'delivered', 'refunded', 'completed'].includes(order.status)) {
    throw httpError(400, `Order cannot be cancelled because it is already ${order.status}.`);
  }
  if (['shipped', 'out_for_delivery'].includes(order.status)) {
    throw httpError(
      400,
      'Order has already been shipped. Please contact support for a return once delivered.'
    );
  }

  const storeSettings = await loadStoreSettings();
  if (!storeSettings?.customerSelfCancelEnabled) {
    throw httpError(403, 'Self-service order cancellation is disabled. Please contact support.');
  }
  const windowMins = Number(storeSettings?.selfCancelWindowMinutes ?? 60);
  if (order.status === 'paid' && windowMins > 0 && order.paidAt) {
    const elapsedMins = (Date.now() - new Date(order.paidAt).getTime()) / 60_000;
    if (elapsedMins > windowMins) {
      throw httpError(
        409,
        `Orders can only be self-cancelled within ${windowMins} minutes of payment.`
      );
    }
  }

  let finalStatus = 'cancelled';
  if (order.status === 'paid' && order.stripePaymentIntentId && process.env.STRIPE_SECRET_KEY) {
    const payment = await Payment.findOne({ orderId: order._id, status: 'succeeded' });
    if (payment?.stripePaymentIntentId) {
      const { getStripe } = await import('../../config/stripe.js');
      const stripe = getStripe();
      const refund = await stripe.refunds.create(
        { payment_intent: payment.stripePaymentIntentId },
        { idempotencyKey: `user-cancel:${order._id}` }
      );
      payment.refundStatus = 'succeeded';
      payment.stripeRefundId = refund.id;
      await payment.save();
      finalStatus = 'refunded';
    }
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await releaseInventory(orderId, finalStatus, session);
      await Order.updateOne(
        { _id: orderId },
        {
          $set: {
            status: finalStatus,
            cancellationReason: reason,
            ...(finalStatus === 'refunded'
              ? { refundedAt: new Date(), refundReason: reason }
              : { cancelledAt: new Date() }),
          },
          $push: {
            trackingEvents: {
              status: finalStatus,
              title: finalStatus === 'refunded' ? 'Order Canceled & Refunded' : 'Order Canceled',
              description: reason,
              source: 'system',
              timestamp: new Date(),
            },
          },
        },
        { session }
      );
    });
  } finally {
    await session.endSession();
  }

  return Order.findById(orderId).populate('items.product');
}

export async function processCourierWebhook(providerKey, payload = {}, headers = {}) {
  const cleanProvider = String(providerKey || '').trim().toLowerCase();
  const integration = await CourierIntegration.findOne({ providerKey: cleanProvider, isEnabled: true });
  if (!integration) {
    throw httpError(404, 'Courier integration not found or disabled.');
  }

  const configuredSecret = integration.credentials?.webhookSecret?.trim();
  if (!configuredSecret) {
    throw httpError(403, 'Webhook secret is not configured for this courier provider.');
  }

  const suppliedSecret = String(
    headers['x-webhook-secret'] ||
      headers['x-courier-secret'] ||
      headers['x-shippo-token'] ||
      headers['authorization']?.replace(/^Bearer\s+/i, '') ||
      ''
  ).trim();

  const expectedBuf = Buffer.from(configuredSecret);
  const suppliedBuf = Buffer.from(suppliedSecret);
  if (
    expectedBuf.length !== suppliedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, suppliedBuf)
  ) {
    throw httpError(401, 'Invalid courier webhook signature.');
  }

  const orderId = payload.orderId || payload.metadata?.orderId;
  const trackingNumber = payload.trackingNumber || payload.tracking_number;
  let order = null;
  if (orderId && mongoose.isValidObjectId(orderId)) {
    order = await Order.findById(orderId);
  } else if (trackingNumber) {
    order = await Order.findOne({ trackingNumber: String(trackingNumber).trim() });
  }
  if (!order) throw httpError(404, 'Matching order not found.');

  const mappedStatus = normalizeExternalOrderStatus(payload.status || payload.event);
  const update = {};
  if (trackingNumber) update.trackingNumber = String(trackingNumber).trim();
  if (payload.carrier) update.carrier = String(payload.carrier).trim();
  const trackingUrl = buildCarrierTrackingUrl({
    carrier: update.carrier || order.carrier,
    trackingNumber: update.trackingNumber || order.trackingNumber,
    explicitUrl: payload.trackingUrl || payload.tracking_url,
    template: integration.config?.trackingUrlTemplate,
  });
  if (trackingUrl) update.trackingUrl = trackingUrl;
  if (mappedStatus && !['cancelled', 'refunded'].includes(order.status)) {
    update.status = mappedStatus;
    if (mappedStatus === 'shipped' && !order.shippedAt) update.shippedAt = new Date();
    if (mappedStatus === 'out_for_delivery' && !order.outForDeliveryAt) {
      update.outForDeliveryAt = new Date();
    }
    if (mappedStatus === 'delivered' && !order.deliveredAt) update.deliveredAt = new Date();
  }

  const eventEntry = {
    status: mappedStatus || order.status,
    title:
      String(payload.title || payload.statusLabel || '').trim() ||
      `Courier Update (${integration.displayName})`,
    description: String(payload.description || payload.message || '').trim(),
    location: String(payload.location || '').trim(),
    source: 'courier',
    timestamp: payload.timestamp ? new Date(payload.timestamp) : new Date(),
  };

  const updated = await Order.findByIdAndUpdate(
    order._id,
    {
      ...(Object.keys(update).length ? { $set: update } : {}),
      $push: { trackingEvents: eventEntry },
    },
    { new: true }
  );

  if (mappedStatus && ['shipped', 'out_for_delivery', 'delivered'].includes(mappedStatus) && order.user) {
    await Notification.create({
      userId: order.user,
      title:
        mappedStatus === 'delivered'
          ? 'Order Delivered'
          : mappedStatus === 'out_for_delivery'
          ? 'Out for Delivery'
          : 'Shipment Update',
      message:
        eventEntry.description ||
        `Order #${String(order._id).slice(-6).toUpperCase()} status: ${mappedStatus.replace(/_/g, ' ')}.`,
      type: 'order',
      link: '/(tabs)/profile/orderHistory',
    }).catch(() => {});

    const recipientUser = await UserAuth.findById(order.user).select('email username firstName').lean().catch(() => null);
    if (recipientUser?.email) {
      void sendOrderFulfillmentEmail(recipientUser.email, {
        customerName: recipientUser.firstName || recipientUser.username || 'Listener',
        orderId: String(order._id),
        status: mappedStatus,
        carrier: updated?.carrier || order.carrier || '',
        trackingNumber: updated?.trackingNumber || order.trackingNumber || '',
        trackingUrl: updated?.trackingUrl || order.trackingUrl || '',
        estimatedDeliveryAt: updated?.estimatedDeliveryAt || order.estimatedDeliveryAt,
        note: eventEntry.description || '',
      });
    }
  }

  return updated;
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
  quoteCart,
  checkout,
  releasePendingOrder,
  cancelOrder,
  processCourierWebhook,
  getCoupons,
  validateCoupon,
  getProductReviews,
  addProductReview,
};
