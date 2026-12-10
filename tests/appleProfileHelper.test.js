import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAppleUsernameBase,
  generateUniqueAppleUsername,
  isPrivateAppleRelayEmail,
  resolveAuthDisplayName,
} from '../src/modules/auth/appleProfileHelper.js';

test('Apple private relay detection identifies relay domains and flags', () => {
  assert.equal(isPrivateAppleRelayEmail('x8k2m9p4q7@privaterelay.appleid.com'), true);
  assert.equal(isPrivateAppleRelayEmail('user@example.com', true), true);
  assert.equal(isPrivateAppleRelayEmail('partha@gmail.com', false), false);
});

test('buildAppleUsernameBase prefers user name over private relay hash and avoids random fallback usernames', () => {
  assert.equal(
    buildAppleUsernameBase({
      email: 'x8k2m9p4q7@privaterelay.appleid.com',
      firstName: 'Partha',
      lastName: 'Sarathi',
      isPrivateEmail: true,
    }),
    'partha.sarathi'
  );

  assert.equal(
    buildAppleUsernameBase({
      email: 'x8k2m9p4q7@privaterelay.appleid.com',
      isPrivateEmail: true,
    }),
    'listener'
  );

  assert.equal(
    buildAppleUsernameBase({
      email: 'partha.real@icloud.com',
      isPrivateEmail: false,
    }),
    'partha.real'
  );
});

test('generateUniqueAppleUsername disambiguates colliding names', async () => {
  const taken = new Set(['partha.sarathi']);
  const unique = await generateUniqueAppleUsername(
    {
      email: 'x8k2m9p4q7@privaterelay.appleid.com',
      firstName: 'Partha',
      lastName: 'Sarathi',
      isPrivateEmail: true,
    },
    async (candidate) => taken.has(candidate)
  );
  assert.match(unique, /^partha\.sarathi_[a-f0-9]{6}$/);
});

test('resolveAuthDisplayName hides raw privaterelay prefix when no first/last name is saved', () => {
  assert.equal(
    resolveAuthDisplayName({
      email: 'x8k2m9p4q7@privaterelay.appleid.com',
      username: 'x8k2m9p4q7',
      firstName: '',
      lastName: '',
    }),
    'Music Listener'
  );

  assert.equal(
    resolveAuthDisplayName({
      email: 'x8k2m9p4q7@privaterelay.appleid.com',
      username: 'partha.sarathi',
      firstName: 'Partha',
      lastName: 'Sarathi',
    }),
    'Partha Sarathi'
  );
});
