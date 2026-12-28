'use client';

// The first part of a long list, with a button for the rest. Drawing every row of
// a few thousand freezes the page for a second or two each time the screen opens.
// Searching and filtering still look through everything: only the drawing is cut short.

import React, { useState } from 'react';
import { locale } from '../packages/storage/src/country';

interface Props<T> {
  items: T[];
  /** What's been searched for or chosen. A new search starts from the first part, and clearing it goes back to as much as was showing. */
  on?: string;
  step?: number;
  /** Set when it's the rows of a table: how many columns there are. */
  columns?: number;
  children: (some: T[]) => React.ReactNode;
}

export default function LongList<T>({ items, on = '', step = 100, columns, children }: Props<T>) {
  const [state, setState] = useState({ on, shown: step });
  const shown = state.on === on ? state.shown : step;
  const left = items.length - shown;
  const show = (n: number) => setState({ on, shown: n });
  const number = (n: number) => n.toLocaleString(locale());
  const button = 'rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800';
  const more = left > 0 && (
    <div className="flex flex-wrap items-center justify-center gap-2 p-3 text-xs text-slate-400">
      <span>Showing {number(shown)} of {number(items.length)}</span>
      <button type="button" className={button} onClick={() => show(shown + step)}>Show {number(Math.min(step, left))} more</button>
      {left > step && <button type="button" className={button} onClick={() => show(items.length)}>Show all</button>}
    </div>
  );
  return (
    <>
      {children(left > 0 ? items.slice(0, shown) : items)}
      {more && (columns ? <tr><td colSpan={columns}>{more}</td></tr> : more)}
    </>
  );
}
