'use client';

// Details only some people can see: on a record, and Management → Who can see
// what. Rules in packages/storage/src/locks.ts, saving in lockStore.ts.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { EyeOff, Lock as LockIcon, Plus, Users } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { acceptClaim, addToGroup, detailName, groupStanding, ignoreClaim, loadLockView, lockDetail, lockedOn, LockView, makeGroup, membersOf, ownerName, saveLocked, Seen, takeOutOfGroup, unlockDetail } from '../packages/storage/src/lockStore';
import { COST, Detail, fieldOf, Lock, MAX_NOTE, NOTE, ownDetail } from '../packages/storage/src/locks';
import { confirmComputer } from '../packages/storage/src/messageStore';
import { cantRead, OWN_ON, OwnField, OwnOn, readOwn, showOwn } from '../packages/storage/src/ownFields';
import { runTeamSyncNow, syncSoon } from '../packages/storage/src/sync/teamSync';
import { findRef } from '../packages/storage/src/workBoardStore';
import { draftsOf, OwnInputs } from './OwnFields';
import { WhoCanChange } from './KeptDetails';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const quiet = `${btn} border border-slate-700 text-slate-300`;
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-amber-400 focus:outline-hidden';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

type Item = Seen & { field?: OwnField };
const label = (i: Item) => i.field?.label ?? 'Private note';
const say = (i: Item, v: unknown) => (v === null || v === undefined ? '' : i.field ? showOwn(i.field, { [i.field.id]: v }) : String(v));

/** A record's locked details. Nothing at all if none are locked. */
export function LockedDetails({ on, id }: { on: OwnOn; id: number | string }) {
  const [items, setItems] = useState<Item[]>([]);
  useEffect(() => { setItems([]); const s = liveQuery(() => lockedOn(on, id)).subscribe({ next: setItems, error: () => setItems([]) }); return () => s.unsubscribe(); }, [on, id]);
  if (!items.length) return null;
  return (
    <section aria-label="Details only some people can see" className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
      <h3 className="flex items-center gap-1.5 text-xs font-bold text-slate-100"><LockIcon className="h-3.5 w-3.5 text-amber-300" /> Only some people can see these</h3>
      {items.map((i) => <One key={`${id}|${i.lock.detail}`} i={i} on={on} id={id} />)}
    </section>
  );
}

