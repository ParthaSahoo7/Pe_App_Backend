import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pickAddressSnapshot,
  validateUsBillingAddress,
  resolveAddressBilling,
  resolveOrderBilling,
  lookupUsZipCode,
} from '../src/utils/addressBilling.js';

const shippingSample = {
  name: 'Jordan Lee',
  street: '742 Evergreen Terrace',
  street2: 'Apt 2B',
  landmark: 'Near Park',
  city: 'Austin',
  state: 'tx',
  postalCode: '78701',
  country: 'USA',
  phoneNumber: '+1 (512) 555-0199',
};

test('resolveAddressBilling saves identical billing address when billingSameAsShipping is true', () => {
  const result = resolveAddressBilling({
    ...shippingSample,
    billingSameAsShipping: true,
  });

  assert.equal(result.billingSameAsShipping, true);
  assert.deepEqual(result.billingAddress, {
    name: 'Jordan Lee',
    street: '742 Evergreen Terrace',
    street2: 'Apt 2B',
    landmark: 'Near Park',
    city: 'Austin',
    state: 'TX',
    postalCode: '78701',
    country: 'USA',
    phoneNumber: '+15125550199',
  });
});

test('resolveAddressBilling validates and stores separate US billing address when billingSameAsShipping is false', () => {
  const result = resolveAddressBilling({
    ...shippingSample,
    billingSameAsShipping: false,
    billingAddress: {
      name: 'Jordan Billing',
      street: '100 Congress Ave',
      street2: 'Suite 400',
      city: 'Austin',
      state: 'tx',
      postalCode: '78702',
      country: 'USA',
      phoneNumber: '5125550100',
    },
  });

  assert.equal(result.billingSameAsShipping, false);
  assert.equal(result.billingAddress.street, '100 Congress Ave');
  assert.equal(result.billingAddress.state, 'TX');
  assert.equal(result.billingAddress.postalCode, '78702');
});

test('validateUsBillingAddress rejects invalid US state or ZIP', () => {
  assert.throws(
    () =>
      validateUsBillingAddress({
        name: 'Test',
        street: '100 Main St',
        city: 'Austin',
        state: 'TEX',
        postalCode: '78701',
        country: 'USA',
        phoneNumber: '5125550100',
      }),
    /2-letter US abbreviation/
  );

  assert.throws(
    () =>
      validateUsBillingAddress({
        name: 'Test',
        street: '100 Main St',
        city: 'Austin',
        state: 'TX',
        postalCode: '787',
        country: 'USA',
        phoneNumber: '5125550100',
      }),
    /ZIP code/
  );
});

test('resolveOrderBilling uses separate billing snapshot when overridden at checkout', () => {
  const resolved = resolveOrderBilling({
    shippingAddress: pickAddressSnapshot(shippingSample),
    billingSameAsShipping: false,
    billingAddress: {
      name: 'Finance Dept',
      street: '500 W 2nd St',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'USA',
      phoneNumber: '+15125550144',
    },
  });

  assert.equal(resolved.billingSameAsShipping, false);
  assert.equal(resolved.billingAddressSnapshot.name, 'Finance Dept');
  assert.equal(resolved.billingAddressSnapshot.street, '500 W 2nd St');
});

test('resolveOrderBilling defaults to shipping snapshot when billingSameAsShipping is true', () => {
  const shipping = {
    ...pickAddressSnapshot(shippingSample),
    billingSameAsShipping: false,
    billingAddress: {
      name: 'Other',
      street: '999 Other Rd',
      city: 'Dallas',
      state: 'TX',
      postalCode: '75201',
      country: 'USA',
      phoneNumber: '+12145550100',
    },
  };

  const resolved = resolveOrderBilling({
    shippingAddress: shipping,
    billingSameAsShipping: true,
  });

  assert.equal(resolved.billingSameAsShipping, true);
  assert.equal(resolved.billingAddressSnapshot.street, '742 Evergreen Terrace');
});

test('lookupUsZipCode resolves city and state and validates US ZIP format', async () => {
  await assert.rejects(
    () => lookupUsZipCode('123', { useCache: false }),
    /5-digit US ZIP code/
  );

  let calls = 0;
  const fakeFetch = async () => {
    calls += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        places: [{ 'place name': 'Beverly Hills', 'state abbreviation': 'CA' }],
      }),
    };
  };

  const first = await lookupUsZipCode('90210-1234', { fetchImpl: fakeFetch, useCache: true });
  const second = await lookupUsZipCode('90210', { fetchImpl: fakeFetch, useCache: true });
  assert.deepEqual(first, { zip: '90210', city: 'Beverly Hills', state: 'CA', country: 'USA' });
  assert.deepEqual(second, first);
  assert.equal(calls, 1);

  await assert.rejects(
    () =>
      lookupUsZipCode('00000', {
        fetchImpl: async () => ({ ok: false, status: 404 }),
        useCache: false,
      }),
    /not found/
  );
});
