import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveBillingCycleFromPlan,
  resolvePlanAmount,
  classifyPlanTransition,
  formatUserSubscriptionSummary,
} from '../src/domain/subscriptionHelpers.js';

const goldPlan = { _id: 'plan_gold', name: 'Gold', planLevel: 1, price: 4.99, annualPrice: 49.99, googleAnnualProductId: 'mcr_gold_annual' };
const platinumPlan = { _id: 'plan_plat', name: 'Platinum', planLevel: 2, price: 9.99, annualPrice: 99.99, appleAnnualProductId: 'com.pe.mcr.plat.annual' };

test('resolveBillingCycleFromPlan and resolvePlanAmount detect annual vs monthly SKUs', () => {
  assert.equal(resolveBillingCycleFromPlan(goldPlan, 'mcr_gold_annual'), 'annual');
  assert.equal(resolveBillingCycleFromPlan(goldPlan, 'mcr_gold_monthly'), 'monthly');
  assert.equal(resolveBillingCycleFromPlan(platinumPlan, 'com.pe.mcr.plat.annual'), 'annual');
  assert.equal(resolvePlanAmount(goldPlan, 'monthly'), 4.99);
  assert.equal(resolvePlanAmount(goldPlan, 'annual'), 49.99);
});

test('classifyPlanTransition distinguishes purchase, upgrade, downgrade, cancel, renewal, and no-op', () => {
  const future = new Date(Date.now() + 30 * 86400000);
  const further = new Date(Date.now() + 60 * 86400000);

  assert.equal(classifyPlanTransition({ previousSub: null, nextPlan: goldPlan }), 'purchased');

  assert.equal(
    classifyPlanTransition({
      previousSub: { subscriptionId: goldPlan, status: 'active', autoRenew: true, billingCycle: 'monthly', endDate: future },
      nextPlan: platinumPlan,
      nextBillingCycle: 'monthly',
      nextStatus: 'active',
      nextAutoRenew: true,
      nextEndDate: future,
    }),
    'upgraded'
  );

  assert.equal(
    classifyPlanTransition({
      previousSub: { subscriptionId: platinumPlan, status: 'active', autoRenew: true, billingCycle: 'monthly', endDate: future },
      nextPlan: goldPlan,
      nextBillingCycle: 'monthly',
      nextStatus: 'active',
      nextAutoRenew: true,
      nextEndDate: future,
    }),
    'downgraded'
  );

  assert.equal(
    classifyPlanTransition({
      previousSub: { subscriptionId: goldPlan, status: 'active', autoRenew: true, billingCycle: 'monthly', endDate: future },
      nextPlan: goldPlan,
      nextBillingCycle: 'monthly',
      nextStatus: 'active',
      nextAutoRenew: false,
      nextEndDate: future,
    }),
    'cancelled'
  );

  assert.equal(
    classifyPlanTransition({
      previousSub: { subscriptionId: goldPlan, status: 'active', autoRenew: true, billingCycle: 'monthly', endDate: future },
      nextPlan: goldPlan,
      nextBillingCycle: 'monthly',
      nextStatus: 'active',
      nextAutoRenew: true,
      nextEndDate: further,
    }),
    'renewed'
  );

  assert.equal(
    classifyPlanTransition({
      previousSub: { subscriptionId: goldPlan, status: 'active', autoRenew: true, billingCycle: 'monthly', endDate: future },
      nextPlan: goldPlan,
      nextBillingCycle: 'monthly',
      nextStatus: 'active',
      nextAutoRenew: true,
      nextEndDate: future,
    }),
    null
  );
});

test('formatUserSubscriptionSummary marks non-renewing active subscriptions as Cancels at Period End', () => {
  const future = new Date(Date.now() + 10 * 86400000).toISOString();
  const cancelling = formatUserSubscriptionSummary(
    {
      _id: 'sub1',
      subscriptionId: platinumPlan,
      status: 'active',
      autoRenew: false,
      billingCycle: 'monthly',
      provider: 'apple',
      startDate: new Date().toISOString(),
      endDate: future,
    },
    { tierName: 'Platinum', tierLevel: 2, validUntil: future, capabilities: { musicStream: true } }
  );

  assert.equal(cancelling.hasPaidSubscription, true);
  assert.equal(cancelling.willCancelAtPeriodEnd, true);
  assert.equal(cancelling.displayStatus, 'Cancels at Period End');

  const freeSummary = formatUserSubscriptionSummary(null, {
    tierName: 'Free',
    tierLevel: 0,
    validUntil: null,
    capabilities: {},
  });
  assert.equal(freeSummary.hasPaidSubscription, false);
  assert.equal(freeSummary.displayStatus, 'Free Plan');
});
