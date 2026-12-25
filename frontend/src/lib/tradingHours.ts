// Mirrors backend/src/utils/tradingHours.js — keep the two in sync.
// Used so report date pickers (Today/Yesterday) resolve the tenant's business
// day, including overnight trading windows like 07:00 -> 07:00.

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_ONLY = /^([01]\d|2[0-3]):([0-5]\d)$/;
const CLOSE_ONLY = /^(?:([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const FALLBACK_TZ = 'Africa/Kampala';
const DEFAULT_HOURS = { open: '00:00', close: '24:00', closed: false };
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

export interface TradingDayHours {
  open: string;
  close: string;
  closed: boolean;
}
export type TradingHours = Record<string, TradingDayHours> | null | undefined;

function safeTimeZone(timeZone?: string | null): string {
  const zone = timeZone || FALLBACK_TZ;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); return zone; }
  catch { return FALLBACK_TZ; }
}

function validDateParts(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function datePartsAt(date: Date, timeZone: string) {
  let formatter = dateFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    dateFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(date);
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

function localDateKey(parts: { year: number; month: number; day: number }): string {
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function zonedDateTimeUtc(dateKey: string, timeKey: string, timeZone: string): Date | null {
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

export function addDays(dateKey: string, days: number): string | null {
  const match = DATE_ONLY.exec(String(dateKey || ''));
  if (!match) return null;
  const [, year, month, day] = match;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day) + days)).toISOString().slice(0, 10);
}

function weekdayOf(dateKey: string): string | null {
  const match = DATE_ONLY.exec(String(dateKey || ''));
  if (!match) return null;
  const [, year, month, day] = match;
  return DAY_KEYS[new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))).getUTCDay()];
}

function toMinutes(timeKey: string): number | null {
  if (timeKey === '24:00') return 1440;
  const match = TIME_ONLY.exec(String(timeKey || ''));
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function normalizeDay(raw: any): TradingDayHours | null {
  if (!raw || typeof raw !== 'object') return null;
  const open = typeof raw.open === 'string' && TIME_ONLY.test(raw.open) ? raw.open : DEFAULT_HOURS.open;
  const close = typeof raw.close === 'string' && CLOSE_ONLY.test(raw.close) ? raw.close : DEFAULT_HOURS.close;
  return { open, close, closed: raw.closed === true };
}

export function normalizeTradingHours(raw: TradingHours): Record<string, TradingDayHours> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const hasAny = DAY_KEYS.some(key => (raw as Record<string, any>)[key] && typeof (raw as Record<string, any>)[key] === 'object');
  if (!hasAny) return null;
  const hours: Record<string, TradingDayHours> = {};
  for (const key of DAY_KEYS) hours[key] = normalizeDay((raw as Record<string, any>)[key]) || { ...DEFAULT_HOURS };
  return hours;
}

export function businessDayWindow(dateKey: string, tradingHours: TradingHours, timeZone: string = FALLBACK_TZ) {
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
  const closeDate = overnight || day.close === '24:00' ? addDays(dateKey, 1) : dateKey;
  const closeTime = day.close === '24:00' ? '00:00' : day.close;
  const endExclusive = closeDate ? zonedDateTimeUtc(closeDate, closeTime, zone) : null;
  if (!endExclusive) return null;
  return { start, endExclusive };
}

function reportDayStart(dateKey: string, hours: Record<string, TradingDayHours>, zone: string): Date | null {
  const key = weekdayOf(dateKey);
  if (!key) return null;
  const day = hours[key];
  const start = zonedDateTimeUtc(dateKey, day.closed ? '00:00' : day.open, zone);
  const previous = businessDayWindow(addDays(dateKey, -1) as string, hours as TradingHours, zone);
  return previous && previous.endExclusive > (start as Date) ? previous.endExclusive : start;
}

export function businessDayKey(timestamp: Date | string | number, tradingHours: TradingHours, timeZone: string = FALLBACK_TZ): string | null {
  const zone = safeTimeZone(timeZone);
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  const todayKey = localDateKey(datePartsAt(date, zone));
  const hours = normalizeTradingHours(tradingHours);
  if (!hours) return todayKey;
  const start = reportDayStart(todayKey, hours, zone);
  return start && date < start ? (addDays(todayKey, -1) as string) : todayKey;
}
