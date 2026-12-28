// packages/storage/src/leadScoring.ts
//
// How a business scores its own leads: the points Biscuit gives for each thing
// (leadScore.ts), and rules of its own about its own fields. Saved with the
// business set-up, so everyone sees the same score. Hot isn't in here: that means
// someone has said they'll order, which no number of points can tell. Rules only.

import { OwnField, OwnTest, OwnValues, OWN_OPS, ownValue, showOwn, testHolds, testProblem } from './ownFields';
import { Book, dayOf, withWorked, workedFields } from './workedOut';

export const POINTS = {
  spoke: [20, 'You spoke to them in the last 30 days'], rang: [15, 'They rang you in the last 30 days'], noAnswer: [-15, 'Three calls or more without getting through'],
  openQuote: [25, 'They have a quote to answer'], ranOut: [-10, 'A quote ran out without an answer'], declined: [-20, 'They turned down a quote'], lapsed: [15, 'They said they’d order over 30 days ago, and haven’t'],
  bought: [15, 'They’ve bought before'], referral: [15, 'Someone recommended you'], website: [10, 'They came through your website'], event: [10, 'You met them at an event'], dealValue: [5, 'They have a deal value'],
  isNew: [10, 'Added in the last week'], quiet30: [-15, 'Nothing for more than 30 days'], quiet90: [-25, 'Nothing for more than 90 days'], noContact: [-20, 'No email or phone number'], optedOut: [-5, 'Unsubscribed from marketing'],
} as const satisfies Record<string, readonly [number, string]>;
export type PointKey = keyof typeof POINTS;
export const START = 25, WARM = 35, MOST_RULES = 30;
/** As far as one field's own number can move a score. */
export const MOST_ADDED = 50;

/** Points if something's true of a field, or a number field's own value as points. */
export type ScoreRule = { id: string; test: OwnTest; points: number } | { id: string; add: string };
export interface LeadScoring { start?: number; warm?: number; /** Only the ones that have been changed. */ points?: Partial<Record<PointKey, number>>; rules?: ScoreRule[] }
/** The scoring, with the fields it asks about: customers' ones that aren't locked. */
export interface ScoreBook extends Book { scoring?: LeadScoring }

const whole = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** From a backup or a colleague's computer, so it can hold anything. */
export function cleanScoring(raw: any): LeadScoring | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const points: LeadScoring['points'] = {}, rules: ScoreRule[] = [], seen = new Set<string>();
  for (const k of Object.keys(POINTS) as PointKey[]) if (raw.points && typeof raw.points === 'object' && Object.hasOwn(raw.points, k) && whole(raw.points[k], -100, 100) && raw.points[k] !== POINTS[k][0]) points[k] = raw.points[k];
  for (const r of Array.isArray(raw.rules) ? raw.rules : []) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id || r.id.length > 40 || seen.has(r.id) || rules.length >= MOST_RULES) continue;
    if (typeof r.add === 'string') { seen.add(r.id); rules.push({ id: r.id, add: r.add.slice(0, 40) }); continue; }
    const t = r.test;
    if (!t || typeof t !== 'object' || typeof t.field !== 'string' || !Object.values(OWN_OPS).flat().includes(t.op) || typeof t.is !== 'boolean' || typeof r.points !== 'number') continue;
    seen.add(r.id);
    rules.push({ id: r.id, points: r.points, test: { field: t.field.slice(0, 40), op: t.op, is: t.is, ...(typeof t.value === 'number' || typeof t.value === 'string' ? { value: typeof t.value === 'string' ? t.value.slice(0, 80) : t.value } : {}) } });
  }
  const out: LeadScoring = { ...(whole(raw.start, 0, 90) && raw.start !== START ? { start: raw.start } : {}), ...(whole(raw.warm, 1, 90) && raw.warm !== WARM ? { warm: raw.warm } : {}), ...(Object.keys(points).length ? { points } : {}), ...(rules.length ? { rules } : {}) };
  return Object.keys(out).length ? out : undefined;
}

/** What a rule can ask about. */
export const scoreFields = (b: Book): OwnField[] => [...b.own.filter((f) => f.on === 'customer' && !f.off), ...workedFields(b.worked, 'customer')];
export const isNumber = (f: OwnField) => f.type === 'number' || f.type === 'money';

export function scoreRuleProblem(r: ScoreRule, fields: OwnField[]): string | null {
  if ('add' in r) { const f = fields.find((x) => x.id === r.add); return !f ? 'This uses a field that’s been taken away or locked. Choose another, or remove the rule.' : isNumber(f) ? null : 'Only a number can be added to the score.'; }
  return testProblem(r.test, fields) ?? (whole(r.points, -100, 100) && r.points !== 0 ? null : 'Give a whole number of points from -100 to 100, but not 0.');
}
export function scoringProblem(s: LeadScoring, b: Book): string | null {
  const fields = scoreFields(b);
  if (s.start !== undefined && !whole(s.start, 0, 90)) return 'Scoring leads: everyone starts on a whole number from 0 to 90.';
  if (s.warm !== undefined && !whole(s.warm, 1, 90)) return 'Scoring leads: warm starts at a whole number from 1 to 90.';
  if (Object.values(s.points ?? {}).some((p) => !whole(p, -100, 100))) return 'Scoring leads: points are whole numbers from -100 to 100.';
  for (const r of s.rules ?? []) { const wrong = scoreRuleProblem(r, fields); if (wrong) return `Scoring leads: ${wrong}`; }
  return null;
}

/** The points from the business's own rules. One that can't be used gives none. */
export function ownPoints(contact: Record<string, any>, b: ScoreBook | undefined, now: number): { points: number; text: string }[] {
  if (!b?.scoring?.rules?.length) return [];
  const fields = scoreFields(b), values: OwnValues = withWorked('customer', contact, b, dayOf(now));
  return b.scoring.rules.flatMap((r) => {
    if (scoreRuleProblem(r, fields)) return [];
    const f = fields.find((x) => x.id === ('add' in r ? r.add : r.test.field))!, says = showOwn(f, values), text = says ? `${f.label.trim()}: ${says.length > 60 ? `${says.slice(0, 60)}…` : says}` : f.type === 'tick' ? `${f.label.trim()}: No` : `${f.label.trim()} is empty`;
    if ('add' in r) { const v = ownValue(f, values), points = typeof v === 'number' ? Math.max(-MOST_ADDED, Math.min(MOST_ADDED, Math.round(v))) : 0; return points ? [{ points, text }] : []; }
    return testHolds(r.test, f, values, now) ? [{ points: r.points, text }] : [];
  });
}
