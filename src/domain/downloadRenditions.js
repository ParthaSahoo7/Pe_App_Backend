// Metadata is written only after ingest verifies each output exists in object storage.
export function downloadRenditions(media,capabilities={}) {
 const renditions=(media.downloadRenditions||[]).filter(r=>r.key&&r.bytes>0&&['audio/mp4','audio/mpeg','video/mp4'].includes(r.mimeType));
 if(!renditions.length&&media.type!=='movie'&&media.downloadS3Key&&media.downloadMimeType) return [{quality:'standard',label:'Standard',key:media.downloadS3Key,mimeType:media.downloadMimeType,bytes:media.downloadBytes}];
 return renditions.filter(r=>media.type!=='movie'||r.height<=Number(capabilities.maxVideoHeight||480));
}
export function chooseDownloadRendition(options,quality='auto') {
 if(!options.length)return null;
 if(quality==='auto')return options.find(r=>r.quality==='standard')||options[0];
 return options.find(r=>r.quality===quality)||null;
}
