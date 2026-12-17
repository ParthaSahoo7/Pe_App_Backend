import { validationResult } from "express-validator";
import storeService from "./storeServices.js";
import {
  getCustomerOrderInvoice,
  createSignedInvoiceLink,
  getOrderInvoiceBySignedToken,
  emailOrderInvoice,
  sendInvoiceHttpResponse,
} from "./invoiceService.js";
import {
  successResponse,
  errorResponse,
} from "../../utils/responseTemplate.js";
import { createRequestLogger } from "../../utils/requestLogger.js";

// create product controller
const createProductController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Creating product", { body: req.body });
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    log.error("Validation errors", { errors: errors.array() });
    return res.status(400).json(errorResponse({ message: "Validation failed", errors: errors.array() }, 400));
  }

  try {
    const product = await storeService.createProduct(req.body, log);
    log.info("Product created successfully", { productId: product.id });
    return res.status(201).json(successResponse(product, "Product created successfully", 201));
  } catch (error) {
    log.error("Error creating product", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// update product controller
const updateProductController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Updating product", { id: req.params.id, body: req.body });
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    log.error("Validation errors", { errors: errors.array() });
    return res.status(400).json(errorResponse({ message: "Validation failed", errors: errors.array() }, 400));
  }

  try {
    const product = await storeService.updateProduct(req.params.id, req.body, log);
    if (!product) {
      log.warn("Product not found", { id: req.params.id });
      return res.status(404).json(errorResponse({ message: "Product not found" }, 404));
    }
    log.info("Product updated successfully", { productId: product.id });
    return res.status(200).json(successResponse(product, "Product updated successfully", 200));
  } catch (error) {
    log.error("Error updating product", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// delete product controller
const deleteProductController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Deleting product", { id: req.params.id });
  try {
    const result = await storeService.deleteProduct(req.params.id, log);
    if (!result) {
      log.warn("Product not found", { id: req.params.id });
      return res.status(404).json(errorResponse({ message: "Product not found" }, 404));
    }
    log.info("Product deleted successfully", { id: req.params.id });
    return res.status(200).json(successResponse({}, "Product deleted successfully", 200));
  } catch (error) {
    log.error("Error deleting product", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// get all products controller
const getAllProductsController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Fetching all products");
  try {
    const products = await storeService.getAllProducts(log);
    const list = Array.isArray(products) ? products : [];
    log.info("Products fetched successfully", { count: list.length });
    return res.status(200).json(successResponse(list, "Products fetched successfully", 200));
  } catch (error) {
    log.error("Error fetching products", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: "Failed to fetch products. Please try again." }, 500));
  }
};

// get product by id controller
const getProductByIdController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Fetching product by ID", { id: req.params.id });
  try {
    const product = await storeService.getProductById(req.params.id, log);
    if (!product) {
      log.warn("Product not found", { id: req.params.id });
      return res.status(404).json(errorResponse({ message: "Product not found" }, 404));
    }
    log.info("Product fetched successfully", { productId: product.id });
    return res.status(200).json(successResponse(product, "Product fetched successfully", 200));
  } catch (error) {
    log.error("Error fetching product", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// add to cart controller
const addToCartController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Adding product to cart", { body: req.body });
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    log.error("Validation errors", { errors: errors.array() });
    return res.status(400).json(errorResponse({ message: "Validation failed", errors: errors.array() }, 400));
  }

  try {
    const cart = await storeService.addToCart(req.user.userId, req.body, log);
    log.info("Product added to cart successfully", { userId: req.user.userId });
    return res.status(200).json(successResponse(cart, "Product added to cart successfully", 200));
  } catch (error) {
    log.error("Error adding product to cart", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// remove from cart controller
const removeFromCartController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Removing product from cart", { productId: req.params.productId });

  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    log.error("Validation errors", { errors: errors.array() });
    return res.status(400).json(errorResponse({ message: "Validation failed", errors: errors.array() }, 400));
  }
  try {
    const cart = await storeService.removeFromCart(req.user.userId, req.params.productId, log);
    if (!cart) {
      log.warn("Product not found in cart", { productId: req.params.productId });
      return res.status(404).json(errorResponse({ message: "Product not found in cart" }, 404));
    }
    log.info("Product removed from cart successfully", { userId: req.user.userId });
    return res.status(200).json(successResponse(cart, "Product removed from cart successfully", 200));
  } catch (error) {
    log.error("Error removing product from cart", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// get cart controller
const getCartController = async (req, res) => {
  const log = createRequestLogger(req);
  
  log.info("Fetching cart for user", { userId: req.user.userId });
  try {
    const cart = (await storeService.getCart(req.user.userId, log)) || { user: req.user.userId, items: [] };
    log.info("Cart fetched successfully", { userId: req.user.userId });
    return res.status(200).json(successResponse(cart, "Cart fetched successfully", 200));
  } catch (error) {
    console.log("Error fetching cart", error);
    log.error("Error fetching cart", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// checkout quote controller
const quoteCartController = async (req, res) => {
  const log = createRequestLogger(req);
  try {
    const quote = await storeService.quoteCart(req.user.userId, {
      addressId: req.body?.addressId,
      couponCode: req.body?.couponCode,
    });
    return res.status(200).json(successResponse(quote, "Quote calculated", 200));
  } catch (error) {
    log.error("Error quoting cart", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, error.status || 500));
  }
};

// checkout controller
const checkoutController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Checking out cart for user", { userId: req.user.userId });
  try {
    const order = await storeService.checkout(req.user.userId, {
      addressId: req.body.addressId,
      checkoutKey: req.headers['idempotency-key'],
      couponCode: req.body.couponCode,
      billingSameAsShipping: req.body.billingSameAsShipping,
      billingAddress: req.body.billingAddress,
    });
    if (!order) {
      log.warn("Cart is empty for user", { userId: req.user.userId });
      return res.status(400).json(errorResponse({ message: "Cart is empty" }, 400));
    }
    log.info("Checkout successful", { orderId: order.id, userId: req.user.userId });
    return res.status(200).json(successResponse(order, "Checkout successful", 200));
  } catch (error) {
    log.error("Error during checkout", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// get order history controller
const getOrderHistoryController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Fetching order history for user", { userId: req.user.userId });
  try {
    const orders = await storeService.getOrderHistory(req.user.userId, log);
    const list = Array.isArray(orders) ? orders : [];
    log.info("Order history fetched successfully", { userId: req.user.userId, count: list.length });
    return res.status(200).json(successResponse(list, "Order history fetched successfully", 200));
  } catch (error) {
    log.error("Error fetching order history", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// get order by id controller
const getOrderByIdController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Fetching order by ID", { orderId: req.params.orderId });
  try {
    const order = await storeService.getOrderById(req.params.orderId, req.user.userId);
    if (!order) {
      log.warn("Order not found", { orderId: req.params.orderId });
      return res.status(404).json(errorResponse({ message: "Order not found" }, 404));
    }
    log.info("Order fetched successfully", { orderId: order.id });
    return res.status(200).json(successResponse(order, "Order fetched successfully", 200));
  } catch (error) {
    log.error("Error fetching order", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// validate coupon controller
const validateCouponController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Validating coupon", { code: req.body.code, subtotal: req.body.subtotal });
  try {
    const result = await storeService.validateCoupon(req.body.code, req.body.subtotal);
    return res.status(200).json(successResponse(result, "Coupon applied successfully", 200));
  } catch (error) {
    log.warn("Coupon validation error", { error: error.message });
    return res.status(error.status || 400).json(errorResponse({ message: error.message }, error.status || 400));
  }
};

// get coupons list controller
const getCouponsController = async (req, res) => {
  try {
    const coupons = await storeService.getCoupons();
    return res.status(200).json(successResponse(coupons, "Coupons fetched successfully", 200));
  } catch (error) {
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// get product reviews controller
const getProductReviewsController = async (req, res) => {
  try {
    const reviews = await storeService.getProductReviews(req.params.id, req.user?.userId || null);
    return res.status(200).json(successResponse(reviews, "Product reviews fetched successfully", 200));
  } catch (error) {
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, 500));
  }
};

// add product review controller
const addProductReviewController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Adding product review", { productId: req.params.id, userId: req.user.userId });
  try {
    const review = await storeService.addProductReview(req.user.userId, {
      productId: req.params.id,
      rating: req.body.rating,
      comment: req.body.comment,
      photos: req.body.photos,
    });
    return res.status(201).json(successResponse(review, "Review submitted successfully! +50 Loyalty Points earned.", 201));
  } catch (error) {
    log.error("Error submitting review", { error: error.message });
    return res.status(error.status || 400).json(errorResponse({ message: error.message }, error.status || 400));
  }
};

// cancel order controller
const cancelOrderController = async (req, res) => {
  const log = createRequestLogger(req);
  log.info("Cancelling order", { orderId: req.params.orderId, userId: req.user.userId });
  try {
    const order = await storeService.cancelOrder(req.params.orderId, req.user.userId, req.body.reason);
    log.info("Order cancelled successfully", { orderId: req.params.orderId });
    return res.status(200).json(successResponse(order, "Order cancelled successfully", 200));
  } catch (error) {
    log.error("Error cancelling order", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, error.status || 500));
  }
};

// release pending unpaid order & restore cart controller
const releasePendingOrderController = async (req, res) => {
  const log = createRequestLogger(req);
  try {
    const result = await storeService.releasePendingOrder(req.params.orderId, req.user.userId, {
      reason: req.body?.reason || "Payment canceled or did not complete",
      restoreCart: req.body?.restoreCart !== false,
    });
    return res.status(200).json(successResponse(result, "Pending order released", 200));
  } catch (error) {
    log.error("Error releasing pending order", { error: error.message });
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, error.status || 500));
  }
};

// courier webhook receiver
const courierWebhookController = async (req, res) => {
  const log = createRequestLogger(req);
  try {
    const updated = await storeService.processCourierWebhook(
      req.params.providerKey,
      req.body,
      req.headers
    );
    return res.status(200).json(successResponse({ orderId: updated._id, status: updated.status }, "Webhook processed", 200));
  } catch (error) {
    log.warn("Courier webhook rejected", { error: error.message });
    return res.status(error.status || 400).json(errorResponse({ message: error.message }, error.status || 400));
  }
};

const getOrderInvoiceController = async (req, res) => {
  try {
    const { invoice } = await getCustomerOrderInvoice({
      orderId: req.params.orderId,
      userId: req.user.userId,
    });
    return sendInvoiceHttpResponse(res, invoice, {
      format: req.query.format || "json",
      autoprint: req.query.autoprint === "1" || req.query.autoprint === "true",
    });
  } catch (error) {
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, error.status || 500));
  }
};

const createOrderInvoiceLinkController = async (req, res) => {
  try {
    const data = await createSignedInvoiceLink({
      orderId: req.params.orderId,
      userId: req.user.userId,
      req,
    });
    return res.status(200).json(successResponse(data, "Invoice link created", 200));
  } catch (error) {
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, error.status || 500));
  }
};

const viewSignedOrderInvoiceController = async (req, res) => {
  try {
    const { invoice } = await getOrderInvoiceBySignedToken(req.params.token);
    return sendInvoiceHttpResponse(res, invoice, {
      format: req.query.format || "pdf",
      autoprint: req.query.autoprint === "1" || req.query.autoprint === "true",
    });
  } catch (error) {
    return res.status(error.status || 401).json(errorResponse({ message: error.message }, error.status || 401));
  }
};

const sendOrderInvoiceEmailController = async (req, res) => {
  try {
    const { order } = await getCustomerOrderInvoice({
      orderId: req.params.orderId,
      userId: req.user.userId,
    });
    const result = await emailOrderInvoice({ order });
    return res.status(200).json(successResponse(result, "Invoice email sent", 200));
  } catch (error) {
    return res.status(error.status || 500).json(errorResponse({ message: error.message }, error.status || 500));
  }
};

export default {
  createProductController,
  updateProductController,
  deleteProductController,
  getAllProductsController,
  getProductByIdController,
  addToCartController,
  removeFromCartController,
  getCartController,
  quoteCartController,
  checkoutController,
  releasePendingOrderController,
  courierWebhookController,
  getOrderHistoryController,
  getOrderByIdController,
  getOrderInvoiceController,
  createOrderInvoiceLinkController,
  viewSignedOrderInvoiceController,
  sendOrderInvoiceEmailController,
  cancelOrderController,
  validateCouponController,
  getCouponsController,
  getProductReviewsController,
  addProductReviewController,
};