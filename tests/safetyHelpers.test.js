import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  buildBlockFilterQuery,
  getBlockedContext,
  buildSupportTicketCode,
} from '../src/modules/safety/safetyHelpers.js';

test('buildBlockFilterQuery omits blocked uploaders and blocked artists', () => {
  const userId = new mongoose.Types.ObjectId();
  const artistId = new mongoose.Types.ObjectId();
  const conds = buildBlockFilterQuery({
    blockedUserIds: [userId],
    blockedArtistIds: [artistId],
  });
  assert.equal(conds.length, 2);
  assert.deepEqual(conds[0], { uploadedBy: { $nin: [userId] } });
  assert.deepEqual(conds[1], { artist: { $nin: [artistId] } });
  assert.deepEqual(buildBlockFilterQuery({}), []);
});

test('getBlockedContext deduplicates blocked user and artist ids', async () => {
  const blockerId = new mongoose.Types.ObjectId();
  const u1 = new mongoose.Types.ObjectId();
  const a1 = new mongoose.Types.ObjectId();

  const fakeModel = {
    find() {
      return {
        select() { return this; },
        async lean() {
          return [
            { blockedUserId: u1, blockedArtistId: a1 },
            { blockedUserId: u1, blockedArtistId: null },
          ];
        },
      };
    },
  };

  const ctx = await getBlockedContext(blockerId, fakeModel);
  assert.equal(ctx.blockedUserIds.length, 1);
  assert.equal(ctx.blockedArtistIds.length, 1);
  assert.deepEqual(await getBlockedContext('not-an-id', fakeModel), {
    blockedUserIds: [],
    blockedArtistIds: [],
  });
});

test('buildSupportTicketCode produces deterministic uppercase ticket references', () => {
  assert.equal(buildSupportTicketCode('507f1f77bcf86cd799439011'), 'MCR-439011');
});
