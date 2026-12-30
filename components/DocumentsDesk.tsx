'use client';

// Documents: the business's files and links in one list, with what's coming up
// for renewal at the top. Rules in packages/storage/src/documents.ts.

import React, { useEffect, useRef, useState } from 'react';
import { dayHere } from '../packages/storage/src/country';
import { useOpenRecord } from './openRecord';
import { liveQuery } from 'dexie';
import { AlertTriangle, ChevronLeft, Download, ExternalLink, FileText, Lock, Plus, Trash2, X } from 'lucide-react';
import { Contact, db } from '../packages/storage/src/db';
import { ACCEPT, cleanDoc, Doc, DocInput, due, FileInfo, findDocs, KEEP, KINDS, MAX_BYTES, NO_FOLDER, openable, placeOf, showSize, toBase64 } from '../packages/storage/src/documents';
import { mayRemove, Me, removeDoc, saveDoc } from '../packages/storage/src/documentStore';
import { ukDate } from '../packages/storage/src/invoicing';
import { downloadText } from '../lib/downloadText';
import { readReceipt } from './ExpensesDesk';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const today = () => dayHere();
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nameOf = (c: Contact) => c.company || c.name;
const BIG = 50_000_000;
const DueLabel = ({ d }: { d: Doc }) => { const s = due(d, today()); return d.reviewOn ? <span className={`text-xs ${s === 'now' ? 'font-semibold text-rose-300' : s ? 'text-amber-200' : 'text-slate-400'}`}>{s === 'now' ? 'Was due' : 'Look at by'} {ukDate(d.reviewOn)}</span> : null; };

/** Reads a chosen file. A photo that's too big is made smaller; it's still easy to read. */
async function take(file: File): Promise<{ bytes: Uint8Array; name: string }> {
  if (file.size > MAX_BYTES && /^image\/(jpeg|png|webp)$/.test(file.type)) {
    const small = await readReceipt(file);
    return { bytes: Uint8Array.from(atob(small.slice(small.indexOf(',') + 1)), (c) => c.charCodeAt(0)), name: file.name };
  }
  if (file.size > MAX_BYTES) return { bytes: new Uint8Array(MAX_BYTES + 1), name: file.name }; // refused with the reason, without reading it all
  return { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name };
}

