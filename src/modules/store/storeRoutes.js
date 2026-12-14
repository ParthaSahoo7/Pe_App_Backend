import express from 'express';
import { check } from 'express-validator';
import authorizeUser, { requireRole } from '../../middlewares/authorizeUser.js';
import storeController from './storeController.js';
import { cacheMiddleware } from '../../utils/cache.js';
// Define the router
const router = express.Router();

// create product

router.post(
  '/create-product',
  authorizeUser, requireRole('admin'),
  [
    check('name', 'Product name is required').notEmpty(),
    check('price', 'Product price is required').isNumeric(),
    check('description', 'Product description is required').notEmpty(),
    check('category', 'Product category is required').notEmpty(),
  ],
  storeController.createProductController
);
// update product
router.put(
  '/update-product/:id',
  authorizeUser, requireRole('admin'),
  [
    check('name', 'Product name is required').notEmpty(),
    check('price', 'Product price is required').isNumeric(),
    check('description', 'Product description is required').notEmpty(),
    check('category', 'Product category is required').notEmpty(),
  ],
  storeController.updateProductController
);
// delete product
router.delete(
  '/delete-product/:id',
  authorizeUser, requireRole('admin'),
  storeController.deleteProductController
);
// get all product
router.get(
  '/products',
  authorizeUser,
  cacheMiddleware(45, 'store:products'),
  storeController.getAllProductsController
);
// get product by id
router.get(
  '/product/:id',
  authorizeUser,
  cacheMiddleware(45, 'store:product'),
  storeController.getProductByIdController
);

// get cart
router.get(
  '/cart',
  authorizeUser,
  storeController.getCartController
);

// add product to cart
router.post(
  '/add-to-cart',
  authorizeUser,
  [
    check('productId', 'Product ID is required').notEmpty(),
    check('quantity', 'Quantity must be 1-99').isInt({ min: 1, max: 99 }).toInt(),
  ],
  storeController.addToCartController
);
// remove product from cart
router.delete(
  '/remove-from-cart/:productId',
  authorizeUser,
  storeController.removeFromCartController
);
// quote cart before checkout
router.post(
  '/quote',
  authorizeUser,
  storeController.quoteCartController
);
// checkout cart
router.post(
  '/checkout',
  authorizeUser,
  storeController.checkoutController
);
// release unpaid pending order & restore cart
router.post(
  '/order/:orderId/release-pending',
  authorizeUser,
  storeController.releasePendingOrderController
);
// external courier webhook receiver (secret authenticated)
router.post(
  '/courier-webhook/:providerKey',
  storeController.courierWebhookController
);
// get order history
router.get(
  '/order-history',
  authorizeUser,
  storeController.getOrderHistoryController
);
// get order details
router.get(
  '/order/:orderId',
  authorizeUser,
  storeController.getOrderByIdController
);
// get order invoice (JSON, HTML, or PDF via ?format=json|html|pdf)
router.get(
  '/order/:orderId/invoice',
  authorizeUser,
  storeController.getOrderInvoiceController
);
// create signed short-lived invoice download/view URL for browser/system share
router.post(
  '/order/:orderId/invoice-link',
  authorizeUser,
  storeController.createOrderInvoiceLinkController
);
// email invoice/receipt to customer
router.post(
  '/order/:orderId/send-invoice',
  authorizeUser,
  storeController.sendOrderInvoiceEmailController
);
// signed invoice viewer (no auth header required; short-lived JWT-scoped link)
router.get(
  '/invoice/:token',
  storeController.viewSignedOrderInvoiceController
);
// cancel order
router.post(
  '/order/:orderId/cancel',
  authorizeUser,
  storeController.cancelOrderController
);

// Coupons & promo codes
router.get(
  '/coupons',
  authorizeUser,
  storeController.getCouponsController
);
router.post(
  '/apply-coupon',
  authorizeUser,
  [
    check('code', 'Coupon code is required').notEmpty(),
  ],
  storeController.validateCouponController
);

// Product reviews & ratings
router.get(
  '/product/:id/reviews',
  authorizeUser,
  storeController.getProductReviewsController
);
router.post(
  '/product/:id/reviews',
  authorizeUser,
  [
    check('rating', 'Rating must be 1 to 5').isInt({ min: 1, max: 5 }).toInt(),
    check('comment', 'Review comment is required').notEmpty(),
  ],
  storeController.addProductReviewController
);

// export the router
export default router;
