// Shared number and date formatting for the analytics views.
// Intl.DateTimeFormat objects are expensive to create, so each one is built
// once per time zone and reused (the tables format thousands of cells).

export const integerFormat = new Intl.NumberFormat('en-IN');
export const numberFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });

const formatterCache = new Map();
const validZones = new Map();

export function safeTimeZone(timezone) {
  const zone = timezone || 'Asia/Kolkata';
  if (validZones.has(zone)) return validZones.get(zone);
  let resolved = zone;
  try {
    new Intl.DateTimeFormat('en-IN', { timeZone: zone });
  } catch {
    resolved = 'Asia/Kolkata';
  }
  validZones.set(zone, resolved);
  return resolved;
}

export function getFormatter(key, timezone, options) {
  const zone = safeTimeZone(timezone);
  const cacheKey = `${key}|${zone}`;
  let formatter = formatterCache.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-IN', { timeZone: zone, ...options });
    formatterCache.set(cacheKey, formatter);
  }
  return formatter;
}

export const formatHour = (value, timezone) =>
  getFormatter('hour', timezone, { hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(value));

export const formatDate = (value, timezone) =>
  getFormatter('date', timezone, { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(value));

export const formatDateTime = (value, timezone) =>
  getFormatter('datetime', timezone, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(value));

export const formatDayMonth = (value, timezone) =>
  getFormatter('daymonth', timezone, { day: 'numeric', month: 'short' }).format(new Date(value));

export const formatWeekdayDate = (value, timezone) =>
  getFormatter('weekday', timezone, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(value));

export function formatAxisTime(value, timezone) {
  const date = new Date(value);
  const minutes = getFormatter('minutes', timezone, { minute: 'numeric' }).format(date);
  return getFormatter(Number(minutes) === 0 ? 'axis-hour' : 'axis-hour-min', timezone, Number(minutes) === 0
    ? { hour: 'numeric', hour12: true }
    : { hour: 'numeric', minute: '2-digit', hour12: true }).format(date);
}

export function formatElapsed(minutes) {
  if (minutes < 1) return `${Math.round(minutes * 60)} sec`;
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const remaining = Math.round(minutes % 60);
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`;
}

export function signedNumber(value) {
  const prefix = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${prefix}${integerFormat.format(Math.abs(value))}`;
}

/** Short axis numbers: 950, 1.2K, 3.4M. */
export function formatCompactCount(value) {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs >= 1_000_000) return `${sign}${+(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}${+(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}K`;
  return `${sign}${+abs.toFixed(abs < 10 && abs % 1 ? 1 : 0)}`;
}