function One({ i, on, id }: { i: Item; on: OwnOn; id: number | string }) {
  const [draft, setDraft] = useState<string | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const now = say(i, i.value?.v), start = () => { setError(''); setDraft(i.field ? draftsOf([i.field], { [i.field.id]: i.value?.v })[i.field.id] : now); };
  const save = async (v: any) => {
    setBusy(true); setError('');
    try { await saveLocked(on, id, i.lock.detail, v ?? undefined); setDraft(null); syncSoon(); } catch (e) { setError(why(e)); }
    setBusy(false);
  };
  const send = () => {
    if (!i.field) return save(draft);
    const v = readOwn(i.field, draft ?? '');
    return v === null ? setError(cantRead(i.field)) : save(v);
  };
  return (
    <div className="space-y-1.5 border-t border-slate-800 pt-2 text-xs first-of-type:border-0 first-of-type:pt-0">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] text-slate-400">{label(i)}</span>
        {i.sight === 'in' && draft === null && <button onClick={start} aria-label={`Change ${label(i)}`} className={quiet}>Change</button>}
      </div>
      {i.sight === 'out' ? <p className="flex items-center gap-1.5 text-slate-300"><EyeOff className="h-3.5 w-3.5 text-slate-500" /> Hidden from you. Ask {i.ask}.</p>
        : draft === null ? <p className="whitespace-pre-line break-words text-slate-200">{now || (i.field?.type === 'tick' ? 'No' : 'Empty')}</p>
        : <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="space-y-2">
            {i.field ? <OwnInputs fields={[i.field]} drafts={{ [i.field.id]: draft }} onChange={(d) => setDraft(d[i.field!.id])} />
              : <textarea aria-label="Private note" rows={4} maxLength={MAX_NOTE} className={input} value={draft} onChange={(e) => setDraft(e.target.value)} />}
            <div className="flex gap-2"><button disabled={busy} className={`${btn} bg-emerald-500 text-slate-950`}>Save</button><button type="button" onClick={() => setDraft(null)} className={quiet}>Cancel</button></div>
          </form>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {i.sight === 'in' && <p className="flex items-start gap-1 text-[11px] text-slate-500"><LockIcon className="mt-0.5 h-3 w-3 shrink-0" /> {i.who.length > 1 ? `Seen by ${list(i.who)}.` : 'Only you can see this.'}</p>}
      {i.sight === 'copy' && <p className="text-[11px] text-amber-200">This copy is from a backup, and may be out of date. This computer isn’t in the group. Ask {i.ask}.</p>}
      {i.sight === 'in' && i.other && <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-amber-100">
        <p>{i.other.by} changed this at the same time, to: <b className="whitespace-pre-line">{say(i, i.other.v) || 'empty'}</b></p>
        <div className="flex flex-wrap gap-2"><button disabled={busy} className={`${btn} bg-amber-500 text-slate-950`} onClick={() => save(i.other!.v)}>Use {i.other.by}’s</button><button disabled={busy} className={quiet} onClick={() => save(i.value?.v)}>Keep what’s here</button></div>
      </div>}
      {i.claims.map((c) => <Claim key={`${c.owner}${c.cid}`} c={c} name={label(i)} now={i.ask} />)}
    </div>
  );
}

