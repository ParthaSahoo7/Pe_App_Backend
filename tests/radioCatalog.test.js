import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RADIO_STATIONS,
  sanitizeStreamUrl,
  matchStationTracks,
  enrichStationPayload,
} from '../src/domain/radioCatalog.js';

test('DEFAULT_RADIO_STATIONS includes Collision Go-Go, Hip-Hop, R&B, and Pop', () => {
  const genres = DEFAULT_RADIO_STATIONS.map((s) => s.genre);
  assert.ok(genres.includes('go-go'));
  assert.ok(genres.includes('hip-hop'));
  assert.ok(genres.includes('r&b'));
  assert.ok(genres.includes('pop'));
});

test('sanitizeStreamUrl allows http/https and rejects invalid or dangerous schemes', () => {
  assert.equal(sanitizeStreamUrl('https://stream.example.com:8000/live.mp3'), 'https://stream.example.com:8000/live.mp3');
  assert.equal(sanitizeStreamUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeStreamUrl('not a url'), '');
});

test('matchStationTracks uses curatedMediaIds first and matches genre synonyms cleanly', () => {
  const catalog = [
    { _id: '1', type: 'music', title: 'Go-Go Bounce', genres: ['DMV', 'Go-Go'], tags: [] },
    { _id: '2', type: 'music', title: 'Midnight Love', genres: ['Soul', 'R&B'], tags: [] },
    { _id: '3', type: 'music', title: 'City Cypher', genres: ['Rap'], tags: ['underground'] },
    { _id: '4', type: 'podcast', title: 'Indie Talk', genres: ['Interview'], tags: [] },
  ];

  const rnb = matchStationTracks({ genre: 'r&b', order: 3 }, catalog);
  assert.deepEqual(rnb.map((t) => t._id), ['2']);

  const gogo = matchStationTracks({ genre: 'go-go', order: 1 }, catalog);
  assert.deepEqual(gogo.map((t) => t._id), ['1']);

  const curated = matchStationTracks({ genre: 'pop', curatedMediaIds: [catalog[2]] }, catalog);
  assert.deepEqual(curated.map((t) => t._id), ['3']);
});

test('enrichStationPayload picks stream vs catalog resolvedMode cleanly', () => {
  const streamSt = enrichStationPayload({
    _id: 's1',
    name: 'Live Go-Go',
    streamUrl: 'https://radio.example.com/gogo.mp3',
    playbackMode: 'auto',
  });
  assert.equal(streamSt.isLiveStream, true);
  assert.equal(streamSt.resolvedMode, 'stream');

  const catalogSt = enrichStationPayload(
    { _id: 's2', name: 'R&B Waves', genre: 'r&b', playbackMode: 'catalog', streamUrl: 'https://radio.example.com/x' },
    [{ _id: 'm1', type: 'music', title: 'Velvet Note', genres: ['R&B'], tags: [] }]
  );
  assert.equal(catalogSt.isLiveStream, false);
  assert.equal(catalogSt.resolvedMode, 'catalog');
  assert.equal(catalogSt.trackCount, 1);
});
