'use client';

// Opening one record from another screen: a message about a job opens that job.
// The screen that shows it picks it up as it loads, or straight away if it's already open.

import { useEffect, useRef } from 'react';

let wanted: { kind: string; id: string } | null = null;
const EVENT = 'biscuit-open-record';
export function openRecord(kind: string, id: string) {
  wanted = { kind, id };
  window.dispatchEvent(new Event(EVENT));
}
/** For a screen with tabs, to show the right one first. */
export function useWanted(kind: string, show: () => void) {
  const latest = useRef(show);
  useEffect(() => { latest.current = show; });
  useEffect(() => {
    const look = () => { if (wanted?.kind === kind) latest.current(); };
    look();
    window.addEventListener(EVENT, look);
    return () => window.removeEventListener(EVENT, look);
  }, [kind]);
}
export function useOpenRecord(kind: string, open: (id: string) => void) {
  const latest = useRef(open);
  useEffect(() => { latest.current = open; });
  useEffect(() => {
    const take = () => { if (wanted?.kind === kind) { const { id } = wanted; wanted = null; latest.current(id); } };
    take();
    window.addEventListener(EVENT, take);
    return () => window.removeEventListener(EVENT, take);
  }, [kind]);
}
