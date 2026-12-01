import Subscription from '../../models/Subscription.js';
import { DEFAULT_MEMBERSHIP_PLANS } from '../../domain/membershipCatalog.js';

export async function ensureDefaultSubscriptions() {
  const results = [];
  for (const plan of DEFAULT_MEMBERSHIP_PLANS) {
    const doc = await Subscription.findOneAndUpdate(
      { name: plan.name },
      {
        $setOnInsert: {
          planLevel: plan.planLevel,
          price: plan.price,
          annualPrice: plan.annualPrice,
          currency: plan.currency,
          durationMonths: plan.durationMonths,
          isActive: plan.isActive,
          tagline: plan.tagline,
          description: plan.description,
          features: plan.features,
          capabilities: plan.capabilities,
        },
      },
      { upsert: true, new: true }
    );
    results.push(doc);
  }
  return results;
}

const getAllSubscriptions = async (log) => {
  log.info('Fetching all subscriptions from the database');
  try {
    let subscriptions = await Subscription.find({ isActive: true }).sort({ planLevel: 1, price: 1 }).lean();
    if (subscriptions.length === 0) {
      await ensureDefaultSubscriptions();
      subscriptions = await Subscription.find({ isActive: true }).sort({ planLevel: 1, price: 1 }).lean();
    }
    log.info(`Fetched ${subscriptions.length} subscriptions successfully`);
    return subscriptions;
  } catch (error) {
    log.error(`Error fetching subscriptions: ${error.message}`);
    throw { status: 500, message: 'Failed to fetch subscriptions. Please try again.' };
  }
};

const getSubscriptionById = async (subscriptionId, log) => {
  log.info(`Fetching subscription with ID: ${subscriptionId}`);
  try {
    const subscription = await Subscription.findById(subscriptionId).lean();
    if (!subscription) {
      log.warn(`Subscription not found for ID: ${subscriptionId}`);
      throw { status: 404, message: 'Subscription not found.' };
    }
    log.info(`Subscription fetched successfully for ID: ${subscriptionId}`);
    return subscription;
  } catch (error) {
    log.error(`Error fetching subscription by ID: ${error.message}`);
    throw { status: error.status || 500, message: error.message || 'Failed to fetch subscription. Please try again.' };
  }
};

export default {
  getAllSubscriptions,
  getSubscriptionById,
};
