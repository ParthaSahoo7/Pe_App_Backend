// Metadata is written only after ingest verifies each output exists in object storage,
// with safe original-asset fallbacks when transcoded offline renditions are not present yet.
export function downloadRenditions(media, capabilities = {}) {
  const renditions = (media.downloadRenditions || []).filter(
    (r) => r.key && r.bytes > 0 && ['audio/mp4', 'audio/mpeg', 'video/mp4'].includes(r.mimeType)
  );
  if (renditions.length > 0) {
    return renditions.filter((r) => media.type !== 'movie' || r.height <= Number(capabilities.maxVideoHeight || 480));
  }
  const fallbackKey = media.downloadS3Key || media.s3KeyOriginal || '';
  const fallbackMime = media.downloadMimeType || (media.type === 'movie' ? 'video/mp4' : 'audio/mpeg');
  if (fallbackKey) {
    return [
      {
        quality: 'standard',
        label: media.type === 'movie' ? 'Standard MP4' : 'Standard Audio',
        key: fallbackKey,
        mimeType: fallbackMime,
        bytes: Number(media.downloadBytes || 0),
        height: 480,
      },
    ];
  }
  const externalUrl = media.streamUrl || media.mediaUrl || '';
  if (externalUrl) {
    return [
      {
        quality: 'standard',
        label: 'Standard',
        key: '',
        externalUrl,
        mimeType: fallbackMime,
        bytes: Number(media.downloadBytes || 0),
        height: 480,
      },
    ];
  }
  return [];
}

export function chooseDownloadRendition(options, quality = 'auto') {
  if (!options.length) return null;
  if (quality === 'auto') return options.find((r) => r.quality === 'standard') || options[0];
  return options.find((r) => r.quality === quality) || null;
}
