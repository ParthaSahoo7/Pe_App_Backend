const privateFields = new Set(['s3KeyOriginal', 'downloadS3Key', 'downloadRenditions', 'streamUrl', 'mediaUrl', 'uploadId', 'mediaConvertJobId', 'password', 'tokenVersion']);
export function sanitizeCatalog(value, { allowUploadId = false, allowStreamUrl = false } = {}) {
  if (Array.isArray(value)) return value.map(item => sanitizeCatalog(item, { allowUploadId, allowStreamUrl }));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).filter(([k]) => {
        if (allowStreamUrl && (k === 'streamUrl' || k === 'mediaUrl' || k === 'playbackUrl')) return true;
        if (allowUploadId && k === 'uploadId') return true;
        return !privateFields.has(k);
      }).map(([k, v]) => [k, sanitizeCatalog(v, { allowUploadId, allowStreamUrl })])
    );
  }
  return value;
}
export default function catalogProjection(req, res, next) {
  const json = res.json.bind(res);
  const isInitiateUpload = ['admin','artist'].includes(req.user?.role) && req.originalUrl.split('?')[0] === '/api/v1/media/initiate-upload';
  const isStreamAllowed = req.originalUrl.includes('/preview') || (req.user?.role === 'admin' && req.originalUrl.includes('/media/'));
  res.json = value => json(sanitizeCatalog(JSON.parse(JSON.stringify(value)), { allowUploadId: isInitiateUpload, allowStreamUrl: isStreamAllowed }));
  next();
}
