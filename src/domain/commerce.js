export function quantity(value) {
 if (!Number.isInteger(value) || value < 1 || value > 99) throw Object.assign(new Error('Quantity must be an integer from 1 to 99.'), { status: 400 });
 return value;
}
export function cents(value) {
 if (!Number.isFinite(value) || value < 0 || value > 1_000_000) throw Object.assign(new Error('Invalid price.'), { status: 400 });
 return Math.round(value * 100);
}
export function orderLines(items) {
 if (!items.length) throw Object.assign(new Error('Cart is empty.'), { status: 400 });
 return items.map(({ product, quantity: q, size, color }) => {
  quantity(q);
  if (!product || product.isActive === false || product.stock < q) throw Object.assign(new Error('A product is unavailable.'), { status: 409 });
  return { product: product._id, title: product.name, quantity: q, unitPriceCents: cents(product.price), size: size || '', color: color || '' };
 });
}