function Claim({ c, name, now }: { c: Lock; name: string; now: string }) {
  const [error, setError] = useState('');
  const go = (f: () => Promise<void>) => async () => { try { await f(); void runTeamSyncNow(); } catch (e) { setError(why(e)); } };
  return (
    <div className="space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-100">
      <p><b className="break-all">{c.owner}</b>{c.name ? ` (calling themselves ${c.name})` : ''} says “{name}” now belongs to a group of theirs. At the moment it’s {now}’s. Only say yes if you’ve checked with them: if you’re not in the new group, you won’t be able to see it any more.</p>
      <div className="flex flex-wrap gap-2"><button className={`${btn} bg-amber-500 text-slate-950`} onClick={go(() => acceptClaim(c))}>Yes, follow them</button><button className={quiet} onClick={go(() => ignoreClaim(c))}>No, leave it</button></div>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}

// ------------------------------------------------------------- Management

export function WhoCanSee() {
  const [v, setV] = useState<LockView | null>(null), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { const s = liveQuery(loadLockView).subscribe({ next: setV, error: (e) => setMsg({ ok: false, text: why(e) }) }); return () => s.unsubscribe(); }, []);
  const act = async (f: () => Promise<unknown>, done: string) => {
    setBusy(true); setMsg(null);
    try { await f(); setMsg({ ok: true, text: done }); const r = await runTeamSyncNow(); if (r && Object.keys(r.report.errors).length) setMsg({ ok: false, text: `${done} It hasn’t reached your team yet. Biscuit CRM will keep trying.` }); } catch (e) { setMsg({ ok: false, text: why(e) }); }
    setBusy(false);
  };
  if (!v) return <p className="text-xs text-slate-400">Loading…</p>;
  const groups = v.groups.filter((g) => !g.removed), mine = groups.filter((g) => g.owner === v.account);
  return (
    <div className="space-y-4">
      <section className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-300">
        <h3 className="font-bold text-slate-100">Who can see what</h3>
        <p>Make a group, then choose details that only its people can see or change, or make an app just for them. They’re encrypted before they leave this computer, so nobody else in your team can read them, even in the shared folder.</p>
        <ul className="list-disc space-y-1 pl-4 text-slate-400">
          <li>Anything your team has already shared stays in the shared folder, and in people’s backups. Locking only covers what’s written from now on.</li>
          <li>Whoever makes a group is in charge of it. The MD isn’t let in unless they’re added.</li>
          <li>Put at least two people in each. The keys are only in your browsers, so if everyone in a group loses theirs, only a backup has the details.</li>
          <li>If someone asks what you hold about them, locked details count too.</li>
        </ul>
        {!v.account && <p className="text-amber-200">This needs team sync (More → Share with your team), and its first sync to have finished.</p>}
        {!v.me && <p className="text-amber-200">Add yourself to the team list first.</p>}
      </section>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {!!v.behind?.list.length && <section className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100">
        <p>You can’t lock anything yet. These computers were used in the last 30 days and aren’t up to date. An older version could share a locked detail again, so open Biscuit CRM on each one and let it sync.</p>
        <ul className="list-disc pl-4">{v.behind.list.map((b, n) => <li key={n}>{b.who.includes('@') ? b.who : b.who ? 'A computer on your folder or server' : 'Someone’s computer'}, last used {new Date(b.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}</li>)}</ul>
      </section>}
      {v.claims.map((c) => <Claim key={`${c.owner}${c.cid}${c.detail}`} c={c} name={detailName(c.detail, v.fields)} now={ownerName(v.locks.find((l) => l.detail === c.detail)!, v.people)} />)}
      {groups.map((g) => <Group key={g.id} g={g} v={v} busy={busy} act={act} />)}
      {!!v.account && v.me && <NewGroup v={v} busy={busy} act={act} />}
      <Locked v={v} mine={mine} busy={busy} act={act} />
      <WhoCanChange v={v} mine={mine} busy={busy} act={act} />
    </div>
  );
}
type Act = (f: () => Promise<unknown>, done: string) => Promise<void>;

function NewGroup({ v, busy, act }: { v: LockView; busy: boolean; act: Act }) {
  const [name, setName] = useState(''), [who, setWho] = useState<number[]>([]);
  const others = v.people.filter((p) => p.status !== 'Dormant' && p.id !== v.me!.id).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <form className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-300" onSubmit={(e) => { e.preventDefault(); void act(async () => { await makeGroup(name, others.filter((p) => who.includes(p.id!))); setName(''); setWho([]); }, 'Group made. Now choose what it covers below, or make a private app for it under Apps and boards.'); }}>
      <h3 className="flex items-center gap-1.5 font-bold text-slate-100"><Plus className="h-3.5 w-3.5" /> New group</h3>
      <label className="block space-y-1">Name<input className={input} maxLength={80} placeholder="Directors" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <fieldset className="space-y-1"><legend>People, besides you</legend>{!others.length && <p className="text-slate-400">There’s nobody else on your team list yet.</p>}{others.map((p) => <label key={p.id} className="flex min-h-6 items-center gap-2"><input type="checkbox" checked={who.includes(p.id!)} onChange={(e) => setWho(e.target.checked ? [...who, p.id!] : who.filter((x) => x !== p.id))} /> {p.name} <span className="text-slate-500">{p.email}</span></label>)}</fieldset>
      <button disabled={busy || !name.trim()} className={`${btn} bg-emerald-500 text-slate-950`}>Make the group</button>
    </form>
  );
}

