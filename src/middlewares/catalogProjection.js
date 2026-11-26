const privateFields = new Set(['s3KeyOriginal', 'downloadS3Key', 'downloadRenditions', 'streamUrl', 'mediaUrl', 'uploadId', 'mediaConvertJobId', 'password', 'tokenVersion']);

export function sanitizeCatalog(value, options = {}) {
  const allowUploadId = typeof options === 'boolean' ? options : Boolean(options?.allowUploadId);
  const allowStreamUrl = typeof options === 'object' && options !== null ? Boolean(options.allowStreamUrl) : false;

  if (Array.isArray(value)) return value.map(item => sanitizeCatalog(item, options));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).filter(([k]) => {
        if (allowStreamUrl && (k === 'streamUrl' || k === 'mediaUrl' || k === 'playbackUrl')) return true;
        if (allowUploadId && k === 'uploadId') return true;
        return !privateFields.has(k);
      }).map(([k, v]) => [k, sanitizeCatalog(v, options)])
    );
  }
  return value;
}

export default function catalogProjection(req, res, next) {
  const json = res.json.bind(res);
  res.json = value => {
    const rawPath = (req.originalUrl || req.url || '').split('?')[0];
    const isInitiateUpload =
      rawPath.includes('/media/initiate-upload') ||
      (['admin', 'artist'].includes(req.user?.role) && rawPath.endsWith('/initiate-upload'));
    const isStreamAllowed =
      rawPath.includes('/preview') ||
      (req.user?.role === 'admin' && rawPath.includes('/media/'));

    return json(
      sanitizeCatalog(JSON.parse(JSON.stringify(value)), {
        allowUploadId: Boolean(isInitiateUpload),
        allowStreamUrl: Boolean(isStreamAllowed),
      })
    );
  };
  next();
}

