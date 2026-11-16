import { getStripe } from '../../config/stripe.js';
import { httpError } from '../../utils/security.js';
export async function quoteOrder(items, address) {
 const shippingCents = Number(process.env.US_SHIPPING_CENTS);
 if (!Number.isInteger(shippingCents) || shippingCents < 0) throw httpError(503, 'Shipping is not configured.');
 const calculation = await getStripe().tax.calculations.create({ currency: 'usd',
  line_items: items.map((item, i) => ({ amount: item.unitPriceCents * item.quantity, reference: String(i), tax_behavior: 'exclusive', tax_code: process.env.STRIPE_MERCHANDISE_TAX_CODE || 'txcd_99999999' })),
  shipping_cost: { amount: shippingCents, tax_behavior: 'exclusive' },
  customer_details: { address: { line1: address.street, line2: address.street2, city: address.city, state: address.state, postal_code: address.postalCode, country: 'US' }, address_source: 'shipping' },
 });
 return { shippingCents, taxCents: calculation.tax_amount_exclusive, calculationId: calculation.id };
}
