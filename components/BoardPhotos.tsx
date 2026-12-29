'use client';

// Photos in a board's column, on an item's panel, on a form, and for whoever's
// asked to agree one. boardPicStore.ts keeps them and gets them from colleagues.

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, ChevronLeft, ChevronRight, ImageOff, Trash2, X } from 'lucide-react';
import { cleanPics, MAX_PICS, Pic } from '../packages/storage/src/boardPics';
import { addPic, dropPics, fetchPic } from '../packages/storage/src/boardPicStore';
import { readReceipt } from './ExpensesDesk';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The picture, once it's here. */
function usePic(p: Pic): { data?: string; error?: string; again: () => void } {
  const [got, setGot] = useState<{ data?: string; error?: string }>({}), [go, setGo] = useState(0);
  useEffect(() => { let on = true; setGot({}); fetchPic(p).then((data) => on && setGot({ data }), (e) => on && setGot({ error: why(e) })); return () => { on = false; }; }, [p.id, p.key, go]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...got, again: () => setGo((n) => n + 1) };
}

function Thumb({ p, name, onOpen }: { p: Pic; name: string; onOpen: () => void }) {
  const { data, error } = usePic(p);
  return (
    <button type="button" onClick={onOpen} aria-label={`Open ${name}${error ? ', which isn’t here yet' : ''}`} className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg border border-slate-700 bg-slate-950 text-slate-400 hover:border-amber-400">
      {data ? <img src={data} alt="" className="h-full w-full object-cover" /> : error ? <ImageOff className="h-5 w-5" /> : <Camera className="h-5 w-5 animate-pulse" />}
    </button>
  );
}

function Viewer({ pics, at, name, onAt, onDelete, onClose }: { pics: Pic[]; at: number; name: string; onAt: (n: number) => void; onDelete?: () => void; onClose: () => void }) {
  const { data, error, again } = usePic(pics[at]), title = `${name}, photo ${at + 1} of ${pics.length}`;
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    document.getElementById('board-photo-close')?.focus();
    return () => { if (back?.isConnected) back.focus(); };
  }, []);
  // Esc is looked after by lib/dialogHelp.ts, which presses Close.
  const key = (e: React.KeyboardEvent) => { const n = at + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0); if (n !== at && pics[n]) onAt(n); };
  return createPortal(
    <div id="board-photo" role="dialog" aria-modal="true" aria-label={title} onKeyDown={key} className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-3 bg-black/90 p-4 text-slate-100">
      <p className="text-sm">{title}</p>
      {data ? <img src={data} alt={title} className="max-h-[75vh] max-w-full rounded-lg" /> : error ? <div className="max-w-sm space-y-3 text-center text-sm"><p role="alert">{error}</p><button type="button" onClick={again} className={quiet}>Try again</button></div> : <p className="text-sm text-slate-300">Getting the photo…</p>}
      <div className="flex flex-wrap justify-center gap-2">
        {pics.length > 1 && <><button type="button" aria-label="Previous photo" disabled={!at} onClick={() => onAt(at - 1)} className={quiet}><ChevronLeft className="h-4 w-4" /></button><button type="button" aria-label="Next photo" disabled={at === pics.length - 1} onClick={() => onAt(at + 1)} className={quiet}><ChevronRight className="h-4 w-4" /></button></>}
        <button type="button" id="board-photo-close" onClick={onClose} className={quiet}><X className="h-4 w-4" /> Close</button>
        {onDelete && <button type="button" onClick={onDelete} className={`${quiet} text-rose-300`}><Trash2 className="h-4 w-4" /> Delete</button>}
      </div>
    </div>, document.body);
}

/** Photos to look at, and to add to or delete if `save` is given. It returns false if they couldn't be saved. */
export function Photos({ value, name, save }: { value: unknown; name: string; save?: (pics: Pic[] | undefined) => Promise<boolean> | boolean }) {
  const pics = cleanPics(value) ?? [], latest = useRef(pics);
  latest.current = pics;
  const [open, setOpen] = useState<number | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const add = async (files: File[]) => {
    if (!files.length || !save) return;
    setBusy(true); setError('');
    const made: Pic[] = [], room = MAX_PICS - latest.current.length;
    let said = files.length > room ? `Up to ${MAX_PICS} photos fit here, so ${files.length - room === 1 ? 'one was' : `${files.length - room} were`} left out.` : '';
    try { for (const f of files.slice(0, room)) { if (f.type === 'application/pdf') throw new Error('That’s a PDF. Choose a photo.'); made.push(await addPic(await readReceipt(f))); } } catch (e) { said = why(e).replace(', or a PDF', ''); }
    if (made.length && !(await save([...latest.current, ...made]))) await dropPics(made);
    setError(said); setBusy(false);
  };
  const remove = async (p: Pic) => {
    if (!save || !confirm('Delete this photo? This can’t be undone.')) return;
    setOpen(null);
    const left = latest.current.filter((x) => x.id !== p.id);
    await save(left.length ? left : undefined);
  };
  return (
    <div role="group" aria-label={name} className="space-y-2">
      {pics.length > 0 && <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{pics.map((p, n) => <Thumb key={p.id} p={p} name={`${name}, photo ${n + 1}`} onOpen={() => setOpen(n)} />)}</div>}
      {!pics.length && !save && <p className="text-xs text-slate-400">No photos.</p>}
      {save && pics.length < MAX_PICS && <label className={`${quiet} cursor-pointer focus-within:ring-2 focus-within:ring-amber-400 ${busy ? 'opacity-50' : ''}`}><Camera className="h-4 w-4" /> {busy ? 'Adding…' : 'Add photos'}<input type="file" accept="image/*" multiple disabled={busy} aria-label={`Add photos: ${name}`} className="sr-only" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; add(files); }} /></label>}
      {error && <p role="alert" className="text-xs font-normal text-rose-300">{error}</p>}
      {open !== null && pics[open] && <Viewer pics={pics} at={open} name={name} onAt={setOpen} onClose={() => setOpen(null)} onDelete={save ? () => remove(pics[open]) : undefined} />}
    </div>
  );
}
