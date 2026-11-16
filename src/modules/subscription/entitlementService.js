import UserSubscription from '../../models/UserSubscription.js';
import { entitlementFromSubscriptions } from '../../domain/entitlements.js';
export async function getEntitlements(userId) {
  const records = await UserSubscription.find({ userId, status: { $in: ['active', 'grace'] } }).populate('subscriptionId').lean();
  return { ...entitlementFromSubscriptions(records), serverTime: new Date().toISOString() };
}
