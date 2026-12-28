// packages/storage/src/booking.ts
//
// Working out which times a visitor can book. Used by the relay, which shows
// them (bookingRelay.ts), and by Biscuit. Times are the business's own clock
// time, so clocks changing is handled here and nowhere else. The relay is told
// which clock with each page (Clock in country.ts); if it isn't, it's the UK's.

import { cleanClock, Clock, clockHere, localeOf, zone as ourZone, zoneOf } from './country';

export const LENGTHS = [15, 30, 45, 60, 90] as const;
const MIN = 60_000, DAY = 86_400_000;

export interface Booking extends Clock {
  minutes: number;
  /** Kept free after each one. */
  gap: number;
  /** Monday first. Start and end as minutes after midnight, or null for a day off. */
  week: ([number, number] | null)[];
  /** How soon somebody can book, and how far ahead. */
  noticeHours: number;
  aheadDays: number;
  /** Where or how you'll meet, shown before and after booking. */
  where: string;
  /** Leave out times the calendar says are busy. Without a recent list, nothing is offered. */
  calendar: boolean;
  /** Leave out bank holidays. The dates are filled in when it's published. */
  skipHolidays: boolean;
  holidays: string[];
  /** Other days nobody can book, as YYYY-MM-DD. */
  daysOff: string[];
}
export type Span = [start: number, end: number];

export const newBooking = (): Booking => ({ minutes: 30, gap: 0, week: [...Array(5).fill(null).map(() => [540, 1020] as [number, number]), null, null], noticeHours: 24, aheadDays: 21, where: 'We’ll phone you', calendar: false, skipHolidays: true, holidays: [], daysOff: [] });

const whole = (v: unknown, min: number, max: number, or: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : or);

const dates = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).filter((d): d is string => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d)))].sort().slice(0, 150);

/** Fit to publish, or undefined if there's no booking at all. Problems are for the person setting it up. */
export function cleanBooking(raw: any, text: (v: unknown, max: number) => string): { booking?: Booking; problems: string[] } {
  if (!raw || typeof raw !== 'object') return { problems: [] };
  const week = Array.from({ length: 7 }, (_, i): [number, number] | null => {
    const d = Array.isArray(raw.week) ? raw.week[i] : null;
    return Array.isArray(d) ? [whole(d[0], 0, 1439, -1), whole(d[1], 1, 1440, -1)] : null;
  });
  const booking: Booking = { ...cleanClock(raw), minutes: LENGTHS.includes(raw.minutes) ? raw.minutes : 30, gap: whole(raw.gap, 0, 120, 0), week, noticeHours: whole(raw.noticeHours, 0, 336, 24), aheadDays: whole(raw.aheadDays, 1, 60, 21), where: text(raw.where, 200), calendar: raw.calendar === true, skipHolidays: raw.skipHolidays === true, holidays: raw.skipHolidays === true ? dates(raw.holidays) : [], daysOff: dates(raw.daysOff) };
  const problems: string[] = [];
  if (!week.some(Boolean)) problems.push('Choose at least one day people can book.');
  if (week.some((d) => d && (d[0] < 0 || d[1] < 0 || d[1] - d[0] < booking.minutes))) problems.push('One of your booking days is shorter than a meeting.');
  if (!booking.where) problems.push('Say where or how you’ll meet.');
  return { booking, problems };
}

const made = new Map<string, Intl.DateTimeFormat>();
/** Kept, because making one is slow and this is asked thousands of times. */
function partsIn(zone: string) {
  let f = made.get(zone);
  if (!f) made.set(zone, f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  return f;
}
/** The clock there at a moment, written as if it were UTC, so it can be compared and added to. */
function clock(ms: number, zone: string): number {
  const p = Object.fromEntries(partsIn(zone).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}
/** The moment a date and time happens: on the business's own clock, unless it says which. */
export function moment(date: string, minutes: number, zone = ourZone()): number {
  const wanted = Date.parse(`${date}T00:00:00Z`) + minutes * MIN;
  let at = wanted;
  for (let i = 0; i < 2; i++) at += wanted - clock(at, zone);
  return at;
}
export const dayAt = (ms: number, zone = ourZone()) => new Date(clock(ms, zone)).toISOString().slice(0, 10);
export const sayDay = (ms: number, c: Clock = clockHere()) => new Date(ms).toLocaleDateString(localeOf(c), { timeZone: zoneOf(c), weekday: 'long', day: 'numeric', month: 'long' });
export const sayTime = (ms: number, c: Clock = clockHere()) => new Date(ms).toLocaleTimeString(localeOf(c), { timeZone: zoneOf(c), hour: '2-digit', minute: '2-digit' });

/** Every start time still free, in order. `taken` is meetings already booked; `busy` is from the calendar. */
export function freeTimes(b: Booking, now: number, taken: Span[], busy: Span[]): number[] {
  const out: number[] = [], from = now + b.noticeHours * 3_600_000, gap = b.gap * MIN, length = b.minutes * MIN, zone = zoneOf(b);
  const today = Date.parse(`${dayAt(now, zone)}T00:00:00Z`);
  for (let d = 0; d <= b.aheadDays; d++) {
    const day = today + d * DAY, hours = b.week[(new Date(day).getUTCDay() + 6) % 7];
    if (!hours) continue;
    const date = new Date(day).toISOString().slice(0, 10);
    if (b.holidays.includes(date) || b.daysOff.includes(date)) continue;
    for (let m = hours[0]; m + b.minutes <= hours[1]; m += b.minutes + b.gap) {
      const start = moment(date, m, zone), end = start + length;
      if (start < from) continue;
      if (busy.some(([s, e]) => s < end && e > start) || taken.some(([s, e]) => s < end + gap && e + gap > start)) continue;
      out.push(start);
    }
  }
  return out;
}

/** An event for the visitor's own calendar. */
export function calendarFile(o: { id: string; start: number; end: number; title: string; where: string; now: number; link?: string }): string {
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const text = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
  // Lines are folded so that long ones survive older calendars. Counting characters is close enough at 60.
  const fold = (l: string) => l.match(/.{1,60}/gu)!.join('\r\n ');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Biscuit CRM//Booking//EN', 'BEGIN:VEVENT', `UID:${o.id}@biscuit`, `DTSTAMP:${stamp(o.now)}`, `DTSTART:${stamp(o.start)}`, `DTEND:${stamp(o.end)}`, `SUMMARY:${text(o.title)}`, `LOCATION:${text(o.where)}`, ...(o.link ? [`DESCRIPTION:${text(`To cancel: ${o.link}`)}`] : []), 'END:VEVENT', 'END:VCALENDAR', ''].map((l) => (l ? fold(l) : l)).join('\r\n');
}
