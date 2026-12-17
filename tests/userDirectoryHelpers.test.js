import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdminUsersFilter,
  resolveUsersSort,
  formatUsersDirectoryCsv,
} from '../src/modules/admin/userDirectoryHelpers.js';

test('buildAdminUsersFilter builds role, status, email verification, and escaped search filters', () => {
  const filter = buildAdminUsersFilter({
    role: 'artist',
    status: 'active',
    verified: 'verified',
    search: 'aria+test@example.com',
  });

  assert.deepEqual(filter.isDeleted, { $ne: true });
  assert.equal(filter.role, 'artist');
  assert.deepEqual(filter.isBan, { $ne: true });
  assert.deepEqual(filter.isDeactivated, { $ne: true });
  assert.equal(filter.isEmailVerified, true);
  assert.equal(Array.isArray(filter.$or), true);
  assert.equal(filter.$or.length, 5);
  assert.ok(filter.$or[0].username instanceof RegExp);

  const bannedFilter = buildAdminUsersFilter({ status: 'banned', verified: 'unverified' });
  assert.equal(bannedFilter.isBan, true);
  assert.deepEqual(bannedFilter.isEmailVerified, { $ne: true });

  const deletedFilter = buildAdminUsersFilter({
    status: 'deleted',
    search: 'former@example.com',
  });
  assert.equal(deletedFilter.isDeleted, true);
  assert.equal(deletedFilter.$or.length, 7);
});

test('resolveUsersSort maps newest, oldest, deleted, and alphabetical name sorting', () => {
  assert.deepEqual(resolveUsersSort('newest'), { createdAt: -1, _id: -1 });
  assert.deepEqual(resolveUsersSort('oldest'), { createdAt: 1, _id: 1 });
  assert.deepEqual(resolveUsersSort('name'), { username: 1, email: 1, _id: 1 });
  assert.deepEqual(resolveUsersSort('deleted'), { deletedAt: -1, _id: -1 });
});

test('formatUsersDirectoryCsv exports sanitized headers and prevents formula injection', () => {
  const csv = formatUsersDirectoryCsv([
    {
      _id: 'usr1',
      username: '=cmd()',
      firstName: 'Aria',
      lastName: 'Vance',
      email: 'aria@example.com',
      countryCode: '+1',
      phoneNumber: '5551234',
      role: 'artist',
      isEmailVerified: true,
      isBan: false,
      isDeactivated: false,
      subscription: { planName: 'All Access Pass' },
      orderCount: 2,
      totalSpent: 129.5,
      createdAt: '2026-12-01T10:00:00.000Z',
    },
    {
      _id: 'usr2',
      username: 'deleted_usr2_1',
      email: 'deleted+usr2.1@deleted.local',
      deletedOriginalEmail: 'old@example.com',
      deletedOriginalUsername: 'olduser',
      role: 'user',
      isEmailVerified: true,
      isDeleted: true,
      isPiiPurged: false,
      orderCount: 0,
      totalSpent: 0,
      createdAt: '2026-12-01T10:00:00.000Z',
    },
  ]);

  const lines = csv.split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /"User ID","Username","Full Name"/);
  assert.doesNotMatch(lines[0], /Loyalty/i);
  assert.match(lines[1], /"'=cmd\(\)"/);
  assert.match(lines[1], /All Access Pass/);
  assert.match(lines[1], /129\.50/);
  assert.match(lines[2], /old@example\.com/);
  assert.match(lines[2], /"Deleted"/);
});
