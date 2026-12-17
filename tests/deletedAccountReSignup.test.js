import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RETENTION_DAYS,
  buildArchivedAccountPatch,
  archiveDeletedUsersForIdentity,
  resolveAvailableUsername,
  purgeDeletedUserPii,
  purgeExpiredDeletedUsers,
} from '../src/modules/auth/deletedAccountHelper.js';

test('buildArchivedAccountPatch generates unique anonymized identity and 30-day retention metadata', () => {
  const fixedNow = Date.UTC(2026, 0, 1, 0, 0, 0);
  const patchA = buildArchivedAccountPatch(
    '507f1f77bcf86cd799439011',
    { email: 'Listener@Example.com', username: 'listener1' },
    { deletedBy: 'self', now: fixedNow }
  );
  const patchB = buildArchivedAccountPatch('507f1f77bcf86cd799439011', fixedNow);

  assert.equal(patchA.isDeleted, true);
  assert.equal(patchA.isDeactivated, true);
  assert.equal(patchA.deletedBy, 'self');
  assert.equal(patchA.deletedOriginalEmail, 'listener@example.com');
  assert.equal(patchA.deletedOriginalUsername, 'listener1');
  assert.equal(patchA.isPiiPurged, false);
  assert.equal(patchA.purgedAt, null);
  assert.equal(
    patchA.purgeAfter.getTime() - patchA.deletedAt.getTime(),
    RETENTION_DAYS * 24 * 60 * 60 * 1000
  );
  assert.match(patchA.email, /^\S+@\S+\.\S+$/);
  assert.equal(patchA.email, patchA.email.toLowerCase());
  assert.match(patchA.username, /^deleted_507f1f77bcf86cd799439011_/);
  assert.notEqual(patchA.email, patchB.email);
  assert.notEqual(patchA.username, patchB.username);
});

test('archiveDeletedUsersForIdentity archives matching soft-deleted rows and preserves original email', async () => {
  const rows = [
    { _id: 'user-del-1', email: 'partharocking4u@gmail.com', username: 'partharocking4u', isDeleted: true },
    { _id: 'user-active', email: 'active@example.com', username: 'active', isDeleted: false },
  ];

  const fakeModel = {
    find(filter) {
      const matched = rows.filter((r) => {
        if (filter.isDeleted !== r.isDeleted) return false;
        return filter.$or.some((cond) =>
          (cond.email && cond.email === r.email) || (cond.username && cond.username === r.username)
        );
      });
      return {
        select() { return this; },
        session() { return this; },
        async lean() { return matched; },
      };
    },
    async updateOne(where, update) {
      const target = rows.find((r) => r._id === where._id && r.isDeleted === where.isDeleted);
      if (target) Object.assign(target, update.$set);
    },
    async exists(where) {
      return rows.some((r) => r.username === where.username);
    },
  };

  const count = await archiveDeletedUsersForIdentity(fakeModel, {
    email: 'ParthaRocking4u@gmail.com',
    username: 'partharocking4u',
  });
  assert.equal(count, 1);
  assert.notEqual(rows[0].email, 'partharocking4u@gmail.com');
  assert.notEqual(rows[0].username, 'partharocking4u');
  assert.equal(rows[0].deletedOriginalEmail, 'partharocking4u@gmail.com');
  assert.equal(rows[1].email, 'active@example.com');

  const resolvedFree = await resolveAvailableUsername(fakeModel, 'partharocking4u');
  assert.equal(resolvedFree, 'partharocking4u');

  const resolvedCollision = await resolveAvailableUsername(fakeModel, 'active');
  assert.match(resolvedCollision, /^active_[a-f0-9]{6}$/);
});

test('purgeDeletedUserPii and purgeExpiredDeletedUsers scrub only expired deleted accounts', async () => {
  const now = new Date('2026-02-15T00:00:00.000Z');
  const users = [
    {
      _id: 'del-expired',
      email: 'deleted+del-expired.1@deleted.local',
      username: 'deleted_del-expired_1',
      firstName: 'Old',
      lastName: 'User',
      phoneNumber: '5551234',
      deletedOriginalEmail: 'expired@example.com',
      deletedOriginalUsername: 'expireduser',
      isDeleted: true,
      isPiiPurged: false,
      purgeAfter: new Date('2026-02-01T00:00:00.000Z'),
      tokenVersion: 1,
    },
    {
      _id: 'del-fresh',
      email: 'deleted+del-fresh.1@deleted.local',
      username: 'deleted_del-fresh_1',
      firstName: 'Recent',
      lastName: 'User',
      deletedOriginalEmail: 'fresh@example.com',
      deletedOriginalUsername: 'freshuser',
      isDeleted: true,
      isPiiPurged: false,
      purgeAfter: new Date('2026-03-01T00:00:00.000Z'),
      tokenVersion: 1,
    },
  ];
  const deletedAddressesFor = [];
  const deactivatedSessionsFor = [];

  const UserAuth = {
    findOne(where) {
      const hit = users.find((u) => u._id === where._id && u.isDeleted === where.isDeleted) || null;
      return {
        select() { return this; },
        session() { return this; },
        async lean() { return hit; },
      };
    },
    find(filter) {
      const matched = users.filter(
        (u) =>
          u.isDeleted === filter.isDeleted &&
          !u.isPiiPurged &&
          u.purgeAfter &&
          u.purgeAfter <= filter.purgeAfter.$lte
      );
      return {
        select() { return this; },
        limit() { return this; },
        async lean() { return matched.map((u) => ({ _id: u._id })); },
      };
    },
    async updateOne(where, update) {
      const target = users.find((u) => u._id === where._id && u.isDeleted === where.isDeleted);
      if (target) {
        Object.assign(target, update.$set);
        if (update.$inc?.tokenVersion) target.tokenVersion += update.$inc.tokenVersion;
      }
    },
  };

  const models = {
    UserAuth,
    Address: {
      async deleteMany(where) {
        deletedAddressesFor.push(where.userId);
      },
    },
    Session: {
      async updateMany(where) {
        deactivatedSessionsFor.push(where.userId);
      },
    },
  };

  const sweep = await purgeExpiredDeletedUsers(models, { now });
  assert.equal(sweep.matchedCount, 1);
  assert.equal(sweep.purgedCount, 1);
  assert.deepEqual(sweep.purgedIds, ['del-expired']);
  assert.equal(users[0].isPiiPurged, true);
  assert.equal(users[0].deletedOriginalEmail, null);
  assert.equal(users[0].firstName, '');
  assert.equal(users[0].phoneNumber, '');
  assert.equal(users[0].tokenVersion, 2);
  assert.equal(users[1].isPiiPurged, false);
  assert.equal(users[1].deletedOriginalEmail, 'fresh@example.com');
  assert.deepEqual(deletedAddressesFor, ['del-expired']);
  assert.deepEqual(deactivatedSessionsFor, ['del-expired']);

  const manual = await purgeDeletedUserPii('del-fresh', models, { now });
  assert.equal(manual.purged, true);
  assert.equal(users[1].isPiiPurged, true);
  assert.equal(users[1].deletedOriginalEmail, null);
});
