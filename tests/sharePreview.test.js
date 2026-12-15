import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAppleAppSiteAssociationPayload,
  buildAssetLinksPayload,
  detectImageMimeType,
  escapeHtml,
  extractS3Location,
  normalizeShareImageUrl,
  renderShareHtml,
  resolveMediaArtistName,
  resolveOgImageDimensions,
  resolvePublicOrigin,
} from '../src/domain/sharePreview.js';

test('escapeHtml neutralizes HTML special characters in Open Graph tags', () => {
  assert.equal(escapeHtml('A & "B" <C>'), 'A &amp; &quot;B&quot; &lt;C&gt;');
});

test('normalizeShareImageUrl upgrades http S3 URLs and falls back to default-cover.png', () => {
  const origin = 'https://pe-app-backend.onrender.com';
  assert.equal(
    normalizeShareImageUrl('http://cdn.example.com/cover.jpg', origin),
    'https://cdn.example.com/cover.jpg'
  );
  assert.equal(
    normalizeShareImageUrl('', origin),
    'https://pe-app-backend.onrender.com/share/default-cover.png'
  );
});

test('extractS3Location parses virtual-hosted and path-style S3 cover URLs', () => {
  assert.deepEqual(
    extractS3Location('https://music-app-media-output.s3.us-east-2.amazonaws.com/covers/song%20art.jpg', 'music-app-media-output'),
    { bucket: 'music-app-media-output', key: 'covers/song art.jpg' }
  );
  assert.deepEqual(
    extractS3Location('https://s3.us-east-2.amazonaws.com/music-app-media-output/covers/movie.png', 'music-app-media-output'),
    { bucket: 'music-app-media-output', key: 'covers/movie.png' }
  );
  assert.equal(extractS3Location('https://images.example.com/art.jpg', 'music-app-media-output'), null);
});

test('detectImageMimeType and resolveOgImageDimensions adapt by format and media type', () => {
  assert.equal(detectImageMimeType('https://cdn.example.com/cover.JPG?v=2'), 'image/jpeg');
  assert.equal(detectImageMimeType('https://cdn.example.com/cover.png'), 'image/png');
  assert.deepEqual(resolveOgImageDimensions('music'), { width: 1200, height: 1200 });
  assert.deepEqual(resolveOgImageDimensions('movie'), { width: 1200, height: 630 });
});

test('buildAssetLinksPayload and buildAppleAppSiteAssociationPayload expose valid verification manifests', () => {
  const assetLinks = buildAssetLinksPayload();
  assert.equal(assetLinks[0].target.package_name, 'com.peententainment.musicapp');
  assert.ok(
    assetLinks[0].target.sha256_cert_fingerprints.includes(
      'FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C'
    )
  );
  const defaultAasa = buildAppleAppSiteAssociationPayload();
  assert.equal(defaultAasa.applinks.details[0].appID, 'KMV8B97PK6.com.peentertainment.musicapp');
  assert.ok(defaultAasa.applinks.details[0].appIDs.includes('KMV8B97PK6.com.peentertainment.musicapp'));
  assert.ok(defaultAasa.applinks.details[0].paths.includes('/share/*'));
  assert.ok(defaultAasa.applinks.details[0].components.some((c) => c['/'] === '/share/*'));

  const aasa = buildAppleAppSiteAssociationPayload({ teamId: 'TEAM123' });
  assert.equal(aasa.applinks.details[0].appID, 'TEAM123.com.peentertainment.musicapp');
  assert.ok(aasa.applinks.details[0].paths.includes('/share/*'));
});

test('resolveMediaArtistName ignores raw MongoId strings and uses populated artist name', () => {
  assert.equal(
    resolveMediaArtistName({ artistName: '507f1f77bcf86cd799439011', artist: { stageName: 'LUX' } }),
    'LUX'
  );
  assert.equal(
    resolveMediaArtistName({ artistName: '507f1f77bcf86cd799439011' }),
    'Music Collision Radio'
  );
});

test('resolvePublicOrigin reads forwarded TLS proto and host headers', () => {
  const req = {
    protocol: 'http',
    headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'pe-app-backend.onrender.com' },
    get: () => 'localhost:3003',
  };
  assert.equal(resolvePublicOrigin(req), 'https://pe-app-backend.onrender.com');
});

test('renderShareHtml emits complete Open Graph image dimension, type, and Twitter metadata', () => {
  const html = renderShareHtml({
    title: 'Cyber Cinema',
    subtitle: 'LUX',
    description: 'Latest release <live>',
    canonicalUrl: 'https://pe-app-backend.onrender.com/share/media/123',
    imageUrl: 'https://pe-app-backend.onrender.com/share/media/123/cover?v=99',
    imageType: 'image/jpeg',
    imageWidth: 1200,
    imageHeight: 630,
    ogType: 'video.movie',
    deepLinkUrl: 'com.peententainment.musicapp://media/123',
  });
  assert.match(html, /<meta property="og:title" content="Cyber Cinema" \/>/);
  assert.match(html, /<meta property="og:description" content="Latest release &lt;live&gt;" \/>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/pe-app-backend\.onrender\.com\/share\/media\/123\/cover\?v=99" \/>/);
  assert.match(html, /<meta property="og:image:type" content="image\/jpeg" \/>/);
  assert.match(html, /<meta property="og:image:width" content="1200" \/>/);
  assert.match(html, /<meta property="og:image:height" content="630" \/>/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image" \/>/);
  assert.match(html, /href="com\.peententainment\.musicapp:\/\/media\/123"/);
});
