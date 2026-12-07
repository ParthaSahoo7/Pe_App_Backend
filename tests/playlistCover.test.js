import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePlaylistCoverData } from '../src/domain/playlistCover.js';

test('resolvePlaylistCoverData prioritizes explicit thumbnailUrl over track covers', () => {
  const result = resolvePlaylistCoverData({
    _id: 'p1',
    name: 'Curated Mix',
    thumbnailUrl: 'https://cdn.example.com/custom.jpg',
    mediaItems: [
      { _id: 'm1', thumbnailUrl: 'https://cdn.example.com/t1.jpg' },
      { _id: 'm2', thumbnailUrl: 'https://cdn.example.com/t2.jpg' },
    ],
  });

  assert.equal(result.thumbnailUrl, 'https://cdn.example.com/custom.jpg');
  assert.equal(result.coverUrl, 'https://cdn.example.com/custom.jpg');
  assert.deepEqual(result.coverImages, ['https://cdn.example.com/custom.jpg']);
});

test('resolvePlaylistCoverData deduplicates repeated track artwork and caps collage at 4', () => {
  const result = resolvePlaylistCoverData({
    _id: 'p2',
    name: 'Auto Mosaic',
    thumbnailUrl: '',
    mediaItems: [
      { _id: 'm1', thumbnailUrl: 'https://cdn.example.com/a.jpg' },
      { _id: 'm2', thumbnailUrl: 'https://cdn.example.com/a.jpg' },
      { _id: 'm3', thumbnailUrl: '' },
      { _id: 'm4', thumbnailUrl: 'https://cdn.example.com/b.jpg' },
      { _id: 'm5', thumbnailUrl: 'https://cdn.example.com/c.jpg' },
      { _id: 'm6', thumbnailUrl: 'https://cdn.example.com/d.jpg' },
      { _id: 'm7', thumbnailUrl: 'https://cdn.example.com/e.jpg' },
    ],
  });

  assert.equal(result.thumbnailUrl, '');
  assert.equal(result.coverUrl, 'https://cdn.example.com/a.jpg');
  assert.deepEqual(result.coverImages, [
    'https://cdn.example.com/a.jpg',
    'https://cdn.example.com/b.jpg',
    'https://cdn.example.com/c.jpg',
    'https://cdn.example.com/d.jpg',
  ]);
});

test('resolvePlaylistCoverData returns empty coverImages when no tracks have thumbnails', () => {
  const result = resolvePlaylistCoverData({
    _id: 'p3',
    name: 'Empty Playlist',
    mediaItems: [],
  });

  assert.equal(result.coverUrl, '');
  assert.deepEqual(result.coverImages, []);
});
