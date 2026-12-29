// packages/storage/src/phonePlan.ts
//
// How the business's own number is answered: the welcome, the menu, who rings,
// how long people hold, and what happens when nobody can take it. Biscuit saves
// it and the relay (phoneRelay.ts) follows it, so both read it through here.

import { cleanClock, Clock, countryInfo, zoneOf } from './country';

export interface PhonePerson { name: string; /** International format. */ phone: string }
export interface PhoneTeam {
  id: string;
  name: string;
  people: PhonePerson[];
  /**
   * Everyone's phone at once. The first to connect stops the rest, and a phone
   * that's off connects to its voicemail, so ringing in turn is the safe one.
   */
  together: boolean;
}
export interface PhonePlan extends Clock {
  id: 'plan';
  business: string;
  /** The number customers ring, in international format. */
  number: string;
  /** It can send and get texts too. In the UK only mobile numbers can. */
  texts: boolean;
  greeting: string;
  /** The first is who gets the call when there's no menu, or nothing's pressed. */
  teams: PhoneTeam[];
  menu: { key: string; team: string }[];
  always: boolean;
  /** 0 = Sunday. */
  days: number[];
  opens: string;
  closes: string;
  holidays: string[];
  /** Seconds each phone rings. */
  ring: number;
  /** How many more times to go round while they hold. */
  holds: number;
  voicemail: boolean;
  busyWords: string;
  closedWords: string;
  /** Texted to a mobile that didn't get through. Empty for none. */
  missedText: string;
  updatedAt: string;
}

export const MAX_TEAMS = 9, MAX_PEOPLE = 10;
const E164 = /^\+[1-9]\d{7,14}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/, DAY = /^\d{4}-\d{2}-\d{2}$/;
const words = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const whole = (v: unknown, min: number, max: number, or: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : or);
const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

export const newPlan = (business = '', clock: Clock = {}): PhonePlan => ({
  id: 'plan', business, number: '', texts: false, greeting: `Thanks for calling${business ? ` ${business}` : ''}.`, teams: [{ id: 't1', name: 'Everyone', people: [], together: false }], menu: [],
  always: false, days: [1, 2, 3, 4, 5], opens: '09:00', closes: '17:00', holidays: [], ring: 20, holds: 1, voicemail: true,
  busyWords: 'Sorry, nobody can take your call right now. Leave a message after the tone and we’ll ring you back.', closedWords: 'We’re closed at the moment. Leave a message after the tone and we’ll ring you back.', missedText: '', updatedAt: '', ...clock,
});

/** Anything saved or sent, made safe to follow. */
export function cleanPlan(raw: any): PhonePlan {
  const d = newPlan();
  if (!raw || typeof raw !== 'object') return d;
  const ids = new Set<string>(), teams = list(raw.teams).slice(0, MAX_TEAMS).flatMap((t): PhoneTeam[] => {
    const id = /^[a-z0-9-]{1,40}$/.test(t.id) ? t.id : '';
    if (!id || ids.has(id)) return [];
    ids.add(id);
    const seen = new Set<string>();
    return [{ id, name: words(t.name, 40) || 'Team', together: t.together === true, people: list(t.people).filter((p) => E164.test(p.phone) && !seen.has(p.phone) && seen.add(p.phone)).slice(0, MAX_PEOPLE).map((p) => ({ name: words(p.name, 60) || p.phone, phone: p.phone })) }];
  });
  const keys = new Set<string>();
  return {
    id: 'plan', business: words(raw.business, 100), number: E164.test(raw.number) ? raw.number : '', texts: raw.texts === true, greeting: words(raw.greeting, 500),
    teams: teams.length ? teams : d.teams, menu: list(raw.menu).filter((m) => /^[1-9]$/.test(m.key) && ids.has(m.team) && !keys.has(m.key) && keys.add(m.key)).map((m) => ({ key: m.key, team: m.team })).sort((a, b) => a.key.localeCompare(b.key)),
    always: raw.always === true, days: Array.isArray(raw.days) ? [...new Set<number>(raw.days.filter((x: unknown) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 6))].sort() : d.days,
    opens: TIME.test(raw.opens) ? raw.opens : d.opens, closes: TIME.test(raw.closes) ? raw.closes : d.closes, holidays: Array.isArray(raw.holidays) ? raw.holidays.filter((x: unknown) => typeof x === 'string' && DAY.test(x)).slice(0, 100) : [],
    ring: whole(raw.ring, 10, 60, d.ring), holds: whole(raw.holds, 0, 5, d.holds), voicemail: raw.voicemail !== false, busyWords: words(raw.busyWords, 500) || d.busyWords, closedWords: words(raw.closedWords, 500) || d.closedWords,
    missedText: words(raw.missedText, 480), updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt.slice(0, 40) : '', ...cleanClock(raw),
  };
}

