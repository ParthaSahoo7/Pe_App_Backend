export function parseAnalyticsWindow(windowParam = '28d') {
  const key = ['7d', '28d', '90d', 'all'].includes(windowParam) ? windowParam : '28d';
  const now = new Date();
  if (key === 'all') {
    return {
      windowKey: 'all',
      days: 30,
      currentStart: null,
      previousStart: null,
      previousEnd: null,
    };
  }
  const days = key === '7d' ? 7 : key === '90d' ? 90 : 28;
  const ms = days * 24 * 60 * 60 * 1000;
  const currentStart = new Date(now.getTime() - ms);
  const previousStart = new Date(currentStart.getTime() - ms);
  return {
    windowKey: key,
    days,
    currentStart,
    previousStart,
    previousEnd: currentStart,
  };
}

export function calcPercentDelta(current, previous) {
  const cur = Number(current) || 0;
  const prev = Number(previous) || 0;
  if (prev === 0 && cur === 0) return null;
  if (prev === 0 && cur > 0) return 100;
  return Number((((cur - prev) / prev) * 100).toFixed(1));
}

export function calcLikeRatio(likes, dislikes) {
  const l = Number(likes) || 0;
  const d = Number(dislikes) || 0;
  const total = l + d;
  if (total <= 0) return null;
  return Number(((l / total) * 100).toFixed(1));
}

export function buildContinuousDates(days, endDate = new Date()) {
  const count = Math.max(1, Math.min(365, Number(days) || 28));
  const list = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(endDate.getTime() - i * 24 * 60 * 60 * 1000);
    list.push({
      date: d.toISOString().slice(0, 10),
      label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    });
  }
  return list;
}

export function escapeRegex(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function sanitizeCsvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}
