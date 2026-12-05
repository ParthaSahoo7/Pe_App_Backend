import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  ALBUM_TYPES,
  normalizeAlbumType,
  formatAlbumTypeLabel,
  summarizeAlbumTracks,
} from '../src/domain/albumCatalog.js';
import { publicAlbum } from '../src/domain/catalog.js';

test('normalizeAlbumType and formatAlbumTypeLabel handle Single, EP, Album, and Compilation', () => {
  assert.deepEqual(ALBUM_TYPES, ['album', 'ep', 'single', 'compilation']);
  assert.equal(normalizeAlbumType('EP'), 'ep');
  assert.equal(normalizeAlbumType('single'), 'single');
  assert.equal(normalizeAlbumType('Compilation'), 'compilation');
  assert.equal(normalizeAlbumType('unknown'), 'album');
  assert.equal(formatAlbumTypeLabel('ep'), 'EP');
  assert.equal(formatAlbumTypeLabel('single'), 'Single');
});

test('summarizeAlbumTracks orders across discs and inherits isPremium and downloadEnabled from tracks', () => {
  const mediaById = new Map([
    ['t1', { _id: 't1', title: 'Track 1', duration: 180, isPremium: false, downloadEnabled: true }],
    ['t2', { _id: 't2', title: 'Track 2', duration: 210, isPremium: true, downloadEnabled: false }],
    ['t3', { _id: 't3', title: 'Track 3', duration: 150, isPremium: true, downloadEnabled: true }],
  ]);

  const mixed = summarizeAlbumTracks(
    [
      { mediaId: 't3', discNumber: 2, trackNumber: 1 },
      { mediaId: 't2', discNumber: 1, trackNumber: 2 },
      { mediaId: 't1', discNumber: 1, trackNumber: 1 },
    ],
    mediaById
  );

  assert.deepEqual(
    mixed.tracks.map((t) => `${t.discNumber}:${t.trackNumber}:${t._id}`),
    ['1:1:t1', '1:2:t2', '2:1:t3']
  );
  assert.equal(mixed.trackCount, 3);
  assert.equal(mixed.totalDuration, 540);
  assert.equal(mixed.isPremium, false);
  assert.equal(mixed.hasPremiumTracks, true);
  assert.equal(mixed.downloadEnabled, true);
  assert.equal(mixed.downloadableTrackCount, 2);

  const allPremium = summarizeAlbumTracks(
    [
      { mediaId: 't2', discNumber: 1, trackNumber: 1 },
      { mediaId: 't3', discNumber: 1, trackNumber: 2 },
    ],
    mediaById
  );
  assert.equal(allPremium.isPremium, true);
  assert.equal(allPremium.downloadEnabled, true);
});

test('summarizeAlbumTracks resolves mediaById even when entry.mediaId is a Mongoose ObjectId', () => {
  const oid1 = new mongoose.Types.ObjectId();
  const oid2 = new mongoose.Types.ObjectId();
  const mediaById = new Map([
    [
      String(oid1),
      {
        _id: oid1,
        title: 'Neon Horizon',
        duration: 215,
        thumbnailUrl: 'https://example.com/track1.jpg',
        artistName: 'Kaito',
        isPremium: true,
        downloadEnabled: true,
      },
    ],
    [
      String(oid2),
      {
        _id: oid2,
        title: 'Midnight Echo',
        duration: 185,
        thumbnailUrl: 'https://example.com/track2.jpg',
        artistName: 'Nova',
        isPremium: false,
        downloadEnabled: true,
      },
    ],
  ]);

  const summary = summarizeAlbumTracks(
    [
      { mediaId: oid1, discNumber: 1, trackNumber: 1 },
      { mediaId: oid2, discNumber: 1, trackNumber: 2 },
    ],
    mediaById
  );

  assert.equal(summary.trackCount, 2);
  assert.equal(summary.totalDuration, 400);
  assert.deepEqual(
    summary.tracks.map((t) => t.title),
    ['Neon Horizon', 'Midnight Echo']
  );
  assert.deepEqual(
    summary.tracks.map((t) => t.thumbnailUrl),
    ['https://example.com/track1.jpg', 'https://example.com/track2.jpg']
  );
  assert.deepEqual(
    summary.tracks.map((t) => t.artistName),
    ['Kaito', 'Nova']
  );
});

test('publicAlbum enforces approved, published, active, non-deleted public filter', () => {
  const filter = publicAlbum();
  assert.equal(filter.reviewStatus, 'approved');
  assert.equal(filter.isPublished, true);
  assert.equal(filter.visibility, 'public');
  assert.deepEqual(filter.isDeleted, { $ne: true });
});
