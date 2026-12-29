'use client';

// Whether this browser can turn speech into words on this computer, and the
// button to get what it needs. Shared by the call console and Biscuit Intelligence.

import React, { useEffect, useRef, useState } from 'react';
import { downloadSpeech, Listening, listeningSupport } from '../packages/storage/src/callGuard';

export function useSpeech() {
  const [support, setSupport] = useState<Listening | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const gone = useRef(false);
  const check = () => listeningSupport().catch((): Listening => ({ state: 'unsupported' })).then((s) => { if (!gone.current) setSupport(s); });
  useEffect(() => { gone.current = false; check(); return () => { gone.current = true; }; }, []);
  const get = async () => {
    if (!support?.lang) return;
    setBusy(true); setFailed(false);
    const ok = await downloadSpeech(support.lang);
    if (gone.current) return;
    await check();
    if (!gone.current) { setBusy(false); setFailed(!ok); }
  };
  return { support, busy, failed, get };
}

export function SpeechNote({ speech }: { speech: ReturnType<typeof useSpeech> }) {
  const { support, busy, failed, get } = speech;
  if (!support || support.state === 'ready') return null;
  if (support.state === 'unsupported') return <p className="text-xs text-slate-400">This browser can’t turn speech into words without sending it to a company’s servers, so Biscuit CRM won’t. Up-to-date Chrome or Edge on a computer may be able to. You can still bring in a transcript from Teams, Zoom or your phone system.</p>;
  if (support.state === 'downloading') return <p className="text-xs text-slate-400">The browser is still downloading its speech recognition. Try again in a few minutes.</p>;
  return (
    <div className="space-y-1 text-xs text-slate-300">
      <p>To write calls down, your browser needs to download its speech recognition once. After that it works on this computer, for free.</p>
      <button type="button" disabled={busy} onClick={get} className="rounded-lg border border-slate-700 px-3 py-1.5 font-bold text-slate-100 hover:bg-slate-800 disabled:opacity-50">{busy ? 'Downloading…' : 'Download it'}</button>
      {failed && <p role="alert" className="text-amber-300">The download didn’t finish.</p>}
    </div>
  );
}
