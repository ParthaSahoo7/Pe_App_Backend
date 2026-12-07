/**
 * Resolve Spotify-style playlist cover metadata without mutating custom covers:
 * - If `thumbnailUrl` is explicitly set, returns `[explicitCover]` in `coverImages`.
 * - Otherwise, extracts up to 4 unique, ordered track artwork URLs from `mediaItems`.
 */
export function resolvePlaylistCoverData(playlistDoc) {
  if (!playlistDoc || typeof playlistDoc !== 'object') return playlistDoc;
  const raw = typeof playlistDoc.toObject === 'function' ? playlistDoc.toObject() : { ...playlistDoc };
  const explicitCover = typeof raw.thumbnailUrl === 'string' ? raw.thumbnailUrl.trim() : '';

  const items = Array.isArray(raw.mediaItems) ? raw.mediaItems : [];
  const seen = new Set();
  const collageUrls = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rawThumb =
      typeof item.thumbnailUrl === 'string'
        ? item.thumbnailUrl.trim()
        : typeof item.artwork === 'string'
        ? item.artwork.trim()
        : '';
    if (!rawThumb || seen.has(rawThumb)) continue;
    seen.add(rawThumb);
    collageUrls.push(rawThumb);
    if (collageUrls.length >= 4) break;
  }

  const coverImages = explicitCover ? [explicitCover] : collageUrls;

  return {
    ...raw,
    thumbnailUrl: explicitCover,
    coverUrl: explicitCover || collageUrls[0] || '',
    coverImages,
  };
}
