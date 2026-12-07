import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAlbumTrackRetention,
  buildAlbumsAnalyticsCsv,
  normalizeGenresList,
  normalizeHttpsUrlField,
  normalizeSocialLinks,
  normalizeTourDates,
} from '../src/domain/studioProfile.js';

test('normalizeTourDates validates city, venue, date, ticketUrl, and allowed status', () => {
  const futureIso = '2027-06-15T20:00:00.000Z';
  const result = normalizeTourDates([
    {
      city: ' Chicago, IL ',
      venue: ' Metro ',
      date: futureIso,
      ticketUrl: 'https://tickets.example.com/metro',
      status: 'Selling Fast',
    },
    {
      city: 'Austin, TX',
      venue: 'Moody Amphitheater',
      date: futureIso,
      status: 'InvalidStatus',
    },
  ]);

  assert.equal(result.length, 2);
  assert.equal(result[0].city, 'Chicago, IL');
  assert.equal(result[0].venue, 'Metro');
  assert.equal(result[0].status, 'Selling Fast');
  assert.equal(result[1].status, 'On Sale');

  assert.throws(() => normalizeTourDates([{ city: '', venue: 'Venue', date: futureIso }]), /tour city/i);
  assert.throws(() => normalizeTourDates([{ city: 'NYC', venue: 'MSG', date: 'not-a-date' }]), /valid date/i);
  assert.throws(
    () => normalizeTourDates([{ city: 'NYC', venue: 'MSG', date: futureIso, ticketUrl: 'ftp://bad.test' }]),
    /HTTPS/i
  );
});

test('normalizeGenresList, normalizeSocialLinks, and normalizeHttpsUrlField sanitize creator profile inputs', () => {
  assert.deepEqual(normalizeGenresList([' Pop ', 'Hip-Hop', 'pop', '   ']), ['pop', 'hip-hop']);
  assert.deepEqual(normalizeGenresList('Jazz, Ambient, jazz'), ['jazz', 'ambient']);
  assert.deepEqual(
    normalizeSocialLinks({ spotify: ' https://open.spotify.com/artist/1 ', unknown: 'x', instagram: '' }),
    { spotify: 'https://open.spotify.com/artist/1' }
  );
  assert.equal(normalizeHttpsUrlField(''), '');
  assert.equal(normalizeHttpsUrlField('https://cdn.example.com/a.jpg'), 'https://cdn.example.com/a.jpg');
  assert.throws(() => normalizeHttpsUrlField('javascript:alert(1)'), /HTTPS/i);
});

test('applyAlbumTrackRetention computes per-track retention relative to track 1', () => {
  const tracks = applyAlbumTrackRetention([
    { title: 'Intro', windowStreams: 100, views: 80, likeCount: 18, dislikeCount: 2 },
    { title: 'Chorus', windowStreams: 65, views: 50, likeCount: 10, dislikeCount: 0 },
    { title: 'Outro', windowStreams: 25, views: 20, likeCount: 0, dislikeCount: 0 },
  ]);

  assert.equal(tracks[0].retentionRelativeToFirstPercent, 100);
  assert.equal(tracks[0].likeRatio, 90);
  assert.equal(tracks[1].retentionRelativeToFirstPercent, 65);
  assert.equal(tracks[1].likeRatio, 100);
  assert.equal(tracks[2].retentionRelativeToFirstPercent, 25);
  assert.equal(tracks[2].likeRatio, null);
});

test('buildAlbumsAnalyticsCsv exports sanitized album headers and rows', () => {
  const csv = buildAlbumsAnalyticsCsv([
    {
      _id: 'alb1',
      title: '=Malicious, Album',
      albumType: 'ep',
      artistLabel: 'Nova',
      trackCount: 4,
      savesCount: 12,
      totalViews: 400,
      windowStreams: 520,
      uniqueListeners: 85,
      watchHours: 14.5,
      completionRate: 72,
      likeCount: 45,
      likeRatio: 95.7,
      sharesCount: 9,
      downloadsCount: 18,
      isPublished: true,
      reviewStatus: 'approved',
    },
  ]);

  const lines = csv.split('\n');
  assert.match(lines[0], /^"Album ID","Title","Type"/);
  assert.match(lines[1], /"'=Malicious, Album"/);
  assert.match(lines[1], /"72%"/);
  assert.match(lines[1], /"Live"/);
});
