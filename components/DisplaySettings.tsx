'use client';

// Display and accessibility: the button, the settings it opens, and the parts
// every page has (a link past the menus, and help with pop-ups).

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Contrast, X, XCircle } from 'lucide-react';
import { applyDisplay, DEFAULT_DISPLAY, Display, DISPLAY_KEY, loadDisplay, PREFERS, saveDisplay, TEXT_SIZES } from '../lib/display';
import { watchDialogs } from '../lib/dialogHelp';
import { SAY } from '../lib/say';
import { ReadingTools } from './ReadingTools';

/** On every page, first. */
export function PageHelp() {
  useEffect(() => {
    const again = () => applyDisplay();
    const otherTab = (e: StorageEvent) => { if (e.key === DISPLAY_KEY || e.key === null) again(); };
    const asked = Object.values(PREFERS).map((q) => window.matchMedia(q));
    asked.forEach((m) => m.addEventListener('change', again));
    window.addEventListener('storage', otherTab);
    const stop = watchDialogs();
    return () => { asked.forEach((m) => m.removeEventListener('change', again)); window.removeEventListener('storage', otherTab); stop(); };
  }, []);
  const skip = (e: React.MouseEvent) => {
    e.preventDefault();
    const to = document.getElementById('content') || document.querySelector('main');
    if (!to) return;
    to.setAttribute('tabindex', '-1');
    to.focus();
    to.scrollIntoView();
  };
  return <><a href="#content" onClick={skip} className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-lg focus:bg-amber-500 focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-slate-950">Skip to main content</a><ReadingTools /></>;
}

/** Says which screen has opened, for someone who can't see it change. */
export function ScreenName({ name }: { name: string }) {
  const first = useRef(name);
  const [said, setSaid] = useState('');
  useEffect(() => { if (name !== first.current) { first.current = ''; setSaid(`${name} opened`); } }, [name]);
  // The page's title is the first thing read out on coming back to its tab.
  useEffect(() => { const was = document.title; document.title = `${name} | Biscuit CRM`; return () => { document.title = was; }; }, [name]);
  useEffect(() => {
    // Emptied first, so the same words twice are said twice.
    let soon = 0;
    const onSay = (e: Event) => { setSaid(''); clearTimeout(soon); soon = window.setTimeout(() => setSaid((e as CustomEvent<string>).detail), 150); };
    window.addEventListener(SAY, onSay);
    return () => { window.removeEventListener(SAY, onSay); clearTimeout(soon); };
  }, []);
  return <p role="status" className="sr-only">{said}</p>;
}

type Option<T> = [value: T, label: string, note?: string];

