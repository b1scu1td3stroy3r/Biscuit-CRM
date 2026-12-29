// packages/storage/src/sync/whoChanged.ts
//
// Whose changes to the business's bank details, approval rules, VAT number, tax rates
// and department tools this
// computer goes by. Roles are only checked on the screen of whoever makes a change,
// and anyone who can write to the shared folder can write anything, under any name.
// So what counts is the account the storage says wrote it (or on a folder or your
// own server, the computer whose key signed it):
//
//   - This person's own changes count, and so do those of whoever set it first.
//   - Anyone else's wait, with a notice, and what was there before is used.
//   - A director or Finance can accept one. That says it again in their own name, so
//     everybody who goes by them gets it without being asked.
//   - Anybody can accept one for their own computer, and goes by that person from
//     then on. That's for when whoever set it first has left.
//
// Two versions of these are never put together and saved by themselves. That would
// put one person's change in another's name. They're only read together.
//
// Everything else in the same records, such as the address, still goes straight to
// everyone.

import { approvalWords, taxWords, toolWords } from './whoChangedWords';
import { tidyTools } from './departmentToolsSync';
import { mergeRates, readRates } from './taxRateSync';
import { DETAIL_LABELS, mergeDetails } from './businessDetailsSync';
import { latestSetup } from './businessSetupSync';
import { latestVatNumber } from './vatNumberSync';
import { normaliseStructure } from '../businessStructure';
import type { DetailKey } from '../invoiceSettings';
import type { SyncEngine } from './engine';

type Data = Record<string, any>;
export type GuardedKind = 'businessDetails' | 'businessSetup' | 'vatNumber' | 'taxRates' | 'departmentTools';
export interface Change { what: string; from: string; to: string }
/** `by` is the account or key, never a typed name. */
export interface Asked { kind: GuardedKind; by: string; version: string; changes: Change[] }
/** What this computer goes by, kept between syncs: whose word counts, and what they last said. */
export interface Believed { who: string[]; data: Data | null }
export interface View { /** What to use. Null if there's nothing to go by. */ data: Data | null; now?: Believed; asks: Asked[] }

/** The footer too: it's printed on every invoice, so it can say where to pay. */
const BANK: DetailKey[] = ['bankName', 'sortCode', 'accountNumber', 'iban', 'bic', 'footer'];
const RULES = ['rules', 'leave', 'twoForPayments'] as const;

interface Guard {
  id: string;
  /** The newest of each thing in them. */
  merge(all: Data[]): Data;
  /** `all`, with what's guarded as it is in `ours`. */
  keep(all: Data, ours: Data | null): Data | null;
  /** What's guarded, in words. */
  says(d: Data | null): Map<string, string>;
  /** Later than anything it settles, so older copies of Biscuit take it too. `about`: only these, so what else is waiting still does. */
  again(d: Data, others: Data[], by: string, about: Set<string>): Data;
}
const after = (times: unknown[]) => new Date(Math.max(Date.now(), ...times.map((t) => { const n = Date.parse(String(t ?? '')); return Number.isNaN(n) || n > Date.now() + 366 * 864e5 ? 0 : n + 1; }))).toISOString();

