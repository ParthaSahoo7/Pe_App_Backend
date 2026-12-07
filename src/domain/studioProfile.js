import { httpError } from '../utils/security.js';
import { calcLikeRatio, sanitizeCsvCell } from '../modules/admin/analyticsHelpers.js';

export const TOUR_STATUSES = ['On Sale', 'Selling Fast', 'Sold Out'];
export const SOCIAL_LINK_KEYS = ['spotify', 'instagram', 'twitter', 'youtube', 'website'];

export function cleanTextField(value, name, max, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw httpError(400, `Enter a valid ${name}.`);
  }
  return value.trim();
}

export function normalizeHttpsUrlField(raw, fieldName = 'image URL') {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val) return '';
  if (val.length > 2000) throw httpError(400, `${fieldName} is too long.`);
  try {
    const parsed = new URL(val);
    if (!['https:', 'http:'].includes(parsed.protocol)) throw Error();
  } catch {
    throw httpError(400, `Enter a valid HTTPS ${fieldName}.`);
  }
  return val;
}

export function normalizeGenresList(raw) {
  if (Array.isArray(raw)) {
    return [
      ...new Set(
        raw
          .filter((g) => typeof g === 'string' && g.trim())
          .map((g) => g.trim().toLowerCase().slice(0, 50))
      ),
    ].slice(0, 20);
  }
  if (typeof raw === 'string') {
    return [
      ...new Set(
        raw
          .split(',')
          .map((g) => g.trim().toLowerCase().slice(0, 50))
          .filter(Boolean)
      ),
    ].slice(0, 20);
  }
  return [];
}

export function normalizeSocialLinks(raw) {
  const links = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return links;
  for (const k of SOCIAL_LINK_KEYS) {
    if (typeof raw[k] === 'string' && raw[k].trim()) {
      links[k] = raw[k].trim().slice(0, 500);
    }
  }
  return links;
}

export function normalizeTourDates(raw) {
  if (!Array.isArray(raw)) throw httpError(400, 'Tour dates must be an array.');
  if (raw.length > 30) throw httpError(400, 'You can list up to 30 tour dates.');

  const allowedStatuses = new Set(TOUR_STATUSES);
  return raw.map((entry) => {
    if (!entry || typeof entry !== 'object') {
      throw httpError(400, 'Invalid tour date entry.');
    }
    const city = cleanTextField(entry.city || '', 'tour city', 120, true);
    const venue = cleanTextField(entry.venue || '', 'tour venue', 150, true);
    const dt = new Date(entry.date);
    if (Number.isNaN(dt.getTime())) {
      throw httpError(400, 'Enter a valid date for each tour show.');
    }
    const ticketUrl = normalizeHttpsUrlField(entry.ticketUrl || '', 'ticket URL');
    const status = allowedStatuses.has(entry.status) ? entry.status : 'On Sale';
    return { city, venue, date: dt, ticketUrl, status };
  });
}

export function applyAlbumTrackRetention(trackRows = []) {
  if (!Array.isArray(trackRows) || trackRows.length === 0) return [];
  const firstMetric = trackRows[0]?.windowStreams || trackRows[0]?.views || 0;
  const baseline = Math.max(firstMetric, 1);

  return trackRows.map((row, idx) => {
    const metric = row.windowStreams || row.views || 0;
    const retentionRelativeToFirstPercent =
      idx === 0
        ? firstMetric > 0
          ? 100
          : 0
        : Math.min(100, Math.round((metric / baseline) * 100));
    return {
      ...row,
      likeRatio:
        row.likeRatio !== undefined
          ? row.likeRatio
          : calcLikeRatio(row.likeCount || 0, row.dislikeCount || 0),
      retentionRelativeToFirstPercent,
    };
  });
}

export function buildAlbumsAnalyticsCsv(albums = []) {
  const headers = [
    'Album ID',
    'Title',
    'Type',
    'Artist',
    'Tracks',
    'Saves',
    'Total Views',
    'Window Streams',
    'Unique Listeners',
    'Watch Hours',
    'Completion %',
    'Likes',
    'Like Ratio %',
    'Shares',
    'Downloads',
    'Status',
  ];

  const rows = albums.map((alb) => [
    alb._id,
    alb.title,
    alb.albumType,
    alb.artistLabel,
    alb.trackCount,
    alb.savesCount,
    alb.totalViews,
    alb.windowStreams,
    alb.uniqueListeners,
    alb.watchHours,
    alb.completionRate === null ? 'N/A' : `${alb.completionRate}%`,
    alb.likeCount,
    alb.likeRatio === null ? 'N/A' : `${alb.likeRatio}%`,
    alb.sharesCount,
    alb.downloadsCount,
    alb.isPublished ? 'Live' : alb.reviewStatus,
  ]);

  return [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((r) => r.map(sanitizeCsvCell).join(',')),
  ].join('\n');
}
