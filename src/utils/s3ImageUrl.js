import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { v4 as uuidv4 } from 'uuid';
import { extractS3Location } from '../domain/sharePreview.js';

export const ALLOWED_IMAGE_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
];

/**
 * Generate a presigned S3 PUT URL under the publicly readable `thumbnails/admin/...` prefix
 * so uploaded admin artwork (broadcasts, banners, avatars, products, radio covers) loads directly.
 */
export async function createPublicImagePresignedUpload(
  s3Client,
  { folder = 'uploads', filename, contentType, basePrefix = 'thumbnails/admin' }
) {
  const resolvedType = ALLOWED_IMAGE_CONTENT_TYPES.includes(contentType)
    ? contentType
    : 'image/jpeg';
  const cleanName = String(filename || 'image.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
  const cleanFolder = String(folder || 'uploads')
    .replace(/[^a-zA-Z0-9/_-]/g, '')
    .replace(/^\/+|\/+$/g, '') || 'uploads';
  const cleanPrefix = String(basePrefix || 'thumbnails/admin')
    .replace(/[^a-zA-Z0-9/_-]/g, '')
    .replace(/^\/+|\/+$/g, '') || 'thumbnails/admin';
  const key = `${cleanPrefix}/${cleanFolder}/${uuidv4()}/${cleanName}`;

  const command = new PutObjectCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: key,
    ContentType: resolvedType,
  });
  const presignedUrl = await getSignedUrl(s3Client, command, { expiresIn: 3600 });
  const rawBase = (process.env.AWS_S3_BUCKET_URL || '').trim().replace(/\/+$/, '');
  const fallbackBase =
    process.env.AWS_S3_BUCKET && process.env.AWS_REGION
      ? `https://${process.env.AWS_S3_BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com`
      : '';
  const baseUrl = rawBase || fallbackBase;
  const publicUrl = encodeURI(`${baseUrl}/${key}`);

  return { presignedUrl, key, publicUrl, contentType: resolvedType };
}

/**
 * Resolve an image URL for client rendering. Images under `thumbnails/` or external hosts
 * are returned directly; legacy private S3 prefixes (e.g. `banners/admin/...`) are signed.
 */
export async function resolveAccessibleImageUrl(rawUrl, s3Client, expiresIn = 3600) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  const s3Loc = extractS3Location(trimmed);
  if (!s3Loc || s3Loc.key.startsWith('thumbnails/') || !s3Client) {
    return trimmed;
  }

  try {
    return await getSignedUrl(
      s3Client,
      new GetObjectCommand({ Bucket: s3Loc.bucket, Key: s3Loc.key }),
      { expiresIn }
    );
  } catch {
    return trimmed;
  }
}
