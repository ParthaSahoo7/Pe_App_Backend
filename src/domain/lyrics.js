// Supports conventional LRC [mm:ss.xx] timestamps and plain text lyrics.
export function parseLyrics(value) {
 if(typeof value!=='string'||value.length>200000)throw new Error('Lyrics must be text under 200,000 characters.');
 const lines=[];
 for(const raw of value.split(/\r?\n/)){
  const stamps=[...raw.matchAll(/\[(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?\]/g)];
  if(!stamps.length)continue;
  const text=raw.replace(/\[\d{1,3}:[0-5]\d(?:\.\d{1,3})?\]/g,'').trim();
  if(text.length>1000)throw new Error('A lyric line is too long.');
  for(const stamp of stamps)lines.push({time:Number(stamp[1])*60+Number(stamp[2])+Number(`0.${stamp[3]||0}`),text});
 }
 if(lines.length>10000)throw new Error('Too many lyric lines.');
 return {text:value,lines:lines.sort((a,b)=>a.time-b.time)};
}
