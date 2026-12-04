import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MEMBERSHIP_PLANS } from '../src/domain/membershipCatalog.js';
import { FREE_CAPABILITIES, entitlementFromSubscriptions, mediaAccess } from '../src/domain/entitlements.js';

test('DEFAULT_MEMBERSHIP_PLANS includes Free, Gold, Platinum, Diamond with exact pricing', () => {
  const byName = Object.fromEntries(DEFAULT_MEMBERSHIP_PLANS.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(byName), ['Free', 'Gold', 'Platinum', 'Diamond']);

  assert.equal(byName.Free.price, 0);
  assert.equal(byName.Free.annualPrice, 0);

  assert.equal(byName.Gold.price, 4.99);
  assert.equal(byName.Gold.annualPrice, 49.99);
  assert.equal(byName.Gold.capabilities.adFree, true);
  assert.equal(byName.Gold.capabilities.audioDownload, false);

  assert.equal(byName.Platinum.price, 9.99);
  assert.equal(byName.Platinum.annualPrice, 99.99);
  assert.equal(byName.Platinum.capabilities.highQualityAudio, true);
  assert.equal(byName.Platinum.capabilities.audioDownload, true);
  assert.equal(byName.Platinum.capabilities.highestQualityAudio, false);

  assert.equal(byName.Diamond.price, 14.99);
  assert.equal(byName.Diamond.annualPrice, 149.99);
  assert.equal(byName.Diamond.capabilities.highestQualityAudio, true);
  assert.equal(byName.Diamond.capabilities.vipOffers, true);
});

test('entitlementFromSubscriptions preserves Free expired guard and resolves highest tier', () => {
  const future = new Date(Date.now() + 86400000);
  const expired = entitlementFromSubscriptions([
    {
      status: 'active',
      paymentStatus: 'completed',
      subscriptionId: DEFAULT_MEMBERSHIP_PLANS[1],
      endDate: new Date(0),
    },
  ]);
  assert.equal(expired.capabilities.musicStream, FREE_CAPABILITIES.musicStream);
  assert.equal(expired.tierName, 'Free');
  assert.equal(expired.tierLevel, 0);

  const diamond = entitlementFromSubscriptions([
    {
      status: 'active',
      paymentStatus: 'completed',
      subscriptionId: DEFAULT_MEMBERSHIP_PLANS[3],
      endDate: future,
    },
  ]);
  assert.equal(diamond.tierName, 'Diamond');
  assert.equal(diamond.tierLevel, 3);
  assert.equal(diamond.capabilities.highestQualityAudio, true);
  assert.equal(diamond.capabilities.vipOffers, true);
  assert.equal(diamond.capabilities.audioDownload, true);
});

test('mediaAccess separates DOWNLOAD_NOT_ALLOWED (plan) from DOWNLOAD_DISABLED (release)', () => {
  const publishedMedia = {
    type: 'music',
    reviewStatus: 'approved',
    isActive: true,
    isPublished: true,
    visibility: 'public',
    transcodingStatus: 'completed',
    isPremium: false,
    downloadEnabled: false,
  };
  const goldEnt = { capabilities: DEFAULT_MEMBERSHIP_PLANS[1].capabilities };
  const platEnt = { capabilities: DEFAULT_MEMBERSHIP_PLANS[2].capabilities };

  assert.equal(mediaAccess({ ...publishedMedia, downloadEnabled: true }, goldEnt, { download: true }), 'DOWNLOAD_NOT_ALLOWED');
  assert.equal(mediaAccess(publishedMedia, platEnt, { download: true }), 'DOWNLOAD_DISABLED');
  assert.equal(mediaAccess({ ...publishedMedia, downloadEnabled: true }, platEnt, { download: true }), null);
});
