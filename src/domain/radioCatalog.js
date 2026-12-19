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

/**
 * Resolves the active dayparting show schedule for a radio station at a given UTC timestamp.
 */
export function resolveActiveRadioSchedule(station, nowMs = Date.now()) {
  const blocks = Array.isArray(station?.schedules) ? station.schedules : [];
  if (!blocks.length) return null;
  const hourUtc = new Date(nowMs).getUTCHours();

  return (
    blocks.find((block) => {
      if (!block) return false;
      const start = Number(block.startHourUtc);
      const end = Number(block.endHourUtc);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
      if (start === end) return true;
      if (start < end) return hourUtc >= start && hourUtc < end;
      return hourUtc >= start || hourUtc < end;
    }) || null
  );
}

/**
 * Deterministic hourly track rotation so every listener gets the same track order in a given hour
 * while preventing repeat opening songs across days.
 */
export function rotateTracksByHour(tracks = [], nowMs = Date.now()) {
  const list = Array.isArray(tracks) ? tracks.filter(Boolean) : [];
  if (list.length <= 1) return list;
  const hourSeed = Math.floor(nowMs / 3_600_000);
  const shift = hourSeed % list.length;
  return [...list.slice(shift), ...list.slice(0, shift)];
}

export function matchStationTracks(station, catalogMedia = [], nowMs = Date.now()) {
  const activeSchedule = resolveActiveRadioSchedule(station, nowMs);
  const schedCurated = Array.isArray(activeSchedule?.curatedMediaIds)
    ? activeSchedule.curatedMediaIds.filter(Boolean)
    : [];
  const schedPlaylist = Array.isArray(activeSchedule?.playlistId?.mediaItems)
    ? activeSchedule.playlistId.mediaItems.filter(Boolean)
    : [];

  const curated =
    schedCurated.length > 0
      ? schedCurated
      : Array.isArray(station?.curatedMediaIds)
      ? station.curatedMediaIds.filter(Boolean)
      : [];
  const playlistTracks =
    schedPlaylist.length > 0
      ? schedPlaylist
      : Array.isArray(station?.playlistId?.mediaItems)
      ? station.playlistId.mediaItems.filter(Boolean)
      : [];

  let baseTracks = null;
  if (curated.length > 0) baseTracks = curated;
  else if (playlistTracks.length > 0) baseTracks = playlistTracks;

  if (baseTracks) {
    return station?.autoRotateTracks ? rotateTracksByHour(baseTracks, nowMs) : baseTracks;
  }
  if (!Array.isArray(catalogMedia) || catalogMedia.length === 0) return [];

  const g = String(activeSchedule?.genre || station?.genre || '').toLowerCase().trim();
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
  const activeSchedule = resolveActiveRadioSchedule(station, nowMs);
  const tracks = matchStationTracks(station, catalogMedia, nowMs);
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
    ...(activeSchedule
      ? {
          activeShowName: activeSchedule.name || '',
          badge: activeSchedule.badge || station.badge,
          genre: activeSchedule.genre || station.genre,
        }
      : { activeShowName: '' }),
    streamUrl: cleanStreamUrl,
    isLiveStream: resolvedMode === 'stream',
    resolvedMode,
    tracks: cursor.orderedTracks,
    trackCount: cursor.orderedTracks.length,
    startPosition: cursor.startPosition,
    serverTime: cursor.serverTime,
  };
}
