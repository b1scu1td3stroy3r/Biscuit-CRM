'use client';

// The simple view's header and tabs. Five screens, with everything else under
// More. On a phone the tabs sit at the bottom, in reach of a thumb.

import MoneyIcon from './MoneyIcon';
import React, { useEffect, useRef, useState } from 'react';
import { CheckSquare, FileText, MoreHorizontal, ReceiptText, Users, X } from 'lucide-react';
import BiscuitLogo from './BiscuitLogo';
import DisplayButton from './DisplaySettings';

const TABS = [
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'quotes', label: 'Quotes', icon: FileText },
  { id: 'invoices', label: 'Invoices', icon: ReceiptText },
  { id: 'money', label: 'Money', icon: MoneyIcon },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
] as const;

export interface MoreItem { label: string; text?: string; view?: string; onPick: () => void }

interface Props {
  view: string;
  business: string;
  /** The company's name with its colour, for someone with more than one. Shown instead of the plain name. */
  badge?: React.ReactNode;
  online: boolean;
  onOpen: (view: string) => void;
  more: { title: string; items: MoreItem[]; /** A row across the top, not a column. */ wide?: boolean }[];
  /** Backups button. */
  children?: React.ReactNode;
}

export default function SimpleNav({ view, business, badge, online, onOpen, more, children }: Props) {
  const [open, setOpen] = useState(false);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); back?.focus?.(); };
  }, [open]);
  const inMore = !TABS.some((t) => t.id === view);
  const tab = (on: boolean) => `flex flex-1 md:flex-none flex-col md:flex-row items-center justify-center gap-1 md:gap-2 rounded-lg px-0 md:px-4 py-2 text-[min(0.75rem,3.1vw)] md:text-sm font-semibold ${on ? 'text-amber-300 md:bg-amber-500 md:text-slate-950' : 'text-slate-300 hover:text-white'}`;
  return (
    <>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl md:text-2xl font-extrabold tracking-tight"><BiscuitLogo /> Biscuit CRM</h1>
          {badge ? <div className="mt-1">{badge}</div> : business && <p className="truncate text-sm text-slate-400">{business}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!online && <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs text-amber-200">Offline: changes saved here</span>}
          {children}
          <DisplayButton />
        </div>
      </header>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex border-t border-slate-700 bg-slate-950 px-1 pb-[env(safe-area-inset-bottom)] md:static md:mb-6 md:gap-1 md:rounded-xl md:border md:border-slate-800 md:bg-slate-900/90 md:p-1">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} onClick={() => onOpen(id)} aria-current={view === id ? 'page' : undefined} className={tab(view === id)}><Icon className="h-5 w-5 md:h-4 md:w-4" /> {label}</button>
        ))}
        <button onClick={() => setOpen(true)} aria-haspopup="dialog" className={`${tab(inMore)} md:ml-auto`}><MoreHorizontal className="h-5 w-5 md:h-4 md:w-4" /> More</button>
      </nav>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 md:items-center md:p-6" onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-label="More" className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-t-2xl border border-slate-700 bg-slate-900 p-5 md:rounded-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold">More</h2>
              <button ref={close} onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-2 text-slate-300 hover:bg-slate-800"><X className="h-5 w-5" /></button>
            </div>
            <div className="grid gap-5 md:grid-cols-3">
              {more.map((g) => (
                <section key={g.title} className={g.wide ? 'md:col-span-3' : undefined}>
                  <h3 className="mb-1 text-sm font-bold text-amber-300">{g.title}</h3>
                  <div className={g.wide ? 'md:grid md:grid-cols-3 md:gap-x-5' : undefined}>{g.items.map((i, n) => (
                    <button key={n} onClick={() => { setOpen(false); i.onPick(); }} aria-current={i.view === view ? 'page' : undefined} className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800 aria-[current=page]:bg-slate-800">
                      <span className="block text-sm font-semibold text-slate-100">{i.label}</span>
                      {i.text && <span className="block text-xs text-slate-400">{i.text}</span>}
                    </button>
                  ))}</div>
                </section>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
