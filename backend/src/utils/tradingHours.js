const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_ONLY = /^([01]\d|2[0-3]):([0-5]\d)$/;
const CLOSE_ONLY = /^(?:([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const FALLBACK_TZ = 'Africa/Kampala';
const DEFAULT_HOURS = { open: '00:00', close: '24:00', closed: false };
const dateFormatters = new Map();

function safeTimeZone(timeZone) {
  const zone = timeZone || FALLBACK_TZ;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); return zone; }
  catch { return FALLBACK_TZ; }
}

function validDateParts(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function datePartsAt(date, timeZone) {
  let formatter = dateFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    dateFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(date);
  const get = type => Number(parts.find(part => part.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

function localDateKey(parts) {
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

// Resolves "HH:MM on dateKey in timeZone" to a UTC instant via offset iteration.
function zonedDateTimeUtc(dateKey, timeKey, timeZone) {
  const dateMatch = DATE_ONLY.exec(String(dateKey || ''));
  const timeMatch = TIME_ONLY.exec(String(timeKey || ''));
  if (!dateMatch || !timeMatch) return null;
  const [, yearText, monthText, dayText] = dateMatch;
  const [, hourText, minuteText] = timeMatch;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (!validDateParts(year, month, day)) return null;
  const target = Date.UTC(year, month - 1, day, Number(hourText), Number(minuteText));
  let candidate = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = datePartsAt(new Date(candidate), timeZone);
    const represented = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
    const correction = target - represented;
    candidate += correction;
    if (correction === 0) break;
  }
  return new Date(candidate);
}

function addDays(dateKey, days) {
  const match = DATE_ONLY.exec(String(dateKey || ''));
  if (!match) return null;
  const [, year, month, day] = match;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day) + days)).toISOString().slice(0, 10);
}

function weekdayOf(dateKey) {
  const match = DATE_ONLY.exec(String(dateKey || ''));
  if (!match) return null;
  const [, year, month, day] = match;
  return DAY_KEYS[new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))).getUTCDay()];
}

