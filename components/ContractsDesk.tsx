'use client';

// Contracts: write one from your own clauses, lock it, sign it on screen or
// keep the signed copy, and be told before one renews.

import React, { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { CalendarClock, ChevronLeft, Download, Lock, Mail, PenLine, Plus, Upload, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { blocks, broken, changes, Clause, cleanContract, cleanLog, Contract, ContractLog, describe, earliestEnd, fill, GAPS, inOrder, keyDates, monthly, money, Per, PER, Side, SIDES, State, Terms } from '../packages/storage/src/contracts';
import { attachSigned, copyContract, deleteContract, giveNotice, lockContract, saveClause, saveContract, signContract, unlockContract, withdrawNotice } from '../packages/storage/src/contractStore';
import { contractEmail, contractFileName, contractPdf, facts } from '../packages/storage/src/contractPdf';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ukDate } from '../packages/storage/src/invoicing';
import { downloadPdf, sendDocument } from '../packages/storage/src/sendDocument';
import { readReceipt } from './ExpensesDesk';
import { SignPad } from './JobsDesk';
import { Asked, AskToSign, ContractAnswers } from './PortalSigning';
import { canOffer } from '../packages/storage/src/portalSigning';
import { homeUnit } from '../packages/storage/src/homeCurrency';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nameOf = (c: Contact) => c.company || c.name;
const TONE: Record<State, string> = { decide: 'text-rose-300', ending: 'text-amber-300', locked: 'text-sky-300', draft: 'text-slate-400', renewing: 'text-slate-300', running: 'text-emerald-300', ended: 'text-slate-400' };

interface Vendor { id: string; name: string; email?: string }
type Data = { contracts: Contract[]; log: ContractLog[]; clauses: Clause[]; contacts: Contact[]; vendors: Vendor[]; us: string };

export default function ContractsDesk({ by }: { by: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Contract | 'new' | null>(null);
  const [ended, setEnded] = useState(false);
  const [find, setFind] = useState('');
  useEffect(() => {
    const s = liveQuery(async () => {
      const [contracts, log, clauses, contacts, vendors, settings] = await Promise.all([db.contracts.toArray(), db.contractLog.toArray(), db.contractClauses.toArray(), db.contacts.toArray(), db.table('procurementVendors').toArray(), loadInvoiceSettings()]);
      return {
        contracts: contracts.flatMap((c) => cleanContract(c) ?? []), log: log.flatMap((l) => cleanLog(l) ?? []), clauses: clauses.filter((c) => typeof c.title === 'string' && typeof c.text === 'string').sort((a, b) => a.title.localeCompare(b.title)),
        contacts: contacts.filter((c) => !c.isDeleted), vendors: vendors.filter((v) => typeof v.name === 'string') as Vendor[], us: settings.company.name || '',
      };
    }).subscribe({ next: setD, error: () => setError(true) });
    return () => s.unsubscribe();
  }, []);
  if (error) return <p role="alert" className="text-sm text-rose-300">Contracts couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading contracts…</p>;
  if (editing) return <Editor was={editing === 'new' ? null : editing} d={d} by={by} onClose={(id) => { setEditing(null); if (id) setOpen(id); }} />;
  const one = d.contracts.find((c) => c.id === open);
  if (one) return <View key={one.id} c={one} log={d.log.filter((l) => l.contractId === one.id)} us={d.us} by={by} onBack={() => setOpen(null)} onEdit={setEditing} />;

  const t = today(), all = inOrder(d.contracts, t), m = monthly(d.contracts, t), q = find.trim().toLowerCase();
  const rows = all.filter(({ c, k }) => (ended || k.state !== 'ended') && (!q || `${c.title} ${c.partyName}`.toLowerCase().includes(q)));
  return (
    <section aria-label="Contracts" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-xl font-bold">Contracts</h1><p className="text-xs text-slate-400">What you’ve agreed, and when you need to act on it.</p></div>
        <button onClick={() => setEditing('new')} className={main}><Plus className="h-4 w-4" /> New contract</button>
      </div>
      {(m.in > 0 || m.out > 0) && <p className="text-sm text-slate-300">In an average month: <b className="text-emerald-300">{money(m.in)}</b> from customers, <b className="text-rose-300">{money(m.out)}</b> to suppliers. <span className="text-xs text-slate-400">Signed contracts only, without one-off sums.</span></p>}
      {d.contracts.length > 5 && <input aria-label="Find a contract" placeholder="Find by title or name" value={find} onChange={(e) => setFind(e.target.value)} className={`${input} max-w-sm`} />}
      {!d.contracts.length && <p className={`${card} text-sm text-slate-400`}>Nothing here yet. A good first one is something you already pay for: add its dates and the signed copy, and Biscuit CRM tells you before it renews.</p>}
      {rows.length > 0 && <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40">
        {rows.map(({ c, k }) => (
          <li key={c.id}><button onClick={() => setOpen(c.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 p-3 text-left hover:bg-slate-800/50">
            <span className="min-w-0 flex-1 basis-52"><span className="block text-sm font-semibold">{c.title}</span><span className="block text-xs text-slate-400">{c.partyName} · {SIDES[c.side]}{c.value ? ` · ${money(c.value)} ${PER[c.per ?? 'once']}` : ''}{c.onlyHere ? ' · only on this computer' : ''}</span></span>
            <span className={`text-xs ${TONE[k.state]}`}>{describe(c, k)}</span>
          </button></li>
        ))}
      </ul>}
      {d.contracts.length > 0 && !rows.length && <p className="text-sm text-slate-400">None to show.</p>}
      {all.some(({ k }) => k.state === 'ended') && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={ended} onChange={(e) => setEnded(e.target.checked)} /> Show ended</label>}
    </section>
  );
}

function Words({ text }: { text: string }) {
  return <div className="space-y-1.5 break-words text-sm text-slate-200">{blocks(text).map((b, i) => (b.heading ? <h3 key={i} className="pt-2 font-bold">{b.heading}</h3> : b.body!.trim() ? <p key={i}>{b.body}</p> : null))}</div>;
}

function View({ c, log, us, by, onBack, onEdit }: { c: Contract; log: ContractLog[]; us: string; by: string; onBack: () => void; onEdit: (c: Contract) => void }) {
  const t = today(), k = keyDates(c, t);
  const [panel, setPanel] = useState<'sign' | 'attach' | 'notice' | 'ask' | null>(null);
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<string[]>([]);
  useEffect(() => { let on = true; broken(c).then((b) => { if (on) setBad(b); }); return () => { on = false; }; }, [c]);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setError(''); setSaid(''); try { await f(); setPanel(null); } catch (e) { setError(why(e)); } setBusy(false); };
  const versions = log.filter((l) => l.version && l.text).sort((a, b) => b.version! - a.version!);
  const history = [...log].sort((a, b) => b.at.localeCompare(a.at));
  const copy = log.find((l) => l.data);
  return (
    <section aria-label={c.title} className="max-w-3xl space-y-4">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-white"><ChevronLeft className="h-4 w-4" /> All contracts</button>
      <div className={`${card} space-y-3`}>
        <div><h1 className="text-lg font-bold">{c.title}</h1><p className="text-xs text-slate-400">With {c.partyName} · {SIDES[c.side]}{c.version ? ` · version ${c.version}` : ''}{c.onlyHere ? ' · only on this computer' : ''}</p></div>
        <p className={`text-sm font-semibold ${TONE[k.state]}`}>{describe(c, k)}.</p>
        {facts(c).length > 0 && <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">{facts(c).map(([a, b]) => <div key={a}><dt className="text-slate-400">{a}</dt><dd className="font-semibold">{b}</dd></div>)}</dl>}
        {bad.length > 0 && <p role="alert" className="rounded-lg border border-rose-500/50 bg-rose-500/10 p-3 text-sm text-rose-200">This isn’t what was signed. The words, terms or signature have been changed since {bad.map((w) => c[w as 'ours']?.name).join(' and ')} signed. Check it against the signed PDF or a backup before relying on it.</p>}
        <div className="flex flex-wrap gap-2">
          {c.status === 'draft' && <><button disabled={busy} onClick={() => run(() => lockContract(c.id, us, by))} className={main}><Lock className="h-4 w-4" /> Lock it for signing</button><button onClick={() => onEdit(c)} className={quiet}>Change</button></>}
          {c.status === 'locked' && <button onClick={() => setPanel(panel === 'sign' ? null : 'sign')} className={main}><PenLine className="h-4 w-4" /> Sign on this screen</button>}
          {canOffer(c) && !c.ask && <button onClick={() => setPanel(panel === 'ask' ? null : 'ask')} className={quiet}><PenLine className="h-4 w-4" /> Ask them to sign in their portal</button>}
          {c.final && <button disabled={busy} onClick={() => run(async () => setSaid((await sendDocument({ to: c.partyEmail, ...contractEmail(c), pdf: await contractPdf(c), filename: contractFileName(c) })).message))} className={quiet}><Mail className="h-4 w-4" /> Email it</button>}
          {c.final && <button disabled={busy} onClick={() => run(async () => downloadPdf(await contractPdf(c), contractFileName(c)))} className={quiet}><Download className="h-4 w-4" /> PDF</button>}
          {c.status !== 'signed' && <button onClick={() => setPanel(panel === 'attach' ? null : 'attach')} className={quiet}><Upload className="h-4 w-4" /> Add a signed copy</button>}
          {c.status === 'locked' && <button disabled={busy} onClick={() => { if (!(c.ours || c.theirs) || window.confirm('Unlocking removes the signature already on it. Unlock it?')) run(() => unlockContract(c.id, by)); }} className={quiet}>Unlock to change it</button>}
          {c.status === 'signed' && !c.ending && k.state !== 'ended' && <button onClick={() => setPanel(panel === 'notice' ? null : 'notice')} className={quiet}><CalendarClock className="h-4 w-4" /> Record notice</button>}
          {c.ending && k.state !== 'ended' && <button disabled={busy} onClick={() => run(() => withdrawNotice(c.id, by))} className={quiet}>Notice was withdrawn</button>}
          <button disabled={busy} onClick={() => run(async () => onEdit(await copyContract(c.id, by)))} className={quiet}>Copy</button>
          {c.status === 'draft' && !c.version && <button disabled={busy} onClick={() => { if (window.confirm(`Delete ${c.title}?`)) run(async () => { await deleteContract(c.id); onBack(); }); }} className={quiet}>Delete</button>}
        </div>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        {said && <p role="status" className="text-sm text-emerald-300">{said}</p>}
        <ContractAnswers c={c} by={by} />
        {c.status === 'locked' && c.ask && !c.theirs && <Asked key={c.ask.at} c={c} by={by} />}
        {panel === 'ask' && canOffer(c) && !c.ask && <AskToSign c={c} by={by} onDone={() => setPanel(null)} />}
        {panel === 'sign' && <Sign c={c} by={by} busy={busy} run={run} />}
        {panel === 'attach' && <Attach onSave={(p) => run(() => attachSigned(c.id, p, by, today()))} busy={busy} onError={setError} />}
        {panel === 'notice' && <Notice c={c} busy={busy} onSave={(p) => run(() => giveNotice(c.id, p, by))} />}
      </div>
      {(c.final || c.text.trim()) && <div className={card}><Words text={c.final ?? fill(c.text, c, us)} />
        {(c.ours || c.theirs) && <div className="mt-4 flex flex-wrap gap-6 border-t border-slate-800 pt-4">{(['ours', 'theirs'] as const).map((w) => c[w] && <figure key={w} className="max-w-xs text-xs text-slate-400">{c[w]!.portal ? <p className="rounded-lg border border-slate-700 p-2">Typed their name and agreed in the customer portal, signed in with a link sent to {c[w]!.portal!.sentTo}. {c[w]!.portal!.code === 'matched' ? 'They gave the right code.' : 'No code was asked for.'} Checked by {c[w]!.portal!.confirmedBy}.</p> : <img src={c[w]!.data} alt={`Signature of ${c[w]!.name}`} className="h-20 rounded-lg bg-white" />}<figcaption className="mt-1">{c[w]!.name}, for {w === 'ours' ? c.ourName : c.partyName}<br />{new Date(c[w]!.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}</figcaption></figure>)}</div>}
      </div>}
      {copy && <p className="text-sm"><a href={copy.data} download={copy.name || 'Signed copy'} className="inline-flex items-center gap-1.5 font-semibold text-amber-300 underline"><Download className="h-4 w-4" /> The signed copy{copy.name ? ` (${copy.name})` : ''}</a></p>}
      {versions.length > 1 && <Compare versions={versions} />}
      <details className={card}><summary className="cursor-pointer text-sm font-bold">History</summary><ul className="mt-2 divide-y divide-slate-800 text-xs">{history.map((l) => <li key={l.id} className="py-2">{l.what}<span className="block text-slate-400">{l.by}, {new Date(l.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}</span></li>)}</ul></details>
    </section>
  );
}

function Compare({ versions }: { versions: ContractLog[] }) {
  const [a, setA] = useState(versions[1].version!), [b, setB] = useState(versions[0].version!);
  const text = (v: number) => versions.find((x) => x.version === v)?.text ?? '';
  const rows = changes(text(a), text(b)).filter((r) => r.kind !== 'same');
  const pick = (v: number, set: (n: number) => void, name: string) => <select aria-label={name} value={v} onChange={(e) => set(Number(e.target.value))} className={`${input} !w-auto`}>{versions.map((x) => <option key={x.version} value={x.version}>Version {x.version}</option>)}</select>;
  return (
    <details className={card}><summary className="cursor-pointer text-sm font-bold">What changed between versions</summary>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">From {pick(a, setA, 'From version')} to {pick(b, setB, 'To version')}</div>
      {rows.length ? <ul className="mt-3 space-y-1 text-sm">{rows.map((r, i) => <li key={i} className={`rounded px-2 py-1 ${r.kind === 'in' ? 'bg-emerald-500/10 text-emerald-200' : 'bg-rose-500/10 text-rose-200'}`}><b>{r.kind === 'in' ? 'Added: ' : 'Removed: '}</b>{r.text}</li>)}</ul> : <p className="mt-3 text-xs text-slate-400">The words are the same. The dates or the price may still differ.</p>}
    </details>
  );
}

function Sign({ c, by, busy, run }: { c: Contract; by: string; busy: boolean; run: (f: () => Promise<unknown>) => void }) {
  const [who, setWho] = useState<'ours' | 'theirs'>(c.ours ? 'theirs' : 'ours');
  const [name, setName] = useState(c.ours ? '' : by);
  const [pic, setPic] = useState<string | null>(null);
  return (
    <form onSubmit={(e) => { e.preventDefault(); run(() => signContract(c.id, who, name, pic ?? '', by, today())); }} aria-label="Sign" className="space-y-3 border-t border-slate-800 pt-3">
      <label className={`${label} max-w-sm`}>Signing for<select className={input} value={who} onChange={(e) => { const w = e.target.value as 'ours' | 'theirs'; setWho(w); setName(w === 'ours' ? by : ''); }}>{!c.ours && <option value="ours">{c.ourName}</option>}{!c.theirs && <option value="theirs">{c.partyName}</option>}</select></label>
      <label className={`${label} max-w-sm`}>Name of the person signing<input className={input} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <p className="text-xs text-slate-400">{who === 'theirs' ? 'Let them read it below first. They sign here, on your screen.' : 'You’re agreeing to the version below.'}</p>
      <SignPad onChange={setPic} />
      <button disabled={busy || !pic} className={`${btn} bg-emerald-500 text-slate-950`}>Sign</button>
    </form>
  );
}

function Attach({ onSave, busy, onError }: { onSave: (p: { name: string; data: string; signedOn: string }) => void; busy: boolean; onError: (e: string) => void }) {
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [on, setOn] = useState(today());
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (file) onSave({ ...file, signedOn: on }); }} aria-label="Add a signed copy" className="grid items-end gap-3 border-t border-slate-800 pt-3 sm:grid-cols-[2fr_1fr_auto]">
      <label className={label}>Photo, or a PDF under 1.5 MB<input type="file" accept="image/*,application/pdf" className={input} onChange={async (e) => { const f = e.target.files?.[0]; setFile(null); onError(''); if (f) try { setFile({ name: f.name, data: await readReceipt(f) }); } catch (x) { onError(why(x).replace('A photo of the receipt will do instead.', 'Try a smaller scan.')); } }} /></label>
      <label className={label}>Signed on<input type="date" max={today()} className={input} value={on} onChange={(e) => setOn(e.target.value)} /></label>
      <button disabled={busy || !file} className={`${btn} bg-emerald-500 text-slate-950`}>Save</button>
    </form>
  );
}

function Notice({ c, busy, onSave }: { c: Contract; busy: boolean; onSave: (p: { on: string; by: 'us' | 'them'; lastDay: string }) => void }) {
  const [on, setOn] = useState(today()), [who, setWho] = useState<'us' | 'them'>('us'), [last, setLast] = useState('');
  const works = on ? earliestEnd(c, on) : '';
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave({ on, by: who, lastDay: last || works }); }} aria-label="Record notice" className="space-y-3 border-t border-slate-800 pt-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>Who gave it<select className={input} value={who} onChange={(e) => setWho(e.target.value as 'us' | 'them')}><option value="us">We did</option><option value="them">{c.partyName}</option></select></label>
        <label className={label}>Given on<input type="date" className={input} value={on} onChange={(e) => setOn(e.target.value)} /></label>
        <label className={label}>Last day<input type="date" className={input} value={last || works} onChange={(e) => setLast(e.target.value)} /></label>
      </div>
      <p className="text-xs text-slate-400">Biscuit CRM works out the last day from the dates and notice you entered. Check it against the contract itself. This records the notice; it doesn’t send it.</p>
      <button disabled={busy || !on} className={main}>Record it</button>
    </form>
  );
}

