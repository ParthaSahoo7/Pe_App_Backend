const GENRE_SYNONYMS = {
  'go-go': ['go-go', 'gogo', 'dmv', 'funk', 'percussion'],
  'hip-hop': ['hip-hop', 'hiphop', 'hip hop', 'rap', 'trap', 'boom bap', 'drill'],
  'r&b': ['r&b', 'rnb', 'r and b', 'soul', 'neo-soul', 'neo soul'],
  pop: ['pop', 'indie', 'dance', 'top 40', 'hits'],
  podcast: ['podcast', 'talk', 'interview', 'spoken'],
  lofi: ['lofi', 'lo-fi', 'chill', 'ambient', 'instrumental', 'beats'],
};

export function sanitizeStreamUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function matchStationTracks(station, catalogMedia = []) {
  const curated = Array.isArray(station?.curatedMediaIds) ? station.curatedMediaIds.filter(Boolean) : [];
  const playlistTracks = Array.isArray(station?.playlistId?.mediaItems)
    ? station.playlistId.mediaItems.filter(Boolean)
    : [];

  if (curated.length > 0) return curated;
  if (playlistTracks.length > 0) return playlistTracks;
  if (!Array.isArray(catalogMedia) || catalogMedia.length === 0) return [];

  const g = String(station?.genre || '').toLowerCase().trim();
  const keywords = GENRE_SYNONYMS[g] || (g ? [g] : []);

  if (g === 'podcast') {
    const pods = catalogMedia.filter((m) => m.type === 'podcast');
    if (pods.length > 0) return pods;
  }

  const audioOnly = catalogMedia.filter((m) => m.type !== 'movie');
  const matches = audioOnly.filter((m) => {
    const haystack = [
      ...(Array.isArray(m.genres) ? m.genres : [m.genres || '']),
      ...(Array.isArray(m.tags) ? m.tags : [m.tags || '']),
      m.title || '',
    ]
      .join(' ')
      .toLowerCase();
    return keywords.some((kw) => haystack.includes(kw));
  });

  if (matches.length > 0) return matches;

  // Rotate fallback catalog cleanly by station order so different stations don't start with identical tracks
  const pool = audioOnly.filter((m) => m.type === 'music');
  const basePool = pool.length > 0 ? pool : audioOnly;
  if (basePool.length <= 1) return basePool;
  const offset = Math.max(0, Number(station?.order || 0) - 1) % basePool.length;
  return [...basePool.slice(offset), ...basePool.slice(0, offset)];
}

/**
 * Computes the current live broadcast position on a station's continuous loop clock
 * so every listener tuning into a station hears the same track at the same second.
 */
export function computeLiveRadioCursor(station, tracks = [], nowMs = Date.now()) {
  const rotation = Array.isArray(tracks) ? tracks.filter(Boolean).slice(0, 25) : [];
  if (rotation.length === 0) {
    return {
      orderedTracks: [],
      startIndex: 0,
      startPosition: 0,
      serverTime: nowMs,
    };
  }

  const durations = rotation.map((t) => {
    const dur = Number(t?.duration);
    return Number.isFinite(dur) && dur >= 10 ? Math.floor(dur) : 180;
  });
  const totalSeconds = durations.reduce((sum, d) => sum + d, 0);

  const parsedAnchor = station?.createdAt ? Date.parse(station.createdAt) : 0;
  const anchorMs = Number.isFinite(parsedAnchor) && parsedAnchor > 0 ? parsedAnchor : 0;
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - anchorMs) / 1000));
  let offset = totalSeconds > 0 ? elapsedSeconds % totalSeconds : 0;

  let startIndex = 0;
  let startPosition = 0;
  for (let i = 0; i < durations.length; i += 1) {
    const dur = durations[i];
    if (offset < dur) {
      startIndex = i;
      startPosition = offset;
      break;
    }
    offset -= dur;
  }

  const orderedTracks = [...rotation.slice(startIndex), ...rotation.slice(0, startIndex)];
  return {
    orderedTracks,
    startIndex,
    startPosition,
    serverTime: nowMs,
  };
}

export function enrichStationPayload(station, catalogMedia = [], nowMs = Date.now()) {
  const cleanStreamUrl = sanitizeStreamUrl(station?.streamUrl || '');
  const tracks = matchStationTracks(station, catalogMedia);
  const modePref = station?.playbackMode || 'auto';
  const resolvedMode =
    modePref === 'stream' && cleanStreamUrl
      ? 'stream'
      : modePref === 'catalog' && tracks.length > 0
      ? 'catalog'
      : cleanStreamUrl
      ? 'stream'
      : 'catalog';

  const cursor =
    resolvedMode === 'catalog'
      ? computeLiveRadioCursor(station, tracks, nowMs)
      : { orderedTracks: tracks, startPosition: 0, serverTime: nowMs };

  return {
    ...station,
    streamUrl: cleanStreamUrl,
    isLiveStream: resolvedMode === 'stream',
    resolvedMode,
    tracks: cursor.orderedTracks,
    trackCount: cursor.orderedTracks.length,
    startPosition: cursor.startPosition,
    serverTime: cursor.serverTime,
  };
}
