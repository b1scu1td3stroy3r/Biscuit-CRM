'use client';

// Somebody has changed the business's bank details, approval rules or VAT number, and
// it isn't being used here yet (packages/storage/src/sync/whoChanged.ts).

import React, { useState } from 'react';
import { answerChange, TeamSyncStatus } from '../packages/storage/src/sync/teamSync';
import { inSentence, nameFor, useDevices } from './deviceNames';

const button = 'rounded-lg bg-slate-800 px-3 py-1.5 font-bold text-white hover:bg-slate-700 disabled:opacity-50';

export default function SettingsAsked({ asks }: { asks: NonNullable<TeamSyncStatus['asks']> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), devices = useDevices();
  if (!asks.length) return null;
  const say = async (a: (typeof asks)[number], yes: boolean, who: string) => {
    if (yes && !window.confirm(a.mine
      ? `Use this for everyone?\n\nOnly say yes if you’ve checked with ${inSentence(who)}, in person or by ringing them. A message in Biscuit CRM could be from anybody.`
      : `Use this on this computer?\n\nIt’s for a director or Finance to decide. Only do this if one of them has told you to, in person or by phone. From then on, this computer goes by what ${inSentence(who)} says about this.`)) return;
    setBusy(true); setError('');
    try { await answerChange(a.kind, a.version, yes); } catch (e) { setError(e instanceof Error ? e.message : 'That didn’t work. Try again.'); }
    setBusy(false);
  };
  return (
    <div role="alert" className="space-y-3 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-200">
      {asks.map((a) => { const who = nameFor(a.by, devices) || 'somebody your storage doesn’t name'; return (
        <div key={a.version + a.kind} className="space-y-2">
          <p><b className="[overflow-wrap:anywhere]">{who}</b> has changed this. That’s who your storage says it was, not a name somebody typed. It isn’t being used here yet.</p>
          <ul className="list-disc space-y-1 pl-5">{a.changes.map((c) => <li key={c.what} className="[overflow-wrap:anywhere]">{c.what[0].toUpperCase() + c.what.slice(1)}: <span className="text-slate-300">{c.from || 'blank'}</span> <span aria-hidden>→</span><span className="sr-only"> changed to </span> <b>{c.to || 'blank'}</b></li>)}</ul>
          {a.mine ? <p>If you weren’t expecting it, keep what you had, and speak to them. Don’t ask through Biscuit CRM.</p> : <p>Tell {a.kind === 'departmentTools' ? 'the MD or IT' : 'a director or Finance'}. They can decide for everyone.</p>}
          <div className="flex flex-wrap gap-2">
            {a.mine && <button type="button" disabled={busy} className={button} onClick={() => say(a, false, who)}>Keep what we had</button>}
            <button type="button" disabled={busy} className={button} onClick={() => say(a, true, who)}>{a.mine ? 'It’s right, use it for everyone' : 'I’ve been told to use it here'}</button>
          </div>
        </div>
      ); })}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
