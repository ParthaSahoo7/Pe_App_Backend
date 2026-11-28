// Supports conventional LRC [mm:ss.xx] / [mm:ss:xx] timestamps, [offset:±ms], and plain text lyrics.
export function parseLyrics(value) {
  if (typeof value !== 'string' || value.length > 200000) {
    throw new Error('Lyrics must be text under 200,000 characters.');
  }
  const cleaned = value.replace(/^\uFEFF/, '');
  const rawLines = cleaned.split(/\r?\n/);

  // Standard LRC [offset:ms]: positive shifts lyrics earlier, negative delays them.
  let offsetMs = 0;
  for (const raw of rawLines) {
    const match = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/i);
    if (match) {
      offsetMs = Number(match[1]) || 0;
      break;
    }
  }
  const offsetSeconds = offsetMs / 1000;

  const lines = [];
  for (const raw of rawLines) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[\d{1,3}:[0-5]\d(?:[.:]\d{1,3})?\]/g, '').trim();
    if (text.length > 1000) throw new Error('A lyric line is too long.');
    for (const stamp of stamps) {
      const frac = stamp[3] ? Number(`0.${stamp[3].padEnd(2, '0')}`) : 0;
      const rawTime = Number(stamp[1]) * 60 + Number(stamp[2]) + frac;
      const time = Math.max(0, Number((rawTime - offsetSeconds).toFixed(3)));
      lines.push({ time, text });
    }
  }

  if (lines.length > 10000) throw new Error('Too many lyric lines.');
  return { text: cleaned, lines: lines.sort((a, b) => a.time - b.time) };
}