/** Opens one file: pictures on the screen, everything else as a download. */
export function OpenFile({ info, children, className }: { info: FileInfo; children: React.ReactNode; className?: string }) {
  const [say, setSay] = useState('');
  const [pic, setPic] = useState('');
  const open = async () => {
    setSay('');
    try {
      const row = await db.docFiles.get(info.id);
      if (!row) { setSay('It hasn’t reached this computer yet. It comes through team sync.'); return; }
      const f = openable(row, info);
      if (!f) { setSay('This file isn’t what it says it is, so Biscuit CRM won’t open it.'); return; }
      if (f.picture) setPic(`data:${f.mime};base64,${toBase64(f.bytes)}`); else downloadText(f.bytes, f.name);
    } catch (e) { setSay(why(e)); }
  };
  useEffect(() => { if (!pic) return; const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPic(''); window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [pic]);
  return <>
    <button onClick={open} className={className ?? quiet}>{children}</button>
    {say && <span role="alert" className="text-xs text-rose-300">{say}</span>}
    {pic && <div role="dialog" aria-modal="true" aria-label={info.name} onClick={() => setPic('')} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div onClick={(e) => e.stopPropagation()} className="flex max-h-full w-full max-w-4xl flex-col gap-3 rounded-2xl border border-slate-700 bg-slate-900 p-4">
        <div className="flex items-center justify-between gap-3"><h3 className="min-w-0 truncate text-sm font-bold text-slate-100">{info.name}</h3><button autoFocus onClick={() => setPic('')} aria-label="Close" className="text-slate-300"><X className="h-5 w-5" /></button></div>
        <img src={pic} alt={info.name} className="min-h-0 flex-1 object-contain" />
      </div>
    </div>}
  </>;
}
const Newest = ({ d }: { d: Doc }) => d.files[0] ? <OpenFile info={d.files[0]}><Download className="h-4 w-4" /> {KINDS[d.files[0].kind].label}</OpenFile> : null;
const Link = ({ d }: { d: Doc }) => d.link ? <a href={d.link} target="_blank" rel="noopener noreferrer" className={quiet}><ExternalLink className="h-4 w-4" /> {placeOf(d.link)}</a> : null;

interface Data { docs: Doc[]; contacts: Contact[]; vendors: { id: string; name: string }[] }
export default function DocumentsDesk({ me }: { me: Me }) {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [find, setFind] = useState('');
  const [folder, setFolder] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Doc | 'new' | null>(null);
  useOpenRecord('file', (id) => { setEditing(null); setOpen(id); });
  useEffect(() => {
    const s = liveQuery(async (): Promise<Data> => {
      const [docs, contacts, vendors] = await Promise.all([db.documents.toArray(), db.contacts.toArray(), db.table('procurementVendors').toArray()]);
      return { docs: docs.flatMap((x) => cleanDoc(x) ?? []), contacts: contacts.filter((c) => !c.isDeleted), vendors: vendors.filter((v) => typeof v.name === 'string') };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  if (failed) return <p role="alert" className="text-sm text-rose-300">Documents couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading documents…</p>;
  const folders = [...new Set(d.docs.map((x) => x.folder ?? NO_FOLDER))].sort((a, b) => Number(a === NO_FOLDER) - Number(b === NO_FOLDER) || a.localeCompare(b));
  if (editing) return <Editor me={me} was={editing === 'new' ? null : editing} d={d} folders={folders.filter((f) => f !== NO_FOLDER)} onClose={(id) => { setEditing(null); if (id) setOpen(id); }} />;
  const one = d.docs.find((x) => x.id === open);
  if (one) return <View me={me} d={one} onBack={() => setOpen(null)} onEdit={() => setEditing(one)} />;
  const t = today(), rows = findDocs(d.docs, find, folder != null && folders.includes(folder) ? folder : null), dues = d.docs.filter((x) => due(x, t)).sort((a, b) => a.reviewOn!.localeCompare(b.reviewOn!)), size = d.docs.reduce((n, x) => n + x.files.reduce((m, f) => m + f.size, 0), 0);
  return (
    <section aria-label="Documents" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-lg font-bold">Documents</h1><p className="max-w-2xl text-xs text-slate-400">Insurance, certificates, drawings, forms. Keep small files here, and link to the rest where they already live. With team sync on, everyone in your shared space can see them.</p></div>
        <button onClick={() => setEditing('new')} className={main}><Plus className="h-4 w-4" /> Add a document</button>
      </div>
      {dues.length > 0 && <div className="space-y-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4"><h2 className="flex items-center gap-2 text-sm font-semibold text-amber-100"><AlertTriangle className="h-4 w-4" /> To look at</h2><ul className="space-y-1">{dues.slice(0, 20).map((x) => <li key={x.id} className="flex flex-wrap items-center gap-x-3"><button onClick={() => setOpen(x.id)} className="break-words text-left text-sm underline">{x.title}</button><DueLabel d={x} /></li>)}</ul></div>}
      {!d.docs.length ? <p className={`${card} text-sm text-slate-400`}>Nothing here yet. Your public liability insurance is a good first one: add it with the day it runs out, and Biscuit CRM will tell you before it does.</p> : <>
        <label className={label}><span>Find</span><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name, folder, customer or file" className={`${input} block max-w-md`} /></label>
        {folders.length > 1 && <div role="group" aria-label="Folder" className="flex flex-wrap gap-2">{[null, ...folders].map((f) => <button key={f ?? 'all'} aria-pressed={folder === f} onClick={() => setFolder(f)} className={folder === f ? `${btn} bg-slate-200 text-slate-950` : quiet}>{f ?? 'All'}</button>)}</div>}
        {rows.length ? <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40">{rows.slice(0, 300).map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
            <button onClick={() => setOpen(x.id)} className="min-w-0 flex-1 basis-56 text-left"><span className="flex items-center gap-1.5 text-sm font-semibold"><FileText className="h-4 w-4 shrink-0 text-slate-400" /><span className="min-w-0 break-words">{x.title}</span>{x.onlyHere && <Lock aria-label="Only on this computer" className="h-3.5 w-3.5 shrink-0 text-emerald-300" />}</span><span className="block break-words text-xs text-slate-400">{[x.folder, x.aboutName].filter(Boolean).join(' · ')}</span></button>
            <DueLabel d={x} /><Newest d={x} /><Link d={x} />
          </li>))}</ul> : <p className={`${card} text-sm text-slate-400`}>Nothing matches.</p>}
        {rows.length > 300 && <p className="text-xs text-slate-400">The first 300 are shown. Search to find the rest.</p>}
        <p className={`text-xs ${size > BIG ? 'text-amber-200' : 'text-slate-400'}`}>Files kept in Biscuit CRM: {showSize(size)}.{size > BIG ? ' They’re in every backup, so backing up will get slower. Link to the bigger ones instead.' : ''}</p>
      </>}
    </section>
  );
}

function View({ me, d, onBack, onEdit }: { me: Me; d: Doc; onBack: () => void; onEdit: () => void }) {
  const [error, setError] = useState('');
  const remove = async () => { if (!window.confirm(`Delete “${d.title}”${d.files.length ? ' and its files' : ''} from Biscuit CRM?${d.link ? ' What it links to stays where it is.' : ''}`)) return; try { await removeDoc(me, d.id); onBack(); } catch (e) { setError(why(e)); } };
  return (
    <section aria-label={d.title} className="max-w-3xl space-y-4 text-slate-100">
      <button onClick={onBack} className={quiet}><ChevronLeft className="h-4 w-4" /> All documents</button>
      <div className={`${card} space-y-3`}>
        <h1 className="break-words text-lg font-bold">{d.title}</h1>
        <p className="text-xs text-slate-400">{[d.folder, d.aboutName].filter(Boolean).join(' · ')}{d.folder || d.aboutName ? '. ' : ''}Added by {d.by}.</p>
        {d.onlyHere && <p className="flex items-center gap-1.5 text-xs text-emerald-300"><Lock className="h-3.5 w-3.5" /> Only on this computer and in its backups.</p>}
        <DueLabel d={d} />
        <div className="flex flex-wrap items-center gap-2"><Newest d={d} /><Link d={d} /></div>
        {d.link && !d.onlyHere && <p className="text-xs text-slate-400">Whoever opens the link needs access to it there.</p>}
        {d.notes && <p className="whitespace-pre-line break-words text-sm">{d.notes}</p>}
        {d.files.length > 0 && <p className="text-xs text-slate-400">{d.files[0].name}, {showSize(d.files[0].size)}, added {ukDate(d.files[0].at.slice(0, 10))} by {d.files[0].by}.</p>}
      </div>
      {d.files.length > 1 && <div className={`${card} space-y-2`}><h2 className="text-sm font-semibold">Earlier versions</h2><ul className="space-y-1">{d.files.slice(1).map((f) => <li key={f.id} className="flex flex-wrap items-center gap-2 text-xs text-slate-300"><OpenFile info={f} className="underline">{f.name}</OpenFile><span className="text-slate-400">{ukDate(f.at.slice(0, 10))}, {f.by}, {showSize(f.size)}</span></li>)}</ul></div>}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex flex-wrap gap-2"><button onClick={onEdit} className={main}>Change it or add a new version</button>{mayRemove(me, d) && <button onClick={remove} className={`${quiet} text-rose-300`}><Trash2 className="h-4 w-4" /> Delete</button>}</div>
    </section>
  );
}

function Editor({ me, was, d, folders, onClose }: { me: Me; was: Doc | null; d: Data; folders: string[]; onClose: (id?: string) => void }) {
  const [f, setF] = useState<DocInput>(() => ({ title: was?.title ?? '', folder: was?.folder, contactId: was?.contactId, vendorId: was?.vendorId, aboutName: was?.aboutName, link: was?.link, reviewOn: was?.reviewOn, notes: was?.notes, onlyHere: was?.onlyHere }));
  const [file, setFile] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const seen = useRef(was?.updatedAt);
  const set = (c: Partial<DocInput>) => setF((x) => ({ ...x, ...c }));
  const who = f.contactId != null ? `c${f.contactId}` : f.vendorId ? `v${f.vendorId}` : '';
  const people = [...d.contacts].sort((a, b) => nameOf(a).localeCompare(nameOf(b))), suppliers = [...d.vendors].sort((a, b) => a.name.localeCompare(b.name));
  const about = (v: string) => {
    if (v.startsWith('c')) { const c = d.contacts.find((x) => x.id === Number(v.slice(1))); set({ contactId: c?.id, vendorId: undefined, aboutName: c && nameOf(c) }); }
    else if (v) { const s = d.vendors.find((x) => x.id === v.slice(1)); set({ contactId: undefined, vendorId: s?.id, aboutName: s?.name }); } else set({ contactId: undefined, vendorId: undefined, aboutName: undefined });
  };
  const pick = async (x?: File) => { setError(''); if (!x) { setFile(null); return; } setBusy(true); try { const got = await take(x); setFile(got); setF((v) => (v.title.trim() ? v : { ...v, title: x.name.replace(/\.[a-z0-9]{1,5}$/i, '') })); } catch (e) { setFile(null); setError(why(e)); } finally { setBusy(false); } };
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setError(''); try { onClose((await saveDoc(me, f, { id: was?.id, seen: seen.current, file: file ?? undefined })).id); } catch (err) { setError(why(err)); setBusy(false); } };
  return (
    <form onSubmit={save} aria-label={was ? 'Change a document' : 'Add a document'} className={`${card} max-w-2xl space-y-3 text-slate-100`}>
      <h1 className="text-base font-bold">{was ? 'Change it' : 'Add a document'}</h1>
      <label className={label}><span>{was?.files.length ? 'New version (optional)' : 'File'}</span><input type="file" accept={ACCEPT} onChange={(e) => pick(e.target.files?.[0])} className={input} /><span className="block text-slate-400">Up to 1.5 MB. Bigger photos are made smaller.{was?.files.length ? ` The last ${KEEP} versions are kept.` : ''}</span></label>
      <label className={label}><span>{was?.files.length || file ? 'Link (optional)' : 'Or a link to where it’s kept'}</span><input inputMode="url" value={f.link ?? ''} onChange={(e) => set({ link: e.target.value })} placeholder="https://drive.google.com/…" className={input} /></label>
      {f.link?.trim() && !f.onlyHere && <p className="text-xs text-amber-200">Use a link only your team can open. If anyone with the link can open it, so can anyone who comes across it.</p>}
      <label className={label}><span>Name</span><input required maxLength={200} value={f.title} onChange={(e) => set({ title: e.target.value })} className={input} /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}><span>Folder (optional)</span><input list="doc-folders" maxLength={80} value={f.folder ?? ''} onChange={(e) => set({ folder: e.target.value })} placeholder="Insurance" className={input} /></label><datalist id="doc-folders">{folders.map((x) => <option key={x} value={x} />)}</datalist>
        <label className={label}><span>Who it’s about (optional)</span><select value={who} onChange={(e) => about(e.target.value)} className={input}><option value="">Nobody in particular</option>{people.length > 0 && <optgroup label="Customers">{people.map((c) => <option key={c.id} value={`c${c.id}`}>{nameOf(c)}</option>)}</optgroup>}{suppliers.length > 0 && <optgroup label="Suppliers">{suppliers.map((v) => <option key={v.id} value={`v${v.id}`}>{v.name}</option>)}</optgroup>}</select></label>
        <label className={label}><span>Look at it again by (optional)</span><input type="date" value={f.reviewOn ?? ''} onChange={(e) => set({ reviewOn: e.target.value || undefined })} className={input} /><span className="block text-slate-400">Such as the day insurance runs out.</span></label>
      </div>
      <label className={label}><span>Notes (optional)</span><textarea rows={3} maxLength={2000} value={f.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} className={input} /></label>
      <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={!!f.onlyHere} onChange={(e) => set({ onlyHere: e.target.checked || undefined })} className="mt-0.5" /><span>Keep it on this computer, and out of team sync. Use this for anything about a member of staff. It can’t be taken back once it’s been shared.</span></label>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className={main}>Save</button><button type="button" onClick={() => onClose(was?.id)} className={quiet}>Cancel</button></div>
    </form>
  );
}

/** A customer's documents, on their record. */
export function CustomerDocuments({ contactId }: { contactId: number }) {
  const [docs, setDocs] = useState<Doc[]>([]);
  useEffect(() => { const s = liveQuery(() => db.documents.where('contactId').equals(contactId).toArray()).subscribe({ next: (l) => setDocs(findDocs(l.flatMap((x) => cleanDoc(x) ?? []), '', null)), error: () => {} }); return () => s.unsubscribe(); }, [contactId]);
  if (!docs.length) return null;
  return <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3"><h4 className="text-xs font-semibold text-slate-200">Documents</h4><ul className="space-y-2">{docs.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-2 text-xs text-slate-200"><span className="min-w-0 flex-1 basis-32 break-words">{d.title}</span><DueLabel d={d} /><Newest d={d} /><Link d={d} /></li>)}</ul></div>;
}
