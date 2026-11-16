import Stripe from 'stripe';
export function getStripe() {
 if (!process.env.STRIPE_SECRET_KEY) throw Object.assign(new Error('Merchandise payments are not configured.'), { status: 503 });
 return new Stripe(process.env.STRIPE_SECRET_KEY);
}
