// packages/storage/src/abTest.ts
//
// Trying two versions of a website form (webForms.ts). The relay shows each to
// about half the visitors and counts openings; Biscuit counts who got in touch.
//
// Like visits.ts it only counts: no cookies and nothing about who saw what. So
// someone who comes back may see the other version, and counts as another opening.

import type { RelayKV } from './edgeWorkerRelay';
import type { Enquiry } from './webFormStore';
import { FORM_ID, FormTest, PublicForm, versionB } from './webForms';

export type Side = 'a' | 'b';
/** Goes with the page and comes back with what they send: which test, and which side of it. */
export const VERSION = /^[0-9a-f]{8}[ab]$/;
export const TEST_ID = /^[0-9a-f]{8}$/;
/** What a visitor sees inside another website, where the heading and reasons aren't shown. */
const inside = (f: PublicForm) => JSON.stringify([f.fields, f.button]);

/** The side to show, for an opening that's been counted. Null when there's nothing to compare. */
export function sideFor(form: PublicForm, embed: boolean, roll = crypto.getRandomValues(new Uint8Array(1))[0]): Side | null {
  if (!form.test || !TEST_ID.test(form.test.id)) return null;
  if (embed && inside(form) === inside(versionB(form))) return null;
  return roll % 2 ? 'b' : 'a';
}

/** The test's own ID, made from both versions. Changing either starts the count again, so results never mix two different pages. */
export async function testId(form: PublicForm): Promise<string> {
  const { title, intro, points, button, fields, colour, marketing } = form;
  const all = new TextEncoder().encode(JSON.stringify([title, intro, points, button, fields, colour, marketing, { ...form.test, id: '' }]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', all)).slice(0, 4), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface Openings { form: string; id: string; a: number; b: number }
const TEST_SECONDS = 190 * 86_400;
export const countSide = (kv: { bump(key: string, ttl: number): Promise<number> }, form: string, id: string, side: Side) => kv.bump(`ab:${form}:${id}:${side}`, TEST_SECONDS);

export async function allOpenings(kv: RelayKV): Promise<Openings[]> {
  const out = new Map<string, Openings>();
  let cursor: string | undefined;
  do {
    const page = await kv.list({ prefix: 'ab:', limit: 1000, cursor });
    for (const { name } of page.keys) {
      const [, form, id, side] = name.split(':'), key = `${form}:${id}`;
      const t = out.get(key) ?? { form, id, a: 0, b: 0 };
      t[side as Side] = Number(await kv.get(name)) || 0;
      out.set(key, t);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return [...out.values()];
}

export const cleanOpenings = (raw: unknown): Openings[] => (Array.isArray(raw) ? raw : [])
  .filter((t: any) => FORM_ID.test(String(t?.form)) && TEST_ID.test(String(t.id)) && [t.a, t.b].every((n) => Number.isSafeInteger(n) && n >= 0))
  .map((t: any) => ({ form: t.form, id: t.id, a: t.a, b: t.b }));

// ---------------------------------------------------------------- which is better

export interface SideResult { opened: number; enquiries: number; /** Enquiries for every hundred openings. */ rate: number }
export interface TestResult { a: SideResult; b: SideResult; verdict: 'early' | 'a' | 'b' | 'close' | 'same'; /** About how many more openings would settle it, if the gap stays as it is. */ more?: number }

export const ENOUGH_EACH = 100, ENOUGH_ENQUIRIES = 20;
/**
 * How far apart they have to be before one is called better. People look every
 * day and stop when they like what they see, and the usual 1.96 would then call
 * a winner between two identical pages about 1 time in 4. Simulated checking
 * every 40 openings up to 6,000, 3 brings that down to about 3 in 100.
 */
const SURE = 3;
/** Past this many openings, a gap that still isn't clear isn't worth waiting for. */
const LONG_ENOUGH = 6000;

export function testResult(o: Pick<Openings, 'a' | 'b'> | undefined, form: string, id: string, enquiries: Pick<Enquiry, 'id' | 'formId' | 'version' | 'status' | 'contactId'>[]): TestResult {
  const side = (s: Side): SideResult => {
    // One person writing twice is one person won over.
    const who = new Set(enquiries.filter((e) => e.formId === form && e.version === id + s && e.status !== 'spam').map((e) => e.contactId ?? e.id));
    const opened = Math.max(o?.[s] ?? 0, who.size);
    return { opened, enquiries: who.size, rate: opened ? Math.round((who.size / opened) * 1000) / 10 : 0 };
  };
  const a = side('a'), b = side('b'), n = a.opened + b.opened, got = a.enquiries + b.enquiries;
  if (a.opened < ENOUGH_EACH || b.opened < ENOUGH_EACH || got < ENOUGH_ENQUIRIES) return { a, b, verdict: 'early' };
  const pa = a.enquiries / a.opened, pb = b.enquiries / b.opened, p = got / n;
  const z = p < 1 ? (pb - pa) / Math.sqrt(p * (1 - p) * (1 / a.opened + 1 / b.opened)) : 0;
  if (Math.abs(z) >= SURE) return { a, b, verdict: z > 0 ? 'b' : 'a' };
  if (n >= LONG_ENOUGH) return { a, b, verdict: 'same' };
  const need = pa === pb ? Infinity : (2 * (SURE + 0.84) ** 2 * (pa * (1 - pa) + pb * (1 - pb))) / (pb - pa) ** 2;
  return { a, b, verdict: 'close', ...(need - n > 0 && need <= LONG_ENOUGH ? { more: Math.max(50, Math.ceil((need - n) / 50) * 50) } : {}) };
}

/** A form with one side kept and the test over. */
export function keepSide<T extends PublicForm>(form: T, side: Side): T {
  const { title, intro, points, button, fields } = side === 'b' ? versionB(form) : form;
  return { ...form, title, intro, points, button, fields, test: undefined };
}

export const newTest = (f: PublicForm): FormTest => ({ id: '', title: f.title, intro: f.intro, points: [...f.points], button: f.button, hide: [] });