function Choice<T extends string | number>({ title, name, value, options, onPick }: { title: string; name: string; value: T; options: Option<T>[]; onPick: (v: T) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-bold text-slate-100">{title}</legend>
      <div className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(7rem,1fr))]">
        {options.map(([v, label, note]) => (
          <label key={v} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm ${v === value ? 'border-amber-400 bg-amber-500/10 text-slate-100' : 'border-slate-700 text-slate-300 hover:bg-slate-800'}`}>
            <input type="radio" name={name} checked={v === value} onChange={() => onPick(v)} className="mt-1 accent-amber-500" />
            <span><span className="font-semibold">{label}</span>{note && <span className="block text-xs text-slate-400">{note}</span>}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Tick({ label, note, on, onChange }: { label: string; note: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-700 p-3 text-sm text-slate-100 hover:bg-slate-800">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="mt-1 accent-amber-500" />
      <span><span className="font-semibold">{label}</span><span className="block text-xs text-slate-400">{note}</span></span>
    </label>
  );
}

function Settings({ onClose }: { onClose: () => void }) {
  const [d, setD] = useState<Display>(() => loadDisplay());
  const close = useRef<HTMLButtonElement>(null);
  const change = (part: Partial<Display>) => { const next = { ...d, ...part }; setD(next); saveDisplay(next); };
  useEffect(() => {
    close.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const device = (q: string) => window.matchMedia(q).matches;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 text-left sm:items-center sm:p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="display-h" className="max-h-[88vh] w-full max-w-xl space-y-5 overflow-y-auto rounded-t-2xl border border-slate-700 bg-slate-900 p-5 sm:rounded-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="display-h" className="text-lg font-bold text-slate-100">Display and accessibility</h2>
            <p className="text-xs text-slate-400">Changes show straight away, in this browser only.</p>
          </div>
          <button ref={close} type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-slate-300 hover:bg-slate-800"><X className="h-5 w-5" aria-hidden="true" /></button>
        </div>
        <Choice title="Light or dark" name="display-theme" value={d.theme} onPick={(theme) => change({ theme })} options={[['dark', 'Dark'], ['light', 'Light'], ['cream', 'Cream', 'Softer than white'], ['device', 'Match this device']]} />
        <Choice title="Text size" name="display-text" value={d.text} onPick={(text) => change({ text })} options={TEXT_SIZES.map((n) => [n, n === 100 ? 'Usual' : `${n}%`])} />
        <Choice title="Colours" name="display-colours" value={d.colours} onPick={(colours) => change({ colours })} options={[['usual', 'Usual'], ['red-green', 'Red and green look alike', 'Good is blue instead of green'], ['blue-yellow', 'Blue and green look alike', 'Information is purple instead of blue']]} />
        <p className="flex flex-wrap gap-x-5 gap-y-1 rounded-xl bg-slate-950 p-3 text-sm font-semibold" aria-label="How colours look now">
          <span className="flex items-center gap-1.5 text-emerald-400"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Paid</span>
          <span className="flex items-center gap-1.5 text-amber-400"><AlertTriangle className="h-4 w-4" aria-hidden="true" /> Due soon</span>
          <span className="flex items-center gap-1.5 text-rose-400"><XCircle className="h-4 w-4" aria-hidden="true" /> Overdue</span>
          <span className="text-sky-400">Information</span>
        </p>
        <div className="space-y-2">
          <Tick label="High contrast" note="Stronger text, and a clear edge round every box and button." on={d.contrast ?? device(PREFERS.contrast)} onChange={(contrast) => change({ contrast })} />
          <Tick label="More space between letters and lines" note="Can make long text easier to follow." on={d.spacing} onChange={(spacing) => change({ spacing })} />
          <Tick label="Read aloud" note="A button that reads the screen, or what you’ve picked out, with this computer’s own voice. Nothing is sent anywhere." on={!!d.aloud} onChange={(aloud) => change({ aloud })} />
          <Tick label="Dictate" note="Speak instead of type. Only in browsers that keep your voice on this computer, such as up-to-date Chrome or Edge." on={!!d.dictate} onChange={(dictate) => change({ dictate })} />
          <Tick label="Less movement" note="Stops things pulsing, sliding and spinning." on={d.still ?? device(PREFERS.still)} onChange={(still) => change({ still })} />
        </div>
        <button type="button" onClick={() => { setD(DEFAULT_DISPLAY); saveDisplay(DEFAULT_DISPLAY); }} className="text-sm text-slate-300 underline hover:text-white">Put everything back to usual</button>
      </div>
    </div>
  );
}

export default function DisplayButton({ className = '' }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = React.useCallback(() => { setOpen(false); button.current?.focus(); }, []);
  return (
    <>
      <button ref={button} type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label="Display and accessibility" title="Display and accessibility" className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800 ${className}`}>
        <Contrast className="h-4 w-4" aria-hidden="true" /> <span className="hidden sm:inline" aria-hidden="true">Display</span>
      </button>
      {/* Outside the header, so nothing there clips it or changes its colours. */}
      {open && createPortal(<Settings onClose={close} />, document.body)}
    </>
  );
}