function toMinutes(timeKey) {
  if (timeKey === '24:00') return 1440;
  const match = TIME_ONLY.exec(String(timeKey || ''));
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function normalizeDay(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const open = typeof raw.open === 'string' && TIME_ONLY.test(raw.open) ? raw.open : DEFAULT_HOURS.open;
  const close = typeof raw.close === 'string' && CLOSE_ONLY.test(raw.close) ? raw.close : DEFAULT_HOURS.close;
  return { open, close, closed: raw.closed === true };
}

// Strict validator for settings writes. Accepts null/undefined to clear, or an
// object keyed by sun..sat where each day is { open: 'HH:MM', close: 'HH:MM',
// closed?: boolean }. Days not provided default to 00:00-24:00 (open all day).
export function validateTradingHours(raw) {
  if (raw == null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Trading hours must be an object keyed by day (sun..sat).');
  }
  const hours = {};
  let provided = 0;
  for (const key of DAY_KEYS) {
    const day = raw[key];
    if (day === undefined || day === null) {
      hours[key] = { ...DEFAULT_HOURS };
      continue;
    }
    if (typeof day !== 'object' || Array.isArray(day)) {
      throw new Error(`Trading hours for ${key} must be an object.`);
    }
    const open = day.open === undefined ? DEFAULT_HOURS.open : String(day.open).trim();
    const close = day.close === undefined ? DEFAULT_HOURS.close : String(day.close).trim();
    if (!TIME_ONLY.test(open)) throw new Error(`Trading hours open time for ${key} must be HH:MM (00:00-23:59).`);
    if (!CLOSE_ONLY.test(close)) throw new Error(`Trading hours close time for ${key} must be HH:MM (00:00-24:00).`);
    if (day.closed !== undefined && typeof day.closed !== 'boolean') {
      throw new Error(`Trading hours closed flag for ${key} must be a boolean.`);
    }
    hours[key] = { open, close, closed: day.closed === true };
    provided += 1;
  }
  if (!provided) return null;
  return hours;
}

// Accepts { sun: {open, close, closed}, mon: ..., ... } or null/undefined.
// Missing or invalid days fall back to 00:00-24:00 so behavior stays calendar-day.
export function normalizeTradingHours(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const hasAny = DAY_KEYS.some(key => raw[key] && typeof raw[key] === 'object');
  if (!hasAny) return null;
  const hours = {};
  for (const key of DAY_KEYS) hours[key] = normalizeDay(raw[key]) || { ...DEFAULT_HOURS };
  return hours;
}

// Business window for calendar date `dateKey`: opens at `open` on that date and
// closes at `close`, rolling into the next day when close <= open (overnight;
// equal open/close means a full 24h window). Returns { start, endExclusive }
// instants, or null for closed/invalid days.
export function businessDayWindow(dateKey, tradingHours, timeZone = FALLBACK_TZ) {
  const zone = safeTimeZone(timeZone);
  const hours = normalizeTradingHours(tradingHours);
  const key = weekdayOf(dateKey);
  const day = key ? hours?.[key] : null;
  if (!day || day.closed) return null;
  const openMin = toMinutes(day.open);
  const closeMin = toMinutes(day.close);
  if (openMin == null || closeMin == null) return null;

  const start = zonedDateTimeUtc(dateKey, day.open, zone);
  if (!start) return null;

  const overnight = closeMin <= openMin;
  // close '24:00' is stored as next-day 00:00; overnight closes land on dateKey+1.
  const closeDate = overnight || day.close === '24:00' ? addDays(dateKey, 1) : dateKey;
  const closeTime = day.close === '24:00' ? '00:00' : day.close;
  const endExclusive = closeDate ? zonedDateTimeUtc(closeDate, closeTime, zone) : null;
  if (!endExclusive) return null;
  return { start, endExclusive };
}

// Partition reporting time at successive openings. Keep overnight trading in
// its opening day and retain activity between closing and the next opening.
function reportDayStart(dateKey, hours, zone) {
  const key = weekdayOf(dateKey);
  if (!key) return null;
  const day = hours[key];
  const start = zonedDateTimeUtc(dateKey, day.closed ? '00:00' : day.open, zone);
  const previous = businessDayWindow(addDays(dateKey, -1), hours, zone);
  return previous && previous.endExclusive > start ? previous.endExclusive : start;
}

// Closed days retain recorded activity; a preceding overnight session takes priority.
export function businessDayKey(timestamp, tradingHours, timeZone = FALLBACK_TZ) {
  const zone = safeTimeZone(timeZone);
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  const todayKey = localDateKey(datePartsAt(date, zone));
  const hours = normalizeTradingHours(tradingHours);
  if (!hours) return todayKey;
  const start = reportDayStart(todayKey, hours, zone);
  return start && date < start ? addDays(todayKey, -1) : todayKey;
}

function boundary(value, zone, tradingHours, edge) {
  if (value == null || value === '') return null;
  const text = String(value);
  if (DATE_ONLY.test(text)) {
    const hours = normalizeTradingHours(tradingHours);
    if (hours) return reportDayStart(edge === 'start' ? text : addDays(text, 1), hours, zone);
    // Without a schedule, use local midnights.
    const start = zonedDateTimeUtc(text, '00:00', zone);
    const nextStart = zonedDateTimeUtc(addDays(text, 1), '00:00', zone);
    if (!start || !nextStart) return null;
    return edge === 'start' ? start : nextStart;
  }
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

// Drop-in replacement for businessDateRange honoring per-day trading hours.
// Returns { from, toExclusive, timeZone } where date-only `to` resolves to the
// start of the next reporting day (exclusive bound).
export function businessTradingDateRange(from, to, timeZone = FALLBACK_TZ, tradingHours = null) {
  const zone = safeTimeZone(timeZone);
  return {
    from: boundary(from, zone, tradingHours, 'start'),
    toExclusive: boundary(to, zone, tradingHours, 'end'),
    timeZone: zone,
  };
}
