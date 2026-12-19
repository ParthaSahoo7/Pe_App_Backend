import { MediaConvertClient, CreateJobCommand, GetJobCommand } from '@aws-sdk/client-mediaconvert';
import { S3Client, HeadObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import Album from '../../models/Album.js';
import Media from '../../models/Media.js';
import { recalculateAlbumMetrics } from '../album/albumServices.js';
import { dispatchOpsAlert } from '../admin/opsAlertService.js';
const client = () => new MediaConvertClient({ region: process.env.AWS_REGION, endpoint: process.env.AWS_MEDIACONVERT_ENDPOINT });
const s3 = () => new S3Client({ region: process.env.AWS_REGION });
export function mediaJobSettings(media, bucket) {
 const video = media.type === 'movie';
 const audio = { AudioSourceName: 'Audio Selector 1', CodecSettings: { Codec: 'AAC', AacSettings: { Bitrate: 192000, CodingMode: 'CODING_MODE_2_0', SampleRate: 48000 } } };
 const description = height => ({ Height: height, ScalingBehavior: 'FIT_NO_UPSCALE', CodecSettings: { Codec: 'H_264', H264Settings: { RateControlMode: 'QVBR', MaxBitrate: height >= 1080 ? 5000000 : height >= 720 ? 2500000 : 1000000 } } });
 const hls = video ? [480,720,1080].map(h => ({ NameModifier: `_${h}p`, VideoDescription: description(h), AudioDescriptions: [audio], ContainerSettings: { Container: 'M3U8' } })) : [{ NameModifier: '_audio', AudioDescriptions: [audio], ContainerSettings: { Container: 'M3U8' } }];
 return { TimecodeConfig: { Source: 'ZEROBASED' }, Inputs: [{ FileInput: `s3://${bucket}/${media.s3KeyOriginal}`, AudioSelectors: { 'Audio Selector 1': { DefaultSelection: 'DEFAULT' } } }], OutputGroups: [
  ...(video?[480,720,1080]:[0]).map(cap=>({ Name: cap?`Streaming ${cap}`:'Streaming', OutputGroupSettings: { Type: 'HLS_GROUP_SETTINGS', HlsGroupSettings: { Destination: `s3://${bucket}/transcoded/${media._id}/${cap?`tier-${cap}/`:''}`, SegmentLength: 6, MinSegmentLength: 0 } }, Outputs: cap?hls.filter(o=>o.VideoDescription.Height<=cap):hls })),
  { Name: 'Offline', OutputGroupSettings: { Type: 'FILE_GROUP_SETTINGS', FileGroupSettings: { Destination: `s3://${bucket}/offline/${media._id}/` } }, Outputs: [{quality:'small',height:360,bitrate:96000},{quality:'standard',height:720,bitrate:192000},{quality:'high',height:1080,bitrate:256000}].map(r=>({ NameModifier: r.quality==='standard'?'_offline':`_offline_${r.quality}`, ContainerSettings: { Container: 'MP4', Mp4Settings: { MoovPlacement: 'PROGRESSIVE_DOWNLOAD' } }, AudioDescriptions: [{...audio,CodecSettings:{...audio.CodecSettings,AacSettings:{...audio.CodecSettings.AacSettings,Bitrate:r.bitrate}}}], ...(video ? { VideoDescription: description(r.height) } : {}) })) }
 ] };
}
export async function submitMediaJob(media) {
 if (!process.env.AWS_S3_BUCKET || !process.env.AWS_MEDIACONVERT_ROLE) throw new Error('Media ingest is not configured.');
 return client().send(new CreateJobCommand({ ClientRequestToken: `${String(media._id)}-${Date.now()}`, Role: process.env.AWS_MEDIACONVERT_ROLE, Queue: process.env.AWS_MEDIACONVERT_QUEUE, UserMetadata: { mediaId: String(media._id) }, Settings: mediaJobSettings(media, process.env.AWS_S3_BUCKET) }));
}
export async function reconcileMedia(id) {
 const media = await Media.findById(id); if (!media || media.transcodingStatus === 'completed') return;
 if (!media.mediaConvertJobId) { const result = await submitMediaJob(media); media.mediaConvertJobId = result.Job.Id; media.transcodingStatus = 'processing'; await media.save(); }
 const { Job: job } = await client().send(new GetJobCommand({ Id: media.mediaConvertJobId }));
 if (['ERROR','CANCELED'].includes(job.Status)) {
  media.transcodingStatus = 'failed';
  await media.save();
  void dispatchOpsAlert({
    type: 'transcode_fail',
    title: `MediaConvert Failed: ${media.title || media._id}`,
    details: `MediaConvert job ${media.mediaConvertJobId} ended with status ${job.Status}.`,
    severity: 'critical',
  });
  return;
 }
 if (job.Status !== 'COMPLETE') return;
 const base = media.s3KeyOriginal.split('/').pop().replace(/\.[^/.]+$/, '');
 const key = `offline/${media._id}/${base}_offline.mp4`;
 const head = await s3().send(new HeadObjectCommand({ Bucket: process.env.AWS_S3_BUCKET, Key: key }));
 if (!(head.ContentLength > 0)) throw new Error('Offline output is empty.');
 const streamTiers=[];
 const grouped=(job.Settings?.OutputGroups||[]).some(g=>g.Name==='Streaming 480');
 const caps=media.type==='movie'&&grouped?[480,720,1080]:[0];
 for(const cap of caps){
  const playlist=await s3().send(new GetObjectCommand({Bucket:process.env.AWS_S3_BUCKET,Key:`transcoded/${media._id}/${cap?`tier-${cap}/`:''}${base}.m3u8`}));
  const manifest=await playlist.Body.transformToString();
  if(!manifest.startsWith('#EXTM3U')||!manifest.includes('.m3u8'))throw new Error('Master playlist is invalid.');
  if(cap)streamTiers.push({height:cap});
 }
 media.streamTiers=streamTiers;
 // Do not publish automatically: editorial approval and availability windows remain explicit.
 const renditions=[];
 for(const [quality,height,bitrate] of [['small',360,96],['standard',720,192],['high',1080,256]]){
  const outputKey=`offline/${media._id}/${base}_offline${quality==='standard'?'':`_${quality}`}.mp4`;
  // Older in-flight jobs only produced the standard output. Never advertise absent files.
  const emitted=(job.Settings?.OutputGroups||[]).flatMap(g=>g.Outputs||[]).some(o=>o.NameModifier===`_offline_${quality}`);
  if(quality!=='standard'&&!emitted)continue;
  const output=quality==='standard'?head:await s3().send(new HeadObjectCommand({Bucket:process.env.AWS_S3_BUCKET,Key:outputKey}));
  if(!(output.ContentLength>0))throw new Error('Offline rendition is empty.');
  renditions.push({quality,label:media.type==='movie'?`${height}p`:`${bitrate} kbps`,key:outputKey,bytes:output.ContentLength,mimeType:media.type==='movie'?'video/mp4':'audio/mp4',height:media.type==='movie'?height:0});
 }
 media.downloadRenditions=renditions;
 media.downloadS3Key = key; media.downloadBytes = head.ContentLength; media.downloadMimeType = media.type === 'movie' ? 'video/mp4' : 'audio/mp4';
 media.duration = Math.max(...(job.OutputGroupDetails || []).flatMap(g => (g.OutputDetails || []).map(o => (o.DurationInMs || 0) / 1000)), 0);
 media.transcodingStatus = 'completed'; await media.save();
 if (media.albumId) {
  try {
   const albumDoc = await Album.findById(media.albumId);
   if (albumDoc) {
    await recalculateAlbumMetrics(albumDoc);
    await albumDoc.save();
   }
  } catch {}
 }
}
export async function reconcileIngest() {
 let failures = 0;
 for await (const media of Media.find({ transcodingStatus: { $in: ['pending','processing'] } }).select('_id').cursor()) {
  try { await reconcileMedia(media._id); } catch { failures++; console.error(`Ingest reconciliation failed for ${media._id}`); }
 }
 if (failures) throw new Error(`${failures} ingest jobs require retry.`);
}
