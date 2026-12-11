import { httpError } from './security.js';

const US_STATE_RE = /^[A-Z]{2}$/;
const US_ZIP_RE = /^\d{5}(-\d{4})?$/;
const US_PHONE_RE = /^\+?1?\d{10,15}$/;

export function coerceSameAsShipping(value, defaultValue = true) {
  if (value === undefined || value === null) return defaultValue;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const clean = value.trim().toLowerCase();
    if (clean === 'false' || clean === '0' || clean === 'no') return false;
    if (clean === 'true' || clean === '1' || clean === 'yes') return true;
  }
  return Boolean(value);
}

export function cleanPhoneDigits(value = '') {
  const str = String(value || '').trim();
  if (!str) return '';
  if (str.startsWith('+')) {
    return '+' + str.slice(1).replace(/\D/g, '');
  }
  return str.replace(/\D/g, '');
}

export function pickAddressSnapshot(source = {}) {
  const src = source && typeof source === 'object' ? source : {};
  return {
    name: String(src.name || '').trim(),
    street: String(src.street || '').trim(),
    street2: String(src.street2 || '').trim(),
    landmark: String(src.landmark || '').trim(),
    city: String(src.city || '').trim(),
    state: String(src.state || '').trim().toUpperCase(),
    postalCode: String(src.postalCode || '').trim(),
    country: String(src.country || 'USA').trim() || 'USA',
    phoneNumber: cleanPhoneDigits(src.phoneNumber || ''),
  };
}

export function validateUsBillingAddress(rawBilling, { fallbackPhone = '', fallbackName = '' } = {}) {
  if (!rawBilling || typeof rawBilling !== 'object' || Array.isArray(rawBilling)) {
    throw httpError(400, 'Please enter a valid billing address.');
  }

  const snapshot = pickAddressSnapshot(rawBilling);
  if (!snapshot.name && fallbackName) {
    snapshot.name = String(fallbackName).trim();
  }
  if (!snapshot.phoneNumber && fallbackPhone) {
    snapshot.phoneNumber = cleanPhoneDigits(fallbackPhone);
  }

  if (!snapshot.street) {
    throw httpError(400, 'Billing street address is required.');
  }
  if (!snapshot.city) {
    throw httpError(400, 'Billing city is required.');
  }
  if (!US_STATE_RE.test(snapshot.state)) {
    throw httpError(400, 'Billing state should be a 2-letter US abbreviation.');
  }
  if (!US_ZIP_RE.test(snapshot.postalCode)) {
    throw httpError(400, 'Billing ZIP code must be a valid 5-digit US ZIP.');
  }
  if (!['USA', 'US'].includes(snapshot.country.toUpperCase())) {
    throw httpError(400, 'Choose a US billing address.');
  }
  if (!snapshot.phoneNumber) {
    throw httpError(400, 'Billing phone number is required.');
  }
  if (!US_PHONE_RE.test(snapshot.phoneNumber)) {
    throw httpError(400, 'Invalid billing phone number format.');
  }

  return snapshot;
}

export function resolveAddressBilling(addressData = {}, existingAddress = null) {
  const shipping = {
    ...(existingAddress || {}),
    ...(addressData || {}),
  };

  let billingSameAsShipping;
  if (addressData.billingSameAsShipping !== undefined) {
    billingSameAsShipping = coerceSameAsShipping(addressData.billingSameAsShipping, true);
  } else if (existingAddress && typeof existingAddress.billingSameAsShipping === 'boolean') {
    billingSameAsShipping = existingAddress.billingSameAsShipping;
  } else {
    billingSameAsShipping = true;
  }

  if (billingSameAsShipping) {
    return {
      billingSameAsShipping: true,
      billingAddress: pickAddressSnapshot(shipping),
    };
  }

  const candidate =
    addressData.billingAddress !== undefined ? addressData.billingAddress : existingAddress?.billingAddress;

  return {
    billingSameAsShipping: false,
    billingAddress: validateUsBillingAddress(candidate, {
      fallbackPhone: shipping.phoneNumber,
      fallbackName: shipping.name,
    }),
  };
}

export function resolveOrderBilling({ shippingAddress, billingSameAsShipping, billingAddress } = {}) {
  const hasExplicitToggle = billingSameAsShipping !== undefined && billingSameAsShipping !== null;
  const hasInlineBilling = Boolean(
    billingAddress && typeof billingAddress === 'object' && Object.keys(billingAddress).length > 0
  );

  let sameAsShipping;
  if (hasExplicitToggle) {
    sameAsShipping = coerceSameAsShipping(billingSameAsShipping, true);
  } else if (hasInlineBilling) {
    sameAsShipping = false;
  } else if (shippingAddress?.billingSameAsShipping === false && shippingAddress?.billingAddress?.street) {
    sameAsShipping = false;
  } else {
    sameAsShipping = true;
  }

  if (sameAsShipping) {
    return {
      billingSameAsShipping: true,
      billingAddressSnapshot: pickAddressSnapshot(shippingAddress),
    };
  }

  const candidate = hasInlineBilling ? billingAddress : shippingAddress?.billingAddress;
  return {
    billingSameAsShipping: false,
    billingAddressSnapshot: validateUsBillingAddress(candidate, {
      fallbackPhone: shippingAddress?.phoneNumber,
      fallbackName: shippingAddress?.name,
    }),
  };
}
