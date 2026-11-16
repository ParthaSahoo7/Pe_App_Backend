export function streamOptions(media, capabilities) {
 if(media.type!=='movie')return [];
 return (media.streamTiers||[]).filter(t=>[480,720,1080].includes(t.height)&&t.height<=Number(capabilities.maxVideoHeight||480))
  .sort((a,b)=>a.height-b.height).map(t=>({quality:`${t.height}p`,height:t.height}));
}
export function selectStreamQuality(options, requested='auto') {
 if(!options.length)return null;
 if(requested==='auto')return options.at(-1);
 if(requested==='data-saver')return options[0];
 return options.find(t=>t.quality===requested)||null;
}
