export function resolveBillingCycleFromPlan(plan, productId = '', fallback = 'monthly') {
  if (!plan || !productId) return fallback === 'annual' ? 'annual' : 'monthly';
  if (
    (plan.appleAnnualProductId && plan.appleAnnualProductId === productId) ||
    (plan.googleAnnualProductId && plan.googleAnnualProductId === productId)
  ) {
    return 'annual';
  }
  return 'monthly';
}

export function resolvePlanAmount(plan, billingCycle = 'monthly') {
  if (!plan) return 0;
  if (billingCycle === 'annual') {
    const annual = Number(plan.annualPrice);
    if (Number.isFinite(annual) && annual > 0) return annual;
  }
  const monthly = Number(plan.price);
  return Number.isFinite(monthly) && monthly >= 0 ? monthly : 0;
}

export function classifyPlanTransition({
  previousSub = null,
  nextPlan,
  nextBillingCycle = 'monthly',
  nextStatus = 'active',
  nextAutoRenew = true,
  nextEndDate = null,
} = {}) {
  if (!previousSub) {
    return nextStatus === 'grace' ? 'grace' : 'purchased';
  }
  if (nextStatus === 'revoked' && previousSub.status !== 'revoked') {
    return 'revoked';
  }
  if (nextStatus === 'expired' && previousSub.status !== 'expired') {
    return 'expired';
  }
  if (nextStatus === 'grace' && previousSub.status !== 'grace') {
    return 'grace';
  }

  const prevPlan = previousSub.subscriptionId && typeof previousSub.subscriptionId === 'object'
    ? previousSub.subscriptionId
    : null;
  const prevPlanId = prevPlan ? String(prevPlan._id || prevPlan.id || '') : String(previousSub.subscriptionId || '');
  const nextPlanId = String(nextPlan?._id || nextPlan?.id || '');

  if (prevPlanId && nextPlanId && prevPlanId !== nextPlanId) {
    const prevLevel = Number(prevPlan?.planLevel ?? 0);
    const nextLevel = Number(nextPlan?.planLevel ?? 0);
    if (nextLevel > prevLevel) return 'upgraded';
    if (nextLevel < prevLevel) return 'downgraded';
    return 'cycle_changed';
  }

  if (previousSub.billingCycle && nextBillingCycle && previousSub.billingCycle !== nextBillingCycle) {
    return 'cycle_changed';
  }

  if (['active', 'grace'].includes(nextStatus)) {
    if (previousSub.autoRenew === true && nextAutoRenew === false) {
      return 'cancelled';
    }
    if (previousSub.autoRenew === false && nextAutoRenew === true) {
      return 'reactivated';
    }
  }

  const prevEndMs = previousSub.endDate ? new Date(previousSub.endDate).getTime() : 0;
  const nextEndMs = nextEndDate ? new Date(nextEndDate).getTime() : 0;
  if (nextEndMs > prevEndMs + 60 * 60 * 1000) {
    return 'renewed';
  }

  return null;
}

export function formatUserSubscriptionSummary(subDoc, entitlement) {
  const plan = subDoc?.subscriptionId && typeof subDoc.subscriptionId === 'object' ? subDoc.subscriptionId : null;
  const status = subDoc?.status || (entitlement?.tierLevel > 0 ? 'active' : 'free');
  const autoRenew = Boolean(subDoc?.autoRenew);
  const isPaidActive = Boolean(subDoc && ['active', 'grace'].includes(status) && (entitlement?.tierLevel ?? 0) > 0);
  const willCancelAtPeriodEnd = isPaidActive && !autoRenew;

  let displayStatus = 'Free Plan';
  if (status === 'grace') displayStatus = 'Payment Issue · Grace Period';
  else if (willCancelAtPeriodEnd) displayStatus = 'Cancels at Period End';
  else if (status === 'active' && isPaidActive) displayStatus = 'Active · Auto-Renewing';
  else if (status === 'cancelled') displayStatus = 'Cancelled';
  else if (status === 'expired') displayStatus = 'Expired';
  else if (status === 'revoked') displayStatus = 'Revoked';

  return {
    userSubscriptionId: subDoc?._id ? String(subDoc._id) : null,
    subscriptionId: plan?._id ? String(plan._id) : subDoc?.subscriptionId ? String(subDoc.subscriptionId) : null,
    tierName: entitlement?.tierName || plan?.name || 'Free',
    tierLevel: Number(entitlement?.tierLevel ?? plan?.planLevel ?? 0),
    status: isPaidActive ? status : subDoc?.status || 'free',
    displayStatus,
    hasPaidSubscription: isPaidActive,
    billingCycle: subDoc?.billingCycle || 'monthly',
    provider: subDoc?.provider || 'free',
    productId: subDoc?.productId || '',
    autoRenew,
    willCancelAtPeriodEnd,
    startDate: subDoc?.startDate || null,
    endDate: subDoc?.endDate || entitlement?.validUntil || null,
    cancelledAt: subDoc?.cancelledAt || null,
    validUntil: entitlement?.validUntil || subDoc?.endDate || null,
    capabilities: entitlement?.capabilities || {},
    serverTime: entitlement?.serverTime || new Date().toISOString(),
  };
}