function Group({ g, v, busy, act }: { g: LockView['groups'][number]; v: LockView; busy: boolean; act: Act }) {
  const own = g.owner === v.account, accounts = v.account.includes('@'), covers = v.locks.filter((l) => l.owner === g.owner && l.cid === g.channelId);
  const free = v.people.filter((p) => p.status !== 'Dormant' && !g.members.some((m) => findRef([p], m)));
  return (
    <section aria-label={`Group: ${g.name}`} className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-300">
      <h3 className="flex flex-wrap items-center gap-1.5 font-bold text-slate-100"><Users className="h-3.5 w-3.5" /> {g.name} <span className="font-normal text-slate-400">made by {own ? 'you' : ownerName({ owner: g.owner, name: g.members[0]?.name ?? '' }, v.people)}{accounts ? ` (${g.owner})` : ''}</span></h3>
      <p className="break-words">{covers.length || v.apps[g.id] ? `Covers: ${[...covers.map((l) => detailName(l.detail, v.fields)), ...(v.apps[g.id] ?? []).map((n) => `the app ${n}`)].join(', ')}.` : 'Doesn’t cover anything yet.'}</p>
      {g.members.length < 2 && <p className="text-amber-200">There’s only one person in this group. If that computer is lost, only their backup has the details.</p>}
      <ul className="space-y-1.5">{groupStanding(v, g).map(({ member: m, ready, waiting }) => {
        const p = findRef(v.people, m), me = !!v.me && !!findRef([v.me], m), name = p?.name ?? m.name;
        return (
          <li key={m.id} className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span><b className="text-slate-100">{name}{me ? ' (you)' : ''}</b> <span className="text-slate-400">{m.account ?? ''}{me || ready.length ? '' : waiting.length ? ' can’t see anything until you’ve checked their code' : ' hasn’t opened this version of Biscuit CRM yet. They’ll be let in once they have'}</span>{(!p || p.status === 'Dormant') && <span className="font-semibold text-rose-300"> has left the team</span>}</span>
              {own && !me && <button disabled={busy} className="font-semibold text-rose-300 hover:underline" onClick={() => { if (confirm(`Take ${name} out of ${g.name}? Biscuit CRM removes what it covers from their computer and they get nothing new. They could have copied what they’ve already seen.`)) void act(() => takeOutOfGroup(g.id, m), `${name} is out.`); }}>Take out</button>}
            </div>
            {own && !me && waiting.map((c) => <div key={c.fp} className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-amber-100">
              {accounts ? <p>A computer on <b>{c.account}</b> says it’s {name}’s, but you added them as {m.account ?? 'someone without an email'}. Only let it in if you’ve checked with them.</p> : <p>Ring {name} or ask in person: does their computer show <b className="font-mono">{c.code}</b>? They’ll find it in Messages, under New channel or message.</p>}
              {!(accounts && m.account) && <button disabled={busy} className={`${btn} mt-1.5 bg-amber-500 text-slate-950`} onClick={() => act(() => confirmComputer(c.fp), `${name}’s computer is let in.`)}>It’s the same code</button>}
            </div>)}
          </li>
        );
      })}</ul>
      {own && free.length > 0 && <select aria-label={`Add someone to ${g.name}`} className={input} value="" onChange={(e) => { const p = free.find((x) => String(x.id) === e.target.value); if (p && confirm(`Add ${p.name}${p.email ? ` (${p.email})` : ''} to ${g.name}? They’ll see everything it covers, including what’s there already.`)) void act(() => addToGroup(g.id, p), `${p.name} is in.`); }}><option value="">Add someone…</option>{free.map((p) => <option key={p.id} value={p.id}>{p.name}{p.email ? `, ${p.email}` : ''}</option>)}</select>}
      {!own && <p className="text-slate-500">Only whoever made it can change who’s in it.</p>}
    </section>
  );
}

