export function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolvePublicOrigin(req) {
  const configured =
    process.env.PUBLIC_SHARE_BASE_URL ||
    process.env.PUBLIC_BASE_URL ||
    process.env.API_PUBLIC_URL ||
    '';
  if (configured.trim()) {
    return configured.trim().replace(/\/$/, '');
  }
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim();
  const proto = forwardedProto || req?.protocol || 'https';
  const forwardedHost = String(req?.headers?.['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || (typeof req?.get === 'function' ? req.get('host') : '');
  if (!host) return 'https://api.musiccollisionradio.com';
  return `${proto}://${host}`;
}

export function normalizeShareImageUrl(rawUrl, publicOrigin) {
  const fallback = `${publicOrigin}/share/default-cover.png`;
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return fallback;
  if (trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('http://')) {
    return trimmed.startsWith('http://localhost') || trimmed.startsWith('http://127.')
      ? trimmed
      : trimmed.replace(/^http:\/\//i, 'https://');
  }
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `${publicOrigin}${trimmed}`;
  return fallback;
}

export function extractS3Location(rawUrl, defaultBucket = process.env.AWS_S3_BUCKET || '') {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    // Virtual-hosted style: <bucket>.s3.<region>.amazonaws.com/<key> or <bucket>.s3.amazonaws.com/<key>
    const vhMatch = host.match(/^([^.]+)\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/);
    if (vhMatch) {
      const bucket = vhMatch[1];
      if (!defaultBucket || bucket === defaultBucket) {
        const key = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
        return key ? { bucket, key } : null;
      }
    }
    // Path style: s3.<region>.amazonaws.com/<bucket>/<key>
    if (/^s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(host)) {
      const segments = parsed.pathname.replace(/^\/+/, '').split('/');
      const bucket = segments.shift();
      const key = decodeURIComponent(segments.join('/'));
      if (bucket && key && (!defaultBucket || bucket === defaultBucket)) {
        return { bucket, key };
      }
    }
    // Configured AWS_S3_BUCKET_URL prefix
    const bucketBase = process.env.AWS_S3_BUCKET_URL?.trim().replace(/\/+$/, '');
    if (bucketBase && trimmed.startsWith(`${bucketBase}/`) && defaultBucket) {
      const key = decodeURIComponent(trimmed.slice(bucketBase.length + 1).split('?')[0]);
      return key ? { bucket: defaultBucket, key } : null;
    }
  } catch {
    return null;
  }
  return null;
}

export function detectImageMimeType(rawUrl = '') {
  const clean = String(rawUrl).split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.gif')) return 'image/gif';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  return '';
}

export function resolveOgImageDimensions(mediaType = 'music') {
  if (mediaType === 'movie' || mediaType === 'video') {
    return { width: 1200, height: 630 };
  }
  return { width: 1200, height: 1200 };
}

export function buildVersionToken(doc) {
  const raw = doc?.updatedAt || doc?.createdAt;
  const ms = raw ? new Date(raw).getTime() : 0;
  return Number.isFinite(ms) && ms > 0 ? String(ms) : '1';
}

export function resolveMediaArtistName(media) {
  if (!media) return 'Music Collision Radio';
  const rawArtist =
    media.artist?.stageName ||
    media.artist?.name ||
    media.artistName ||
    media.uploadedBy?.username ||
    '';
  const candidate = String(rawArtist).trim();
  if (!candidate || /^[a-f0-9]{24}$/i.test(candidate)) {
    return 'Music Collision Radio';
  }
  return candidate;
}

export function truncatePreviewText(value = '', maxLength = 180) {
  const normalized = String(value).replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function normalizeSha256Fingerprint(raw = '') {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^SHA256:\s*/i, '')
    .toUpperCase();
  if (/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(cleaned)) return cleaned;
  const compact = cleaned.replace(/[^0-9A-F]/g, '');
  if (compact.length === 64) {
    return compact.match(/.{2}/g).join(':');
  }
  return '';
}

export function buildAssetLinksPayload({
  packageName = process.env.ANDROID_APP_PACKAGE || 'com.peententainment.musicapp',
  defaultFingerprint = 'FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C',
  extraFingerprints =
    process.env.ANDROID_APP_LINK_SHA256_FINGERPRINTS ||
    process.env.ANDROID_SHA256_FINGERPRINTS ||
    process.env.ANDROID_APP_LINK_FINGERPRINTS ||
    '',
} = {}) {
  const extras = String(extraFingerprints)
    .split(',')
    .map(normalizeSha256Fingerprint)
    .filter(Boolean);
  const fingerprints = Array.from(
    new Set([normalizeSha256Fingerprint(defaultFingerprint), ...extras].filter(Boolean))
  );

  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: packageName,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}

export function buildAppleAppSiteAssociationPayload({
  bundleId = process.env.IOS_BUNDLE_IDENTIFIER ||
    process.env.APPLE_BUNDLE_ID ||
    'com.peentertainment.musicapp',
  teamId = process.env.APPLE_TEAM_ID || 'KMV8B97PK6',
} = {}) {
  const appId = teamId ? `${teamId}.${bundleId}` : bundleId;
  return {
    applinks: {
      apps: [],
      details: [
        {
          appID: appId,
          appIDs: [appId],
          paths: ['/share/*', '/share/media/*', '/share/radio/*', '/share/artist/*', '/share/album/*'],
          components: [
            { '/': '/share/*' },
            { '/': '/share/media/*' },
            { '/': '/share/radio/*' },
            { '/': '/share/artist/*' },
            { '/': '/share/album/*' },
          ],
        },
      ],
    },
  };
}

export function renderShareHtml({
  siteName = 'Music Collision Radio',
  title,
  description,
  canonicalUrl,
  imageUrl,
  imageType = '',
  imageWidth = 1200,
  imageHeight = 1200,
  ogType = 'website',
  badgeLabel = 'MUSIC COLLISION RADIO',
  subtitle = '',
  deepLinkUrl = '',
}) {
  const safeSiteName = escapeHtml(siteName);
  const safeTitle = escapeHtml(title || siteName);
  const safeDescription = escapeHtml(
    truncatePreviewText(
      description || 'Stream independent music, live radio, podcasts, and cinema on Music Collision Radio.',
      200
    )
  );
  const safeCanonicalUrl = escapeHtml(canonicalUrl);
  const safeImageUrl = escapeHtml(imageUrl);
  const safeImageType = escapeHtml(imageType);
  const safeImageWidth = escapeHtml(String(imageWidth || 1200));
  const safeImageHeight = escapeHtml(String(imageHeight || 1200));
  const safeOgType = escapeHtml(ogType);
  const safeBadge = escapeHtml(badgeLabel);
  const safeSubtitle = escapeHtml(subtitle);
  const safeDeepLink = escapeHtml(deepLinkUrl);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} | ${safeSiteName}</title>
  <meta name="description" content="${safeDescription}" />
  <link rel="canonical" href="${safeCanonicalUrl}" />

  <!-- Open Graph (WhatsApp, Instagram, Facebook, iMessage) -->
  <meta property="og:site_name" content="${safeSiteName}" />
  <meta property="og:type" content="${safeOgType}" />
  <meta property="og:title" content="${safeTitle}" />
  <meta property="og:description" content="${safeDescription}" />
  <meta property="og:url" content="${safeCanonicalUrl}" />
  <meta property="og:image" content="${safeImageUrl}" />
  <meta property="og:image:secure_url" content="${safeImageUrl}" />
  ${safeImageType ? `<meta property="og:image:type" content="${safeImageType}" />` : ''}
  <meta property="og:image:width" content="${safeImageWidth}" />
  <meta property="og:image:height" content="${safeImageHeight}" />
  <meta property="og:image:alt" content="${safeTitle}" />

  <!-- Twitter / X / Discord Cards -->
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${safeTitle}" />
  <meta name="twitter:description" content="${safeDescription}" />
  <meta name="twitter:image" content="${safeImageUrl}" />
  <meta name="twitter:image:alt" content="${safeTitle}" />
  <meta name="theme-color" content="#0B1018" />

  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      background: radial-gradient(circle at top, #2B1310 0%, #0B1018 58%, #06080E 100%);
      color: #F8FAFC;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: rgba(20, 26, 38, 0.94);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 24px;
      overflow: hidden;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
    }
    .artwork-wrap {
      width: 100%;
      aspect-ratio: 1 / 1;
      background: #141A26;
      overflow: hidden;
    }
    .artwork {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .content {
      padding: 22px;
    }
    .badge {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.9px;
      color: #FF725E;
      background: rgba(255, 114, 94, 0.14);
      padding: 4px 10px;
      border-radius: 999px;
      margin-bottom: 12px;
    }
    h1 {
      font-size: 22px;
      line-height: 1.25;
      font-weight: 800;
      color: #FFFFFF;
      margin-bottom: 6px;
    }
    .subtitle {
      font-size: 14px;
      font-weight: 600;
      color: #CBD5E1;
      margin-bottom: 10px;
    }
    .desc {
      font-size: 13px;
      line-height: 1.5;
      color: #94A3B8;
      margin-bottom: 20px;
    }
    .cta {
      display: block;
      width: 100%;
      text-align: center;
      background: #FF725E;
      color: #0B1018;
      font-weight: 800;
      font-size: 15px;
      text-decoration: none;
      padding: 14px 18px;
      border-radius: 14px;
    }
    .brand {
      margin-top: 14px;
      text-align: center;
      font-size: 12px;
      color: #64748B;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="artwork-wrap">
      <img class="artwork" src="${safeImageUrl}" alt="${safeTitle}" />
    </div>
    <div class="content">
      <span class="badge">${safeBadge}</span>
      <h1>${safeTitle}</h1>
      ${safeSubtitle ? `<p class="subtitle">${safeSubtitle}</p>` : ''}
      <p class="desc">${safeDescription}</p>
      ${safeDeepLink ? `<a class="cta" href="${safeDeepLink}">Open in Music Collision Radio</a>` : ''}
      <p class="brand">${safeSiteName}</p>
    </div>
  </main>
</body>
</html>`;
}
