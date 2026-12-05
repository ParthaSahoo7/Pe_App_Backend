import {streamOptions,selectStreamQuality} from '../../domain/streamQuality.js';
import { downloadRenditions, chooseDownloadRendition } from '../../domain/downloadRenditions.js';
import { createSign } from 'node:crypto';
import { S3Client, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import Media from '../../models/Media.js';
import { getEntitlements } from '../subscription/entitlementService.js';
import { mediaAccess } from '../../domain/entitlements.js';
import { httpError } from '../../utils/security.js';
import { recordDownloadGrant, recordPlayStart } from '../analytics/eventTracker.js';
const s3 = new S3Client({ region: process.env.AWS_REGION });
const cfBase64 = value => Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/=/g, '_').replace(/\//g, '~');
export async function createMediaGrant(userId, mediaId, { download = false, quality = 'auto', streamQuality = 'auto' } = {}) {
  const media = await Media.findById(mediaId)
    .populate('artist', 'name profilePicture bio')
    .populate('uploadedBy', 'username')
    .lean();
  const entitlements = await getEntitlements(userId);
  const denied = mediaAccess(media, entitlements, { download });
  if (denied) {
    const msg =
      denied === 'SUBSCRIPTION_REQUIRED'
        ? 'A subscription is required.'
        : denied === 'DOWNLOAD_NOT_ALLOWED'
        ? 'Offline downloads require a Platinum or Diamond membership.'
        : denied === 'DOWNLOAD_DISABLED'
        ? 'Offline downloads are disabled for this release.'
        : 'This content is not available.';
    throw httpError(403, msg, denied);
  }
  const expiresAt = Math.min(Date.now() + 3600_000, media.availableUntil ? new Date(media.availableUntil).getTime() : Infinity, media.isPremium && entitlements.validUntil ? Date.parse(entitlements.validUntil) : Infinity);
  const expiresIn = Math.max(1, Math.floor((expiresAt-Date.now())/1000));
  const accessExpiresAt = new Date(expiresAt).toISOString();
  const options=process.env.MEDIA_CDN_URL?streamOptions(media,entitlements.capabilities):[];
  if(!download&&!process.env.MEDIA_CDN_URL&&!['auto','data-saver'].includes(streamQuality))throw httpError(409,'Manual quality selection requires adaptive delivery.');
  const selected=selectStreamQuality(options,streamQuality);
  if(!download&&media.type==='movie'&&process.env.MEDIA_CDN_URL&&!selected)throw httpError(409,'A stream matching your plan and quality is not ready.','RENDITION_NOT_READY');
  let url, headers = {}, mimeType, actualBytes = 0;
  const rendition=(download||(!process.env.MEDIA_CDN_URL&&media.type==='movie'))?chooseDownloadRendition(downloadRenditions(media,entitlements.capabilities),!download&&streamQuality==='data-saver'?'small':quality):null;
  if((download||(!process.env.MEDIA_CDN_URL&&media.type==='movie'))&&!rendition)throw httpError(409,'This download quality is not available for your plan.','RENDITION_NOT_READY');
  if (download || !process.env.MEDIA_CDN_URL) {
    if (!download && (media.mediaUrl || media.streamUrl)) {
      url = media.streamUrl || media.mediaUrl;
      mimeType = media.downloadMimeType || (media.type === 'movie' ? 'video/mp4' : 'audio/mpeg');
    } else if (rendition?.externalUrl) {
      url = rendition.externalUrl;
      mimeType = rendition.mimeType || (media.type === 'movie' ? 'video/mp4' : 'audio/mpeg');
    } else {
      let playableKey = rendition?.key || media.downloadS3Key;
      let playableMime = rendition?.mimeType || media.downloadMimeType;
      if (!playableKey && media.s3KeyOriginal) {
        playableKey = media.s3KeyOriginal;
        playableMime = media.type === 'movie' ? 'video/mp4' : 'audio/mpeg';
      }
      if (!playableKey && (media.mediaUrl || media.streamUrl)) {
        url = media.streamUrl || media.mediaUrl;
        mimeType = playableMime || (media.type === 'movie' ? 'video/mp4' : 'audio/mpeg');
      } else if (!playableKey || !playableMime) {
        throw httpError(409, 'A playable download rendition is not ready.', 'RENDITION_NOT_READY');
      } else {
        url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: process.env.AWS_S3_BUCKET, Key: playableKey }), { expiresIn });
        mimeType = playableMime;
        if (download) {
          try {
            const head = await s3.send(new HeadObjectCommand({ Bucket: process.env.AWS_S3_BUCKET, Key: playableKey }));
            if (Number.isFinite(head?.ContentLength) && head.ContentLength > 0) {
              actualBytes = head.ContentLength;
            }
          } catch {}
        }
      }
    }
  } else {
    if (!process.env.CLOUDFRONT_KEY_PAIR_ID || !process.env.CLOUDFRONT_PRIVATE_KEY) throw httpError(503, 'Media delivery is not configured.');
    const base = process.env.MEDIA_CDN_URL.replace(/\/$/, '');
    if (!base.startsWith('https://')) throw httpError(503, 'Secure media delivery is required.');
    const original = media.s3KeyOriginal?.split('/').pop()?.replace(/\.[^/.]+$/, '');
    if (!original) throw httpError(409, 'Media is not ready.');
    const prefix = `${base}/transcoded/${media._id}/${selected?`tier-${selected.height}/`:''}`;
    const policy = JSON.stringify({ Statement: [{ Resource: `${prefix}*`, Condition: { DateLessThan: { 'AWS:EpochTime': Math.floor(expiresAt / 1000) } } }] });
    const signature = createSign('RSA-SHA1').update(policy).sign(process.env.CLOUDFRONT_PRIVATE_KEY.replace(/\\n/g, '\n'));
    headers.Cookie = `CloudFront-Policy=${cfBase64(policy)}; CloudFront-Signature=${cfBase64(signature)}; CloudFront-Key-Pair-Id=${process.env.CLOUDFRONT_KEY_PAIR_ID}`;
    url = `${prefix}${encodeURIComponent(original)}.m3u8`; mimeType = 'application/vnd.apple.mpegurl';
  }
  const until = Math.min(Date.now() + 7 * 86400_000, entitlements.validUntil ? Date.parse(entitlements.validUntil) : Infinity,
    media.availableUntil ? new Date(media.availableUntil).getTime() : Infinity);
  const artistName = media.artistName || (media.artist && typeof media.artist === 'object' ? media.artist.name : null) || (media.uploadedBy && typeof media.uploadedBy === 'object' ? media.uploadedBy.username : null) || '';
  void (download
    ? recordDownloadGrant({ userId, media, quality: rendition?.quality || quality })
    : recordPlayStart({ userId, media }));
  return { mediaId: String(media._id), title: media.title, artist: artistName, artistName, albumId: media.albumId ? String(media.albumId) : null, album: media.albumTitle || '', discNumber: media.discNumber || 1, trackNumber: media.trackNumber || 1, artwork: media.thumbnailUrl, type: media.type, duration: media.duration || 0,
    url, headers, mimeType, streamQuality, streamOptions:options, selectedStreamQuality:selected?.quality, accessExpiresAt, offlineExpiresAt: download ? new Date(until).toISOString() : null,
    bytes: actualBytes || rendition?.bytes || media.downloadBytes || 0, quality: rendition?.quality, qualityLabel: rendition?.label, lyrics: media.lyrics, serverTime: new Date().toISOString() };
}