const GUARDS: Record<GuardedKind, Guard> = {
  businessDetails: {
    id: 'business-details',
    merge: (all) => mergeDetails(all),
    keep(all, ours) {
      const values = { ...all.values }, at = { ...all.at };
      for (const k of BANK) { delete values[k]; delete at[k]; if (typeof ours?.at?.[k] === 'string') { values[k] = ours.values?.[k]; at[k] = ours.at[k]; } }
      return { ...all, values, at };
    },
    says: (d) => new Map(BANK.flatMap((k) => (typeof d?.at?.[k] === 'string' ? [[DETAIL_LABELS[k], String(d.values?.[k] ?? '').trim()] as [string, string]] : []))),
    again: (d, others, by, about) => ({ ...d, by, at: { ...d.at, ...Object.fromEntries(BANK.filter((k) => about.has(DETAIL_LABELS[k]) && typeof d.at?.[k] === 'string').map((k) => [k, after([d, ...others].map((x) => x.at?.[k]))])) } }),
  },
  businessSetup: {
    id: 'business-setup',
    merge: (all) => latestSetup(all),
    keep: (all, ours) => ({ ...all, setup: { ...all.setup, ...Object.fromEntries(RULES.map((k) => [k, ours?.setup?.[k]])) } }),
    says: (d) => (d ? approvalWords(normaliseStructure(d.setup)) : new Map()),
    again: (d, others, by) => ({ ...d, by, at: after([d, ...others].map((x) => x.at)) }),
  },
  vatNumber: {
    id: 'business-vat-number',
    merge: (all) => latestVatNumber(all),
    keep: (_all, ours) => ours,
    says: (d) => new Map(d ? [['VAT number', String(d.number ?? '').trim()]] : []),
    again: (d, others, by) => ({ ...d, by, at: after([d, ...others].map((x) => x.at)) }),
  },
  taxRates: {
    id: 'business-tax-rates',
    merge: (all) => mergeRates(all),
    keep: (_all, ours) => ours,
    says: (d) => (d ? taxWords(readRates(d)) : new Map()),
    again(d, others, by, about) {
      const r = readRates(d), them = others.map(readRates), at = { ...r.at };
      for (const x of r.list) if ([...taxWords({ list: [x], usual: null }).keys()].some((w) => w !== 'usual tax rate' && about.has(w))) at[x.code] = after([r, ...them].map((o) => o.at[x.code]));
      return { ...r, at, by, usualAt: about.has('usual tax rate') ? after([r, ...them].map((o) => o.usualAt)) : r.usualAt };
    },
  },
  departmentTools: {
    id: 'department-tools',
    merge: (all) => latestSetup(all),
    keep: (_all, ours) => ours,
    says: (d) => toolWords(tidyTools(d?.tools)),
    again: (d, others, by) => ({ ...d, by, at: after([d, ...others].map((x) => x.at)) }),
  },
};
/** What this looked after first. A copy of Biscuit from then has never asked about the rest. */
const FIRST: readonly GuardedKind[] = ['businessDetails', 'businessSetup', 'vatNumber'];
export const isGuarded = (kind: string): kind is GuardedKind => Object.hasOwn(GUARDS, kind);

const low = (s: string) => s.trim().toLowerCase();
const known = (a: string) => !!a && a !== 'unknown';

function heads(engine: SyncEngine, spaceId: string, kind: GuardedKind) {
  const r = engine.get(GUARDS[kind].id);
  if (!r || r.spaceId !== spaceId || r.entityType !== kind) return [];
  return [r, ...r.conflicts].filter((v) => !v.deleted).map((v) => whose(engine, spaceId, v));
}
const whose = (engine: SyncEngine, spaceId: string, v: { version: string; data: Record<string, unknown> }) => ({ version: v.version, data: v.data as Data, by: low(engine.authorOf({ spaceId, version: v.version })), mine: v.version.slice(23) === engine.deviceId });
/** What each computer last said, even if somebody has since changed something else in it. */
const said = (engine: SyncEngine, spaceId: string, kind: GuardedKind) => engine.said(GUARDS[kind].id).map((v) => whose(engine, spaceId, v));

const differs = (from: Map<string, string>, to: Map<string, string>): Change[] =>
  [...new Set([...from.keys(), ...to.keys()])].filter((k) => (from.get(k) ?? '') !== (to.get(k) ?? '')).map((what) => ({ what, from: from.get(what) ?? '', to: to.get(what) ?? '' }));

