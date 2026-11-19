import { getStripe } from '../../config/stripe.js';
import { httpError } from '../../utils/security.js';
export async function quoteOrder(items, address) {
  const envShipping = Number(process.env.US_SHIPPING_CENTS);
  const shippingCents = Number.isInteger(envShipping) && envShipping >= 0 ? envShipping : 500;
  let taxCents = 0;
  let calculationId = null;

  try {
    const calculation = await getStripe().tax.calculations.create({
      currency: 'usd',
      line_items: items.map((item, i) => ({
        amount: item.unitPriceCents * item.quantity,
        reference: String(i),
        tax_behavior: 'exclusive',
        tax_code: process.env.STRIPE_MERCHANDISE_TAX_CODE || 'txcd_99999999',
      })),
      shipping_cost: { amount: shippingCents, tax_behavior: 'exclusive' },
      customer_details: {
        address: {
          line1: address.street,
          line2: address.street2 || '',
          city: address.city,
          state: address.state,
          postal_code: address.postalCode,
          country: 'US',
        },
        address_source: 'shipping',
      },
    });
    taxCents = calculation.tax_amount_exclusive || 0;
    calculationId = calculation.id;
  } catch (taxErr) {
    console.warn('Stripe Tax calculation notice (falling back to standard rate):', taxErr.message);
    const subtotal = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
    taxCents = Math.round(subtotal * 0.075); // 7.5% estimated sales tax
  }

  return { shippingCents, taxCents, calculationId };
}
