'use client';

// Marketing → Automations → Tell other apps (webhooks.ts).

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Copy, Plus, Power, RotateCcw, Trash2 } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { loadIdentity } from '../packages/storage/src/identity';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import { EventId, EVENTS, example, message, Webhook, WebhookSend } from '../packages/storage/src/webhooks';
import { deleteWebhook, hookRunsHere, runWebhooks, saveWebhook, sendTest, settleHeldSends, switchHookOff, switchHookOn, tryAgain, webhookKey } from '../packages/storage/src/webhookSender';
import { ConnectRelay } from './WebForms';

const btn = 'inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold disabled:opacity-50';
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100';
const when = (iso: string) => new Date(iso).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const name = (e: EventId) => EVENTS.find((x) => x.id === e)?.label ?? e;
const STATUS: Record<WebhookSend['status'], string> = { held: 'Held back', waiting: 'Waiting', sending: 'Sending', sent: 'Delivered', failed: 'Not delivered' };
interface Draft { id?: string; name: string; url: string; events: EventId[]; contactDetails: boolean }

export default function Webhooks() {
  const [data, setData] = useState<{ hooks: Webhook[]; sends: WebhookSend[] } | null>(null);
  const [relay, setRelay] = useState(() => !!loadRelaySettings());
  const [draft, setDraft] = useState<Draft | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const s = liveQuery(() => Promise.all([db.webhooks.toArray(), db.webhookSends.toArray()])).subscribe({ next: ([hooks, sends]) => setData({ hooks, sends }), error: () => setData({ hooks: [], sends: [] }) }); return () => s.unsubscribe(); }, []);
  const run = async (f: () => Promise<string | void>) => { setMsg(null); setBusy(true); try { const t = await f(); if (t) setMsg({ ok: true, text: t }); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  const go = () => { runWebhooks().catch(() => {}); };
  const role = loadIdentity()?.role;
  const allowed = !role || role === 'MD' || role === 'IT';
  if (!data) return null;
  if (!allowed && !data.hooks.length) return null;
  return (
    <section aria-label="Tell other apps" className="space-y-3 border-t border-slate-800 pt-5 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-base font-bold">Tell other apps</h2><p className="max-w-2xl text-xs text-slate-400">Sends a message to an app such as Zapier or Make, or your own code, when something happens here. This is called a webhook. It works while Biscuit CRM is open on the computer that switched it on, and catches up when you open it again. Messages leave your business, so you choose what goes.</p></div>
        {relay && allowed && !draft && <button onClick={() => { setMsg(null); setDraft({ name: '', url: '', events: [], contactDetails: false }); }} className={`${btn} bg-rose-600 text-white`}><Plus className="h-3.5 w-3.5" /> New webhook</button>}
      </div>
      {!allowed && <p className="text-xs text-slate-400">Only the MD or IT can change these.</p>}
      {!relay && allowed && <ConnectRelay onDone={() => setRelay(true)} />}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg border p-3 text-xs ${msg.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'}`}>{msg.text}</p>}
      {draft && <Editor draft={draft} set={setDraft} busy={busy} onCancel={() => setDraft(null)} onSave={() => run(async () => { await saveWebhook(draft); setDraft(null); return 'Saved. Send a test, then switch it on.'; })} />}
      <ul className="space-y-3">{data.hooks.map((h) => {
        const mine = data.sends.filter((s) => s.hookId === h.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), held = mine.filter((s) => s.status === 'held'), failed = mine.filter((s) => s.status === 'failed' && s.tries > 0), here = hookRunsHere(h);
        return (
          <li key={h.id} className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h3 className="text-sm font-bold">{h.name} <span className={`ml-1 rounded border px-1.5 py-0.5 text-[10px] ${here ? 'border-emerald-500/40 text-emerald-300' : 'border-slate-600 text-slate-300'}`}>{here ? 'On' : h.enabled ? 'On, on another computer' : 'Off'}</span></h3><p className="mt-1 text-xs text-slate-400">{h.events.map(name).join('. ')}.{h.contactDetails ? ' Includes email addresses and phone numbers.' : ''}</p></div>
              {allowed && <div className="flex flex-wrap gap-2">
                <button disabled={busy} onClick={() => run(() => sendTest(h.id))} className={`${btn} border border-slate-600`}>Send a test</button>
                {!h.enabled && <button onClick={async () => { setMsg(null); setDraft({ id: h.id, name: h.name, events: h.events, contactDetails: h.contactDetails, url: (await webhookKey(h.id))?.url ?? '' }); }} className={`${btn} border border-slate-600`}>Edit</button>}
                {here ? <button onClick={() => run(async () => { await switchHookOff(h.id); })} className={`${btn} border border-slate-600`}><Power className="h-3.5 w-3.5" /> Switch off</button>
                  : <button onClick={() => { if (!h.enabled || confirm('This is on at another computer. Run it here instead? Switch it off there too, or messages will be sent twice.')) run(async () => { await switchHookOn(h.id); return 'On. Anything that happens from now is sent, usually within a minute.'; }); }} className={`${btn} bg-emerald-600 text-white`}><Power className="h-3.5 w-3.5" /> Switch on</button>}
                {!h.enabled && <button aria-label={`Delete ${h.name}`} onClick={() => { if (confirm(`Delete “${h.name}” and its list of messages?`)) run(() => deleteWebhook(h.id)); }} className={`${btn} border border-slate-600`}><Trash2 className="h-3.5 w-3.5" /></button>}
              </div>}
            </div>
            {h.stopped && <p role="alert" className="text-xs text-amber-300">{h.stopped}</p>}
            {held.length > 0 && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs"><span>{held.length} things happened at once, which looks like an import or a first sync, so nothing was sent.</span><button onClick={() => run(async () => { await settleHeldSends(h.id, false); })} className={`${btn} border border-slate-600`}>Leave them out</button><button onClick={() => run(async () => { await settleHeldSends(h.id, true); go(); })} className={`${btn} bg-amber-500 text-slate-950`}>Send all {held.length}</button></div>}
            {allowed && <Secret id={h.id} />}
            {mine.length > 0 && <details open={failed.length > 0} className="text-xs"><summary className="cursor-pointer text-slate-300">Messages{failed.length ? ` · ${failed.length} not delivered` : ''}</summary><ul className="mt-2 max-h-72 divide-y divide-slate-800 overflow-y-auto">{mine.slice(0, 50).map((s) => (
              <li key={s.id} className="flex items-start justify-between gap-3 py-2"><div className="min-w-0"><p><b>{s.about}</b> · {name(s.event)}</p><p className="text-slate-400">{when(s.sentAt ?? s.createdAt)} · <span className={s.status === 'failed' ? 'text-rose-300' : s.status === 'sent' ? 'text-emerald-300' : ''}>{STATUS[s.status]}</span>{s.result ? `: ${s.result}` : ''}{s.status === 'waiting' && s.tries ? `. Next try ${when(s.dueAt)}` : ''}</p><details><summary className="cursor-pointer text-slate-400">What was in it</summary><pre className="mt-1 whitespace-pre-wrap break-all rounded bg-slate-950 p-2">{JSON.stringify(JSON.parse(s.body), null, 2)}</pre></details></div>{s.status === 'failed' && here && <button onClick={() => run(async () => { await tryAgain(s.id); go(); })} className={`${btn} shrink-0 border border-slate-600`}><RotateCcw className="h-3 w-3" /> Try again</button>}</li>
            ))}</ul></details>}
          </li>
        );
      })}</ul>
    </section>
  );
}

function Secret({ id }: { id: string }) {
  const [said, setSaid] = useState('');
  return <p className="text-xs text-slate-400">For developers: each message is signed, so your code can check it came from you. <button onClick={async () => { const k = await webhookKey(id); if (!k) return setSaid('The secret isn’t on this computer.'); try { await navigator.clipboard.writeText(k.secret); setSaid('Copied. Keep it private.'); } catch { setSaid('Your browser wouldn’t copy it.'); } }} className="inline-flex items-center gap-1 text-slate-300 underline"><Copy className="h-3 w-3" /> Copy the signing secret</button> <span role="status">{said}</span></p>;
}

function Editor({ draft: d, set, busy, onSave, onCancel }: { draft: Draft; set: (d: Draft) => void; busy: boolean; onSave: () => void; onCancel: () => void }) {
  const first = d.events[0];
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(); }} className="space-y-4 rounded-xl border border-slate-700 bg-slate-900/60 p-4 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">Name<input className={input} maxLength={80} value={d.name} onChange={(e) => set({ ...d, name: e.target.value })} placeholder="Paid invoices to my spreadsheet" /></label>
        <label className="block space-y-1">Address the other app gave you<input className={input} type="url" autoComplete="off" value={d.url} onChange={(e) => set({ ...d, url: e.target.value })} placeholder="https://hooks.zapier.com/…" /></label>
      </div>
      <fieldset><legend className="mb-2">Send a message when</legend><div className="grid gap-2 sm:grid-cols-2">{EVENTS.map((x) => <label key={x.id} className="flex items-center gap-2"><input type="checkbox" checked={d.events.includes(x.id)} onChange={(e) => set({ ...d, events: EVENTS.map((y) => y.id).filter((y) => (y === x.id ? e.target.checked : d.events.includes(y))) })} /> {x.label}</label>)}</div></fieldset>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={d.contactDetails} onChange={(e) => set({ ...d, contactDetails: e.target.checked })} /><span>Include customers’ email addresses and phone numbers<span className="block text-xs text-slate-400">Only if the other app needs them. You’re responsible for what it does with people’s details.</span></span></label>
      {first && <div><p className="mb-1 text-xs text-slate-400">What a message looks like, with made-up details:</p><pre aria-label="Example message" className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-950 p-3 text-xs">{JSON.stringify(JSON.parse(message('00000000-0000-0000-0000-000000000000', first, '2027-01-20T10:00:00.000Z', example(first, d.contactDetails))), null, 2)}</pre></div>}
      <div className="flex gap-2"><button disabled={busy} className={`${btn} bg-rose-600 text-white`}>Save</button><button type="button" onClick={onCancel} className={`${btn} border border-slate-600`}>Cancel</button></div>
    </form>
  );
}