function Locked({ v, mine, busy, act }: { v: LockView; mine: LockView['groups']; busy: boolean; act: Act }) {
  const all: { d: Detail; name: string }[] = [{ d: COST, name: detailName(COST, v.fields) }, { d: NOTE, name: detailName(NOTE, v.fields) }, ...v.fields.filter((f) => !f.off && f.label.trim()).map((f) => ({ d: ownDetail(f.id), name: `${f.label} (${OWN_ON[f.on].toLowerCase()})` }))];
  const self = v.team?.computers.find((c) => c.account === v.account && !!v.me && !!findRef([v.me], c.person));
  const lock = (d: Detail, name: string, to: string, was?: Lock) => {
    const g = mine.find((x) => x.id === to);
    if (!g) return;
    const see = membersOf(g, v.people), lose = v.people.filter((p) => p.status !== 'Dormant' && !g.members.some((m) => findRef([p], m))).map((p) => p.name);
    const text = [
      d === NOTE && !was ? `Keep a private note on each customer, for ${g.name} only?` : `${was ? 'Move' : 'Lock'} “${name}” ${was ? 'to' : 'for'} ${g.name}?`,
      `Can see it: ${list(see)}.`, lose.length ? `Can’t see it: ${list(lose)}.` : '',
      d === COST ? 'This covers cost prices on stock, quotes, jobs and recipes, and the prices on purchase orders and suppliers’ quotes. People who can’t see them can still start orders and book in deliveries, but can’t price, approve or send an order, or check a supplier’s invoice. More quotes will wait for someone who can see margins.\n\nFinance isn’t covered: bills, bank lines and the accounts still show what each supplier was paid.' : '',
      d === NOTE ? '' : 'What’s been shared already stays in the shared folder and in people’s backups. It isn’t shared again from now on. Changes a colleague makes before their Biscuit CRM hears about this may be lost, so ask everyone to sync first.',
      was && was.owner !== v.account ? `It’s ${ownerName(was, v.people)}’s now, so each colleague will be asked before their Biscuit CRM follows you.` : '',
    ].filter(Boolean).join('\n\n');
    if (confirm(text)) void act(() => lockDetail(d, to), was ? 'Moved.' : d === NOTE ? 'Private notes are on. You’ll find one on each customer.' : 'Locked.');
  };
  return (
    <section aria-label="What’s locked" className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-300">
      <h3 className="flex items-center gap-1.5 font-bold text-slate-100"><LockIcon className="h-3.5 w-3.5" /> What’s locked</h3>
      <p className="text-slate-400">These can be locked: what things cost you, a private note on customers, and your own fields (Business set-up).</p>
      <ul className="divide-y divide-slate-800">{all.map(({ d, name }) => {
        const l = v.locks.find((x) => x.detail === d), group = l && v.groups.find((g) => g.owner === l.owner && g.channelId === l.cid && !g.removed), own = l?.owner === v.account;
        const others = mine.filter((g) => !(l && own && g.channelId === l.cid)), may = !l || !!group || !!v.held[d];
        return (
          <li key={d} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0"><b className="text-slate-100">{name}</b> <span className="break-words text-slate-400">{!l ? (d === NOTE ? 'Not in use' : 'Everyone in your team can see it') : group ? `Only ${group.name}: ${list(membersOf(group, v.people))}` : `Hidden from you. Ask ${ownerName(l, v.people)}`}{l && l.owner.includes('@') ? ` (locked by ${l.owner})` : ''}</span></span>
            <span className="flex flex-wrap gap-2">
              {may && others.length > 0 && <select aria-label={`${l ? 'Move' : 'Lock'} ${name}`} disabled={busy || !!v.behind?.list.length} className={`${input} !w-auto`} value="" onChange={(e) => lock(d, name, e.target.value, l)}><option value="">{l ? 'Move to…' : 'Lock for…'}</option>{others.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}
              {l && own && group && d !== NOTE && <button disabled={busy} className={quiet} onClick={() => { if (confirm(`Unlock “${name}”? Everyone in your team will be able to see what’s in it, on every record.`)) void act(() => unlockDetail(d), 'Unlocked. Everyone can see it.'); }}>Unlock</button>}
            </span>
          </li>
        );
      })}</ul>
      {!mine.length && <p className="text-slate-500">Make a group first.</p>}
      {self && !v.account.includes('@') && <p className="text-slate-400">This computer’s code: <b className="font-mono text-slate-200">{self.code}</b>. It isn’t a secret.</p>}
    </section>
  );
}
