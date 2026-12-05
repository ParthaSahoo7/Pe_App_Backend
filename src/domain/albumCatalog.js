export const ALBUM_TYPES = ['album', 'ep', 'single', 'compilation'];

export const ALBUM_TYPE_LABELS = {
  album: 'Album',
  ep: 'EP',
  single: 'Single',
  compilation: 'Compilation',
};

export function normalizeAlbumType(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  return ALBUM_TYPES.includes(clean) ? clean : 'album';
}

export function formatAlbumTypeLabel(raw) {
  return ALBUM_TYPE_LABELS[normalizeAlbumType(raw)] || 'Album';
}

/**
 * Derive album-level subscription/download flags & totals from its ordered track docs.
 * An album is marked subscriber-only (`isPremium`) if all tracks are premium or any track requires a subscription,
 * and `allPremium` tells the UI whether every track or only select tracks require a plan.
 */
export function summarizeAlbumTracks(trackEntries = [], mediaById = new Map()) {
  const ordered = [];
  let totalDuration = 0;
  let premiumCount = 0;
  let downloadableCount = 0;

  const sortedEntries = [...(Array.isArray(trackEntries) ? trackEntries : [])].sort((a, b) => {
    const discDiff = (Number(a?.discNumber) || 1) - (Number(b?.discNumber) || 1);
    if (discDiff !== 0) return discDiff;
    return (Number(a?.trackNumber) || 0) - (Number(b?.trackNumber) || 0);
  });

  for (let i = 0; i < sortedEntries.length; i += 1) {
    const entry = sortedEntries[i];
    const rawRef = entry?.mediaId;
    const isBsonObjectId =
      rawRef &&
      typeof rawRef === 'object' &&
      (rawRef._bsontype === 'ObjectId' || rawRef._bsontype === 'ObjectID' || rawRef._id === rawRef);
    const isPopulatedDoc =
      Boolean(rawRef) &&
      typeof rawRef === 'object' &&
      !isBsonObjectId &&
      Boolean(rawRef._id) &&
      typeof rawRef.title === 'string';
    const id = String(isPopulatedDoc ? rawRef._id : rawRef || '');
    if (!id) continue;
    const media = mediaById.get(id) || (isPopulatedDoc ? rawRef : null);
    if (!media) continue;

    const discNumber = Math.max(1, Number(entry?.discNumber) || Number(media.discNumber) || 1);
    const trackNumber = Math.max(1, Number(entry?.trackNumber) || i + 1);
    const dur = Math.max(0, Number(media.duration) || 0);
    totalDuration += dur;
    if (media.isPremium) premiumCount += 1;
    if (media.downloadEnabled) downloadableCount += 1;

    ordered.push({
      ...media,
      _id: String(media._id),
      discNumber,
      trackNumber,
    });
  }

  return {
    tracks: ordered,
    trackCount: ordered.length,
    totalDuration,
    isPremium: ordered.length > 0 && premiumCount === ordered.length,
    hasPremiumTracks: premiumCount > 0,
    downloadEnabled: downloadableCount > 0,
    downloadableTrackCount: downloadableCount,
  };
}
