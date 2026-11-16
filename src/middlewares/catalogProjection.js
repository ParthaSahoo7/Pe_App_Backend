const privateFields = new Set(['s3KeyOriginal', 'downloadS3Key', 'downloadRenditions', 'streamUrl', 'mediaUrl', 'uploadId', 'mediaConvertJobId', 'password', 'tokenVersion']);
export function sanitizeCatalog(value, allowUploadId = false) {
  if (Array.isArray(value)) return value.map(item => sanitizeCatalog(item, allowUploadId));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => !privateFields.has(k) || (allowUploadId && k === 'uploadId')).map(([k, v]) => [k, sanitizeCatalog(v, allowUploadId)]));
  return value;
}
export default function catalogProjection(req, res, next) {
  const json = res.json.bind(res);
  res.json = value => json(sanitizeCatalog(JSON.parse(JSON.stringify(value)), ['admin','artist'].includes(req.user?.role) && req.originalUrl.split('?')[0] === '/api/v1/media/initiate-upload'));
  next();
}