function Editor({ was, d, by, onClose }: { was: Contract | null; d: Data; by: string; onClose: (id?: string) => void }) {
  const [f, setF] = useState({ title: was?.title ?? '', side: was?.side ?? ('customer' as Side), who: was?.contactId != null ? `c${was.contactId}` : was?.vendorId ? `v${was.vendorId}` : '', partyName: was?.partyName ?? '', partyEmail: was?.partyEmail ?? '', text: was?.text ?? '', value: String(was?.value ?? ''), per: was?.per ?? ('month' as Per), start: was?.start ?? '', end: was?.end ?? '', renews: !!was?.renewMonths, months: String(was?.renewMonths ?? 12), notice: String(was?.noticeDays ?? ''), onlyHere: !!was?.onlyHere });
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const people = f.side === 'customer' ? d.contacts.map((c) => ({ key: `c${c.id}`, name: nameOf(c), email: c.email })) : f.side === 'supplier' ? d.vendors.map((v) => ({ key: `v${v.id}`, name: v.name, email: v.email })) : [];
  const add = (s: string) => {
    const el = area.current, at = el?.selectionStart ?? f.text.length, to = el?.selectionEnd ?? at;
    set({ text: f.text.slice(0, at) + s + f.text.slice(to) });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + s.length, at + s.length); });
  };
  const keepClause = async () => {
    const el = area.current, picked = el ? f.text.slice(el.selectionStart, el.selectionEnd).trim() : '';
    setError(''); setSaid('');
    if (!picked) { setError('Select the words to keep first.'); return; }
    const [first, ...rest] = picked.split(/\r?\n/), head = /^#+\s*(.+)$/.exec(first);
    const title = (head?.[1] ?? window.prompt('What should this clause be called?') ?? '').trim();
    if (!title) return;
    const same = d.clauses.find((c) => c.title.toLowerCase() === title.toLowerCase());
    if (same && !window.confirm(`You already have a clause called ${same.title}. Replace it?`)) return;
    try { await saveClause({ title, text: head ? rest.join('\n') : picked }, same?.id); setSaid(`Kept “${title}” to use again.`); } catch (e) { setError(why(e)); }
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const terms: Terms = { title: f.title, side: f.side, contactId: f.who.startsWith('c') ? Number(f.who.slice(1)) : undefined, vendorId: f.who.startsWith('v') ? f.who.slice(1) : undefined, partyName: f.partyName, partyEmail: f.partyEmail, text: f.text, value: f.value.trim() ? Number(f.value) : undefined, per: f.value.trim() ? f.per : undefined, start: f.start || undefined, end: f.end || undefined, renewMonths: f.renews ? Number(f.months) : undefined, noticeDays: f.notice.trim() ? Number(f.notice) : undefined, onlyHere: f.onlyHere || undefined };
    try { onClose((await saveContract(terms, by, was?.id)).id); } catch (err) { setError(why(err)); }
  };
  return (
    <form onSubmit={save} aria-label="Contract" className="max-w-3xl space-y-4">
      <h1 className="text-lg font-bold">{was ? `Change ${was.title}` : 'New contract'}</h1>
      <fieldset className={`${card} grid gap-3 sm:grid-cols-2`}><legend className="sr-only">Who it’s with</legend>
        <label className={`${label} sm:col-span-2`}>Title<input className={input} maxLength={160} placeholder="Maintenance agreement" value={f.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className={label}>Who it’s with<select className={input} value={f.side} onChange={(e) => set({ side: e.target.value as Side, who: '' })}>{Object.entries(SIDES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        {people.length > 0 && <label className={label}>Choose them<select className={input} value={f.who} onChange={(e) => { const p = people.find((x) => x.key === e.target.value); set({ who: e.target.value, ...(p ? { partyName: p.name, partyEmail: p.email || '' } : {}) }); }}><option value="">Not in the list</option>{[...people].sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</select></label>}
        <label className={label}>Name on the contract<input className={input} maxLength={160} value={f.partyName} onChange={(e) => set({ partyName: e.target.value })} /></label>
        <label className={label}>Email (optional)<input type="email" className={input} value={f.partyEmail} onChange={(e) => set({ partyEmail: e.target.value })} /></label>
        {f.side === 'staff' ? <p className="text-xs text-slate-400 sm:col-span-2">Staff contracts stay on this computer and in its backups. Team sync never shares them.</p>
          : <label className="flex items-center gap-2 text-xs text-slate-300 sm:col-span-2"><input type="checkbox" checked={f.onlyHere} onChange={(e) => set({ onlyHere: e.target.checked })} /> Keep it on this computer. Otherwise team sync shares it with everyone in your space.</label>}
      </fieldset>
      <fieldset className={`${card} grid gap-3 sm:grid-cols-3`}><legend className="sr-only">Terms</legend>
        <label className={label}>Worth ({homeUnit()}, optional)<input type="number" min="0" step="0.01" className={input} value={f.value} onChange={(e) => set({ value: e.target.value })} /></label>
        <label className={label}>How often<select className={input} value={f.per} onChange={(e) => set({ per: e.target.value as Per })}>{Object.entries(PER).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className={label}>Days’ notice (optional)<input type="number" min="0" className={input} value={f.notice} onChange={(e) => set({ notice: e.target.value })} /></label>
        <label className={label}>Starts<input type="date" className={input} value={f.start} onChange={(e) => set({ start: e.target.value })} /></label>
        <label className={label}>{f.renews ? 'Last day of the first term' : 'Last day'}<input type="date" className={input} value={f.end} onChange={(e) => set({ end: e.target.value })} /></label>
        {f.renews && <label className={label}>Months each renewal lasts<input type="number" min="1" max="120" className={input} value={f.months} onChange={(e) => set({ months: e.target.value })} /></label>}
        <label className="flex items-center gap-2 text-xs text-slate-300 sm:col-span-3"><input type="checkbox" checked={f.renews} onChange={(e) => set({ renews: e.target.checked })} /> It renews by itself unless someone gives notice</label>
      </fieldset>
      <div className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Add a clause" value="" onChange={(e) => { const c = d.clauses.find((x) => x.id === e.target.value); if (c) add(`# ${c.title}\n${c.text}\n\n`); }} className={`${input} !w-auto`}><option value="">{d.clauses.length ? 'Add a clause…' : 'No clauses kept yet'}</option>{d.clauses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select>
          <select aria-label="Add a gap to fill in" value="" onChange={(e) => e.target.value && add(`{{${e.target.value}}}`)} className={`${input} !w-auto`}><option value="">Fill in for me…</option>{Object.entries(GAPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <button type="button" onClick={keepClause} className={quiet}>Keep selected words as a clause</button>
        </div>
        <label className={label}>The contract<textarea ref={area} rows={16} className={`${input} leading-relaxed`} placeholder={'# What we’ll do\n…\n\n# Price\n{{them}} will pay {{us}} {{value}}.'} value={f.text} onChange={(e) => set({ text: e.target.value })} /></label>
        <p className="text-xs text-slate-400">Start a line with # for a heading; Biscuit CRM numbers them. Biscuit CRM doesn’t write contracts or check them: use your own wording, or have a solicitor look at it. If you already have a signed one, leave this empty and add the copy after saving.</p>
        {said && <p role="status" className="text-xs text-emerald-300">{said}</p>}
      </div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>Save</button><button type="button" onClick={() => onClose(was?.id)} className={quiet}>Cancel</button></div>
    </form>
  );
}

const SEEN = 'contracts_seen';
/** Shown to whoever looks after contracts, on any screen, while there's still time to give notice. */
export function ContractNotice({ onOpen }: { onOpen: () => void }) {
  const [d, setD] = useState<{ due: { key: string; c: Contract; by: string }[]; seen: string[] } | null>(null);
  useEffect(() => {
    let sub: { unsubscribe: () => void } | undefined;
    const start = () => {
      sub?.unsubscribe();
      sub = liveQuery(async () => {
        const t = today(), [rows, seen] = await Promise.all([db.contracts.toArray(), db.settings.get(SEEN)]);
        const due = inOrder(rows.flatMap((c) => cleanContract(c) ?? []), t).filter(({ k }) => k.state === 'decide').map(({ c, k }) => ({ key: `${c.id}:${k.noticeBy}`, c, by: k.noticeBy! }));
        return { due, seen: Array.isArray(seen?.value) ? (seen!.value as string[]) : [] };
      }).subscribe({ next: setD, error: () => {} });
    };
    start();
    // Biscuit can be left open for days, and this depends on the date.
    const again = setInterval(start, 3_600_000);
    return () => { clearInterval(again); sub?.unsubscribe(); };
  }, []);
  const fresh = d?.due.filter((x) => !d.seen.includes(x.key)) ?? [];
  if (!d || !fresh.length) return null;
  const hide = () => db.settings.put({ key: SEEN, value: d.due.map((x) => x.key), updatedAt: new Date().toISOString() });
  return (
    <aside role="status" aria-label="Contracts about to renew" className="fixed bottom-20 left-4 z-40 w-[min(22rem,calc(100vw-2rem))] space-y-2 rounded-2xl border border-amber-500/40 bg-slate-900 p-4 text-slate-100 shadow-2xl md:bottom-5">
      <div className="flex items-start justify-between gap-2"><h2 className="flex items-center gap-2 text-sm font-bold"><CalendarClock className="h-4 w-4 text-amber-300" /> {fresh.length === 1 ? 'A contract is about to renew' : `${fresh.length} contracts are about to renew`}</h2><button aria-label="Hide until the next one" onClick={hide} className="p-0.5 text-slate-400 hover:text-white"><X className="h-4 w-4" /></button></div>
      <ul className="space-y-1.5 text-xs">{fresh.slice(0, 4).map(({ key, c, by }) => <li key={key}><b>{c.title}</b> <span className="text-slate-400">({c.partyName})</span><span className="block text-amber-300">To stop it, give notice by {ukDate(by)}</span></li>)}</ul>
      {fresh.length > 4 && <p className="text-xs text-slate-400">And {fresh.length - 4} more.</p>}
      <button onClick={() => { hide(); onOpen(); }} className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950">Open contracts</button>
    </aside>
  );
}
