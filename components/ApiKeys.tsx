'use client';

// Marketing → Automations → Let other apps in: keys for the API (apiDesk.ts).

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Copy, KeyRound, Trash2 } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { ApiSetup, loadApi, makeKey, removeKey, SCOPE_LABEL } from '../packages/storage/src/apiDesk';
import { API_SCOPES, ApiScope } from '../packages/storage/src/apiRelay';
import { loadIdentity } from '../packages/storage/src/identity';
import { loadRelaySettings } from '../packages/storage/src/relayClient';

const btn = 'inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold disabled:opacity-50';
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100';
const when = (iso: string) => new Date(iso).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function ApiKeys() {
  const [data, setData] = useState<ApiSetup | null>(null), [relay, setRelay] = useState(() => loadRelaySettings()), [draft, setDraft] = useState<{ name: string; scopes: ApiScope[]; contactDetails: boolean } | null>(null);
  const [fresh, setFresh] = useState(''), [copied, setCopied] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { const s = liveQuery(loadApi).subscribe({ next: setData, error: () => setData({ keys: [], log: [] }) }), on = () => setRelay(loadRelaySettings()); window.addEventListener('biscuit-relay-settings', on); return () => { s.unsubscribe(); window.removeEventListener('biscuit-relay-settings', on); }; }, []);
  const role = loadIdentity()?.role, allowed = !role || role === 'MD' || role === 'IT';
  if (!data || !allowed) return null;
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  return (
    <section aria-label="Let other apps in" className="space-y-3 border-t border-slate-800 pt-5 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-base font-bold">Let other apps in</h2><p className="max-w-2xl text-xs text-slate-400">For your own code, or a tool such as Zapier or Make: look things up in Biscuit CRM, and add customers, notes and tasks. This is called an API. It goes through your own relay and works while Biscuit CRM is open on this computer. There’s a <a href="https://github.com/b1scu1td3stroy3r/Biscuit-CRM/blob/main/docs/api.md" target="_blank" rel="noopener noreferrer" className="underline">guide for developers</a>.</p></div>
        {relay && !draft && <button onClick={() => { setFresh(''); setError(''); setDraft({ name: '', scopes: [], contactDetails: false }); }} className={`${btn} bg-rose-600 text-white`}><KeyRound className="h-3.5 w-3.5" /> New key</button>}
      </div>
      {!relay && <p className="text-xs text-slate-300">Connect your relay under Tell other apps first.</p>}
      {error && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">{error}</p>}
      {draft && <form onSubmit={(e) => { e.preventDefault(); run(async () => { setFresh(await makeKey(draft)); setCopied(''); setDraft(null); }); }} className="space-y-4 rounded-xl border border-slate-700 bg-slate-900/60 p-4 text-sm">
        <label className="block space-y-1">Which app is it for?<input className={input} maxLength={60} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="My website" /></label>
        <fieldset><legend className="mb-2">What can it do?</legend><div className="grid gap-2 sm:grid-cols-2">{API_SCOPES.map((s) => <label key={s} className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={draft.scopes.includes(s)} onChange={(e) => setDraft({ ...draft, scopes: API_SCOPES.filter((x) => (x === s ? e.target.checked : draft.scopes.includes(x))) })} /> {SCOPE_LABEL[s]}</label>)}</div></fieldset>
        {draft.scopes.some((s) => s.startsWith('customers')) && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={draft.contactDetails} onChange={(e) => setDraft({ ...draft, contactDetails: e.target.checked })} /><span>Send customers’ email addresses, phone numbers and postal addresses<span className="block text-xs text-slate-400">Only if the app needs them. You’re responsible for what it does with people’s details.</span></span></label>}
        <p className="text-xs text-slate-400">It sees every customer, quote or invoice of the kinds you tick, not only yours. It never gets costs, notes or locked fields.</p>
        <div className="flex gap-2"><button disabled={busy} className={`${btn} bg-rose-600 text-white`}>Make the key</button><button type="button" onClick={() => setDraft(null)} className={`${btn} border border-slate-600`}>Cancel</button></div>
      </form>}
      {fresh && <div role="status" className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-xs"><p className="font-bold text-amber-200">Copy this now. Biscuit CRM won’t show it again.</p><p className="break-all rounded bg-slate-950 p-2 font-mono text-slate-200">{fresh}</p><p className="text-slate-300">Anyone with it can do what you’ve allowed, so treat it like a password. Never put it in a web page or on GitHub.</p><div className="flex items-center gap-2"><button onClick={async () => { try { await navigator.clipboard.writeText(fresh); setCopied('Copied.'); } catch { setCopied('Your browser wouldn’t copy it. Select it instead.'); } }} className={`${btn} border border-slate-600`}><Copy className="h-3.5 w-3.5" /> Copy</button><button onClick={() => setFresh('')} className={`${btn} bg-amber-500 text-slate-950`}>I’ve saved it</button><span>{copied}</span></div></div>}
      {data.keys.length > 0 && <ul className="space-y-2">{data.keys.map((k) => <li key={k.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4"><div className="min-w-0"><h3 className="break-words text-sm font-bold">{k.name}</h3><p className="mt-1 text-xs text-slate-400">{k.scopes.map((s) => SCOPE_LABEL[s]).join('. ')}.{k.contactDetails && ' With contact details.'}</p><p className="text-[11px] text-slate-500">Made {when(k.createdAt)}. {k.usedAt ? `Last used ${when(k.usedAt)}.` : 'Not used yet.'} Starts bk_{k.id}</p></div>
        <button disabled={busy} onClick={() => { if (confirm(`Remove the key for “${k.name}”? It stops working straight away, and can’t be brought back.`)) run(() => removeKey(k.id)); }} className={`${btn} border border-slate-600`}><Trash2 className="h-3.5 w-3.5" /> Remove</button></li>)}</ul>}
      {data.log.length > 0 && <details className="text-xs"><summary className="cursor-pointer text-slate-300">What’s been asked for</summary><ul className="mt-2 max-h-72 divide-y divide-slate-800 overflow-y-auto">{data.log.map((l, i) => <li key={i} className="flex flex-wrap justify-between gap-2 py-1.5"><span className="break-all"><b>{l.key}</b> · {l.what}</span><span className={l.status < 300 ? 'text-emerald-300' : 'text-amber-300'}>{when(l.at)} · {l.status < 300 ? 'Done' : `Refused (${l.status})`}</span></li>)}</ul></details>}
    </section>
  );
}
