export function quantity(value) {
  if (!Number.isInteger(value) || value < 1 || value > 99) {
    throw Object.assign(new Error('Quantity must be an integer from 1 to 99.'), { status: 400 });
  }
  return value;
}

export function cents(value) {
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
    throw Object.assign(new Error('Invalid price.'), { status: 400 });
  }
  return Math.round(value * 100);
}

export function resolveVariantKey(size = '', color = '') {
  const cleanSize = String(size || '').trim();
  const cleanColor = String(color || '').trim();
  return cleanColor && cleanSize ? `${cleanColor}_${cleanSize}` : '';
}

export function resolveProductStock(product, size = '', color = '') {
  const variantKey = resolveVariantKey(size, color);
  const matrix = product?.variantStock;
  if (variantKey && matrix && typeof matrix === 'object' && matrix[variantKey] !== undefined) {
    return Math.max(0, Number(matrix[variantKey]) || 0);
  }
  return Math.max(0, Number(product?.stock) || 0);
}

export function orderLines(items) {
  if (!items.length) throw Object.assign(new Error('Cart is empty.'), { status: 400 });
  return items.map(({ product, quantity: q, size, color }) => {
    quantity(q);
    if (!product || product.isActive === false) {
      throw Object.assign(new Error('A product is unavailable.'), { status: 409 });
    }
    const cleanSize = String(size || '').trim();
    const cleanColor = String(color || '').trim();
    const availableStock = resolveProductStock(product, cleanSize, cleanColor);
    if (availableStock < q) {
      throw Object.assign(new Error(`"${product.name}" does not have enough stock available.`), {
        status: 409,
      });
    }
    const line = {
      product: product._id,
      title: product.name,
      quantity: q,
      unitPriceCents: cents(product.price),
    };
    if (cleanSize) line.size = cleanSize;
    if (cleanColor) line.color = cleanColor;
    const variantKey = resolveVariantKey(cleanSize, cleanColor);
    if (
      variantKey &&
      product.variantStock &&
      typeof product.variantStock === 'object' &&
      product.variantStock[variantKey] !== undefined
    ) {
      line.variantKey = variantKey;
    }
    return line;
  });
}

export function calculateCouponDiscountCents(coupon, subtotalCents) {
  if (!coupon || subtotalCents <= 0) return 0;
  const subtotal = subtotalCents / 100;
  if (coupon.minOrderAmount && subtotal < coupon.minOrderAmount) return 0;
  let discountCents = 0;
  if (coupon.discountType === 'percentage') {
    discountCents = Math.round((subtotalCents * coupon.discountValue) / 100);
  } else {
    discountCents = Math.round((Number(coupon.discountValue) || 0) * 100);
  }
  if (coupon.maxDiscountAmount && coupon.maxDiscountAmount > 0) {
    discountCents = Math.min(discountCents, Math.round(coupon.maxDiscountAmount * 100));
  }
  return Math.max(0, Math.min(discountCents, subtotalCents));
}

/**
 * Returns true if a coupon should appear in the public storefront "See All Coupons" list.
 * Private coupons remain redeemable when entered manually by code, but are hidden here.
 */
export function isPublicRedeemableCoupon(coupon, now = new Date()) {
  if (!coupon || coupon.isActive === false) return false;
  if (coupon.visibility === 'private') return false;
  if (coupon.expiresAt) {
    const expiresTime = new Date(coupon.expiresAt).getTime();
    if (Number.isFinite(expiresTime) && expiresTime <= now.getTime()) {
      return false;
    }
  }
  if (
    typeof coupon.usageLimit === 'number' &&
    coupon.usageLimit > 0 &&
    (Number(coupon.usedCount) || 0) >= coupon.usageLimit
  ) {
    return false;
  }
  return true;
}