export function believe(engine: SyncEngine, spaceId: string, kind: GuardedKind, was: Believed | undefined): View {
  const g = GUARDS[kind], all = heads(engine, spaceId, kind);
  if (!all.length) return { data: null, now: was, asks: [] };
  const me = low(engine.authorOf({ spaceId, version: null }));
  const who = was?.who ?? setFirst(engine, kind);
  const counts = (h: (typeof all)[number]) => h.mine || (known(h.by) && (h.by === me || who.includes(h.by)));
  const kept = was?.data ?? null, theirs = [...all, ...said(engine, spaceId, kind)].filter(counts).map((h) => h.data);
  const ours = kept || theirs.length ? g.merge([...(kept ? [kept] : []), ...theirs]) : null;
  const asks = all.filter((h) => !counts(h)).flatMap((h): Asked[] => {
    const changes = differs(g.says(ours), g.says(ours ? g.merge([ours, h.data]) : h.data));
    return changes.length ? [{ kind, by: h.by, version: h.version, changes }] : [];
  });
  return { data: g.keep(g.merge([...(ours ? [ours] : []), ...all.map((h) => h.data)]), ours), now: who.length || ours ? { who, data: ours } : undefined, asks };
}

const setFirst = (engine: SyncEngine, kind: GuardedKind) => { const first = low(engine.firstAuthor(GUARDS[kind].id)); return known(first) ? [first] : []; };

export const ALL_GUARDED = Object.keys(GUARDS) as GuardedKind[];
/**
 * For a computer that was following the team before this was here: what it had, whoever
 * said it. Only once for each kind (`asked`), and before anything new arrives, or a
 * change that's waiting would count as already used.
 */
export function alreadyUsed(engine: SyncEngine, spaceId: string, asked: readonly GuardedKind[] | undefined, was: Partial<Record<GuardedKind, Believed>> | undefined): Partial<Record<GuardedKind, Believed>> {
  const before = asked ?? (was ? FIRST : []);
  return { ...was, ...Object.fromEntries(ALL_GUARDED.filter((k) => !before.includes(k)).flatMap((kind) => {
    const all = heads(engine, spaceId, kind);
    return all.length ? [[kind, { who: setFirst(engine, kind), data: GUARDS[kind].merge(all.map((h) => h.data)) }]] : [];
  })) };
}

/** Saves this person's own change. Anyone's that's waiting still waits. */
export function saveOver(engine: SyncEngine, spaceId: string, kind: GuardedKind, view: View | undefined, data: Data): void {
  const waiting = new Set(view?.asks.map((a) => a.version)), rest = heads(engine, spaceId, kind).filter((h) => !waiting.has(h.version)).map((h) => h.version);
  engine.put(spaceId, kind, GUARDS[kind].id, data, { resolves: rest, ...(waiting.size ? { basedOn: rest[0] ?? 'nothing' } : {}) });
}

/**
 * A person's answer to a change that's waiting. `speaks`: they're someone whose
 * job this is, so it's said again in their name. Returns what to go by from now on.
 */
export function answer(engine: SyncEngine, spaceId: string, kind: GuardedKind, view: View, version: string, yes: boolean, speaks: boolean, by: string): Believed | undefined {
  const g = GUARDS[kind], ask = view.asks.find((a) => a.version === version), all = heads(engine, spaceId, kind), it = all.find((h) => h.version === version);
  if (!ask || !it) throw new Error('This has changed since you opened it. Look at it again.');
  const ours = view.now?.data ?? null, next = yes ? (ours ? g.merge([ours, it.data]) : it.data) : ours;
  if (!speaks) {
    if (!yes) throw new Error('Only Finance or a director can turn this down for everyone.');
    return { who: [...new Set([...(view.now?.who ?? []), ...(known(it.by) ? [it.by] : [])])], data: next };
  }
  if (!next) throw new Error('There’s nothing from before to go back to. Put the right details in, and they’ll be used instead.');
  const waiting = new Set(view.asks.map((a) => a.version));
  const data = g.again(g.keep(g.merge([...(view.data ? [view.data] : []), it.data]), next)!, all.map((h) => h.data), by, new Set(ask.changes.map((c) => c.what)));
  engine.put(spaceId, kind, g.id, data, { basedOn: version, resolves: all.map((h) => h.version).filter((v) => v === version || !waiting.has(v)) });
  return { who: view.now?.who ?? [], data };
}

