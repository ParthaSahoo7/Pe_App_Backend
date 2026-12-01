import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContinuousDates,
  calcLikeRatio,
  calcPercentDelta,
  escapeRegex,
  parseAnalyticsWindow,
  sanitizeCsvCell,
} from '../src/modules/admin/analyticsHelpers.js';
import {
  computeWatchDelta,
  filterContinueWatchingRows,
  hasQualifiedView,
  isCompletedPosition,
} from '../src/modules/analytics/eventTracker.js';

test('parseAnalyticsWindow supports 7d, 28d, 90d, and all', () => {
  const w7 = parseAnalyticsWindow('7d');
  assert.equal(w7.windowKey, '7d');
  assert.equal(w7.days, 7);
  assert.ok(w7.currentStart instanceof Date);
  assert.ok(w7.previousStart instanceof Date);

  const wAll = parseAnalyticsWindow('all');
  assert.equal(wAll.windowKey, 'all');
  assert.equal(wAll.currentStart, null);
  assert.equal(wAll.previousStart, null);
});

test('calcPercentDelta and calcLikeRatio return null honestly when no baseline exists', () => {
  assert.equal(calcPercentDelta(0, 0), null);
  assert.equal(calcPercentDelta(15, 0), 100);
  assert.equal(calcPercentDelta(150, 100), 50);
  assert.equal(calcPercentDelta(80, 100), -20);

  assert.equal(calcLikeRatio(0, 0), null);
  assert.equal(calcLikeRatio(3, 1), 75);
});

test('computeWatchDelta caps seek jumps while crediting continuous listening', () => {
  assert.equal(computeWatchDelta(10, 25, 200, 16), 15);
  // Large scrub forward (10 -> 180 in 15s elapsed) is capped near elapsed window
  assert.equal(computeWatchDelta(10, 180, 200, 15), 20);
  // Track restart
  assert.equal(computeWatchDelta(190, 14, 200, 15), 14);
  // Zero / backward mid-track seek
  assert.equal(computeWatchDelta(120, 80, 200, 15), 0);
});

test('hasQualifiedView and isCompletedPosition enforce genuine thresholds', () => {
  assert.equal(hasQualifiedView(4, 200), false);
  assert.equal(hasQualifiedView(20, 200), true);
  assert.equal(hasQualifiedView(5, 20), true);

  assert.equal(isCompletedPosition(150, 200), false);
  assert.equal(isCompletedPosition(180, 200), true);
  assert.equal(isCompletedPosition(10, 0), false);
});

test('filterContinueWatchingRows hides completed, near-end, and unpopulated rows by default', () => {
  const rows = [
    { mediaId: { _id: '1', duration: 200 }, position: 90, duration: 200 },
    { mediaId: { _id: '2', duration: 200 }, position: 195, duration: 200 },
    { mediaId: { _id: '3', duration: 200 }, position: 180, duration: 200 },
    { mediaId: { _id: '4', duration: 200 }, position: 2, duration: 200 },
    { mediaId: null, position: 50, duration: 200 },
  ];

  const filtered = filterContinueWatchingRows(rows);
  assert.deepEqual(filtered.map((r) => r.mediaId._id), ['1']);

  const allHistory = filterContinueWatchingRows(rows, { includeCompleted: true });
  assert.deepEqual(allHistory.map((r) => r.mediaId._id), ['1', '2', '3', '4']);
});

test('buildContinuousDates, escapeRegex, and sanitizeCsvCell protect outputs', () => {
  assert.equal(buildContinuousDates(7).length, 7);
  assert.equal(escapeRegex('a+b?(c)'), 'a\\+b\\?\\(c\\)');
  assert.equal(sanitizeCsvCell('=CMD()'), `"'=CMD()"`);
  assert.equal(sanitizeCsvCell('Hello "World"'), `"Hello ""World"""`);
});