export function planProblems(p: PhonePlan): string[] {
  const out: string[] = [];
  if (!p.number) out.push('Choose the number customers ring.');
  if (!p.teams[0]?.people.length) out.push(`Add at least one person to ${p.teams[0]?.name || 'the first team'}. They get calls when nothing’s pressed.`);
  for (const t of p.teams.slice(1)) if (!t.people.length) out.push(`Nobody’s in ${t.name}.`);
  if (p.number && p.teams.some((t) => t.people.some((x) => x.phone === p.number))) out.push('The business’s own number can’t be one of the phones that ring. It would call itself.');
  if (!p.always && (!p.days.length || p.opens >= p.closes)) out.push('Choose the days you’re open, and a closing time after the opening time.');
  if (p.missedText && !p.texts) out.push('That number can’t send texts, so take out the text for missed calls.');
  return out;
}

export function isOpenAt(p: PhonePlan, now: number): boolean {
  if (p.always) return true;
  // Year first, on the business's own clock: 2026-12-29 09:00:00.
  const [day, time] = new Date(now).toLocaleString('sv-SE', { timeZone: zoneOf(p) }).split(' ');
  return p.days.includes(new Date(`${day}T12:00:00Z`).getUTCDay()) && !p.holidays.includes(day) && time.slice(0, 5) >= p.opens && time.slice(0, 5) < p.closes;
}

/** Numbers that cost a lot to ring, or that nobody's customer has. A stolen key mustn't be able to run up a bill on them. */
export function costlyNumber(phone: string): boolean {
  return !E164.test(phone) || /^\+44(9|70|76|84|87|118)/.test(phone) || /^\+1(900|976)/.test(phone) || /^\+61(19|1[39]00)/.test(phone) || /^\+64900/.test(phone) || /^\+(87[08]|88[1238])/.test(phone);
}
/** Worth trying to text: a UK mobile, or a number in the same country as ours where you can't tell by looking. */
export function canText(phone: string, ours: string): boolean {
  if (costlyNumber(phone)) return false;
  if (phone.startsWith('+44')) return /^\+447[1-9]/.test(phone);
  return phone.startsWith('+1') ? ours.startsWith('+1') : phone.slice(0, 3) === ours.slice(0, 3);
}

// ------------------------------------------------------------ what callers hear

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** The reading voices don't come in every accent. */
export const voiceFor = (p: Clock) => ({ 'en-IE': 'en-GB', 'en-NZ': 'en-AU', 'en-CA': 'en-US' })[countryInfo(p.country ?? 'GB').locale] ?? countryInfo(p.country ?? 'GB').locale;
export const say = (p: Clock, text: string) => (text ? `<Say language="${voiceFor(p)}">${xml(text)}</Say>` : '');
export const twiml = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
export const go = (to: string) => `<Redirect method="POST">${xml(to)}</Redirect>`;
export const gather = (to: string, seconds: number, inner: string) => `<Gather input="dtmf" numDigits="1" timeout="${seconds}" action="${xml(to)}" method="POST">${inner}</Gather>`;

export const menuWords = (p: PhonePlan) => p.menu.map((m) => `For ${p.teams.find((t) => t.id === m.team)?.name}, press ${m.key}.`).join(' ');
export function ringPhones(p: PhonePlan, phones: PhonePerson[], after: string, ask: (x: PhonePerson) => string): string {
  return `<Dial timeout="${p.ring}" action="${xml(after)}" method="POST" answerOnBridge="true">${phones.map((x) => `<Number url="${xml(ask(x))}" method="POST">${x.phone}</Number>`).join('')}</Dial>`;
}
