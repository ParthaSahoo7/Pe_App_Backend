import test from 'node:test';
import assert from 'node:assert/strict';
import { S3Client } from '@aws-sdk/client-s3';
import {
  createPublicImagePresignedUpload,
  resolveAccessibleImageUrl,
} from '../src/utils/s3ImageUrl.js';

function makeTestS3Client() {
  return new S3Client({
    region: 'us-east-2',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  });
}

test('createPublicImagePresignedUpload targets public thumbnails/admin prefix and sanitizes filename', async () => {
  const prevBucket = process.env.AWS_S3_BUCKET;
  const prevUrl = process.env.AWS_S3_BUCKET_URL;
  process.env.AWS_S3_BUCKET = 'music-app-media-output';
  process.env.AWS_S3_BUCKET_URL = 'https://music-app-media-output.s3.us-east-2.amazonaws.com/';

  try {
    const result = await createPublicImagePresignedUpload(makeTestS3Client(), {
      folder: 'broadcasts',
      filename: 'summer cover (1).png',
      contentType: 'image/png',
    });

    assert.match(result.key, /^thumbnails\/admin\/broadcasts\/[a-f0-9-]+\/summer_cover__1_\.png$/);
    assert.match(result.presignedUrl, /^https:\/\/music-app-media-output\.s3\.us-east-2\.amazonaws\.com\/thumbnails\/admin\/broadcasts\//);
    assert.equal(
      result.publicUrl,
      `https://music-app-media-output.s3.us-east-2.amazonaws.com/${result.key}`
    );
    assert.equal(result.contentType, 'image/png');
  } finally {
    if (prevBucket === undefined) delete process.env.AWS_S3_BUCKET;
    else process.env.AWS_S3_BUCKET = prevBucket;
    if (prevUrl === undefined) delete process.env.AWS_S3_BUCKET_URL;
    else process.env.AWS_S3_BUCKET_URL = prevUrl;
  }
});

test('resolveAccessibleImageUrl leaves thumbnails/external URLs untouched and signs legacy private keys', async () => {
  const prevBucket = process.env.AWS_S3_BUCKET;
  const prevUrl = process.env.AWS_S3_BUCKET_URL;
  process.env.AWS_S3_BUCKET = 'music-app-media-output';
  process.env.AWS_S3_BUCKET_URL = 'https://music-app-media-output.s3.us-east-2.amazonaws.com';

  try {
    const s3 = makeTestS3Client();
    const thumbUrl =
      'https://music-app-media-output.s3.us-east-2.amazonaws.com/thumbnails/admin/broadcasts/1/cover.jpg';
    const externalUrl = 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4';

    assert.equal(await resolveAccessibleImageUrl(thumbUrl, s3), thumbUrl);
    assert.equal(await resolveAccessibleImageUrl(externalUrl, s3), externalUrl);
    assert.equal(await resolveAccessibleImageUrl('', s3), '');

    const legacyUrl =
      'https://music-app-media-output.s3.us-east-2.amazonaws.com/banners/admin/1/cover.jpg';
    const signedLegacy = await resolveAccessibleImageUrl(legacyUrl, s3);
    assert.match(signedLegacy, /X-Amz-Signature=/);
    assert.equal(await resolveAccessibleImageUrl(legacyUrl, null), legacyUrl);
  } finally {
    if (prevBucket === undefined) delete process.env.AWS_S3_BUCKET;
    else process.env.AWS_S3_BUCKET = prevBucket;
    if (prevUrl === undefined) delete process.env.AWS_S3_BUCKET_URL;
    else process.env.AWS_S3_BUCKET_URL = prevUrl;
  }
});
