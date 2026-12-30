'use client';

// Catches what would otherwise fail silently:
// - a crash while drawing a screen shows a message with "Try again" instead of a blank page
// - a failed save or request that nothing else reported shows a short notice

import React, { useEffect, useState } from 'react';
import BiscuitLogo from './BiscuitLogo';
import { issueUrl } from '../lib/supportLinks';
import { isSaveTrouble } from '../packages/storage/src/saveTrouble';
import pkg from '../package.json';

class ScreenBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Screen crashed:', error, info.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="max-w-xl mx-auto px-6 py-20 text-center space-y-4" role="alert">
        <BiscuitLogo className="w-12 h-12 mx-auto" />
        <h1 className="text-lg font-bold text-white">Something went wrong on this screen</h1>
        <p className="text-sm text-slate-400">What you&apos;d already saved is still in this browser. Anything you were typing may be gone. Try again, or reload the page.</p>
        <p className="text-[11px] text-slate-600 font-mono break-words">{this.state.error.message}</p>
        <div className="flex justify-center gap-2">
          <button onClick={() => this.setState({ error: null })} className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold">Try again</button>
          <button onClick={() => window.location.reload()} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 text-xs font-bold">Reload</button>
        </div>
      </main>
    );
  }
}

/**
 * Round one part of the app, so if it can't be drawn the menus, calls and backups
 * carry on. Going somewhere else (`on` changing) clears it.
 */
export class ScreenGuard extends React.Component<{ on: string; name: string; onClose?: () => void; children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Screen crashed:', this.props.name, error, info.componentStack);
  }
  componentDidUpdate(was: { on: string }) {
    if (this.state.error && was.on !== this.props.on) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    const { name, onClose } = this.props;
    const button = 'rounded-lg px-3 py-1.5 text-xs font-bold';
    return (
      <section role="alert" className={`space-y-2 rounded-2xl border border-rose-500/40 p-5 text-sm text-rose-100 ${onClose ? 'fixed inset-x-3 top-20 z-50 mx-auto max-w-xl bg-rose-950 shadow-2xl' : 'my-4 bg-rose-500/10'}`}>
        <h2 className="font-bold">{name} couldn’t be shown</h2>
        <p>The rest of Biscuit CRM still works, and what you’d already saved is still in this browser. Anything you were typing here may be gone.</p>
        <p className="break-words font-mono text-[11px] text-rose-200">{this.state.error.message}</p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="button" onClick={() => this.setState({ error: null })} className={`${button} bg-rose-500 text-white`}>Try again</button>
          {onClose && <button type="button" onClick={() => { onClose(); this.setState({ error: null }); }} className={`${button} bg-slate-800 text-slate-100`}>Close</button>}
          <a href={issueUrl('problem', { screen: name, version: pkg.version, userAgent: navigator.userAgent })} target="_blank" rel="noopener noreferrer" className="text-xs underline">Report it (public, so leave out customers’ details)</a>
        </div>
      </section>
    );
  }
}

/** Errors that browsers report for things outside Biscuit's control (extensions, blocked scripts). */
const IGNORE = /ResizeObserver|Script error|Load failed for the module|apis\.google\.com|stripe\.com|AbortError|The user aborted/i;

function FailureNotices() {
  const [notes, setNotes] = useState<{ id: number; text: string }[]>([]);
  useEffect(() => {
    let n = 0;
    const show = (text: string) => {
      if (!text || IGNORE.test(text)) return;
      const id = ++n;
      setNotes(list => (list.some(x => x.text === text) ? list : [...list.slice(-2), { id, text }]));
      setTimeout(() => setNotes(list => list.filter(x => x.id !== id)), 9000);
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const r: any = e.reason;
      if (isSaveTrouble(r)) return; // components/SaveTrouble.tsx says it better, and doesn't go away
      show(String(r?.message || r || ''));
    };
    window.addEventListener('unhandledrejection', onRejection);
    return () => window.removeEventListener('unhandledrejection', onRejection);
  }, []);
  if (!notes.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[60] space-y-2 max-w-sm" aria-live="polite">
      {notes.map(n => (
        <div key={n.id} className="p-3 rounded-xl bg-rose-950/90 border border-rose-500/40 text-xs text-rose-100 shadow-xl flex gap-2">
          <span className="flex-1"><b>Something didn’t work:</b> {n.text}</span>
          <button onClick={() => setNotes(l => l.filter(x => x.id !== n.id))} aria-label="Dismiss" className="text-rose-300">✕</button>
        </div>
      ))}
    </div>
  );
}

export default function SafetyNet({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ScreenBoundary>{children}</ScreenBoundary>
      <FailureNotices />
    </>
  );
}
