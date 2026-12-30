'use client';

// Which HMRC application Biscuit uses for this business: Biscuit's own, or the
// business's own "in-house" application from the HMRC Developer Hub. The
// secret is sent once to the server, checked with HMRC, and kept encrypted in
// an HttpOnly cookie; the page never sees it again. Guide: docs/hmrc-own-credentials.md.

import React, { useEffect, useState } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';

interface AppInfo { app: { own: boolean; env: 'sandbox' | 'production'; clientIdEnding?: string } | null; sharedAvailable: boolean; redirectUri: string }

const GUIDE = 'https://github.com/b1scu1td3stroy3r/Biscuit-CRM/blob/main/docs/hmrc-own-credentials.md';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white focus:outline-hidden focus:border-emerald-500';

export default function HmrcAppConnection({ onChanged }: { onChanged: () => void }) {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ clientId: '', clientSecret: '', env: 'sandbox' as 'sandbox' | 'production' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = async () => {
    try { setInfo(await (await fetch('/api/auth/hmrc/app', { cache: 'no-store' })).json()); } catch { setInfo(null); }
  };
  useEffect(() => { load(); }, []);

  const send = async (method: 'POST' | 'DELETE') => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch('/api/auth/hmrc/app', { method, headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? JSON.stringify(form) : undefined });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return setMsg({ ok: false, text: d.error || 'That didn’t work.' });
      setForm({ clientId: '', clientSecret: '', env: form.env });
      setOpen(false);
      setMsg({ ok: true, text: method === 'POST' ? `HMRC accepted your ${d.app?.env} application. Now connect to HMRC to grant it authority.` : 'Back to Biscuit CRM’s own HMRC application. Connect to HMRC again.' });
      await load();
      onChanged();
    } finally { setBusy(false); }
  };

  if (!info) return null;
  const a = info.app;

  return (
    <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-slate-300 flex items-center gap-1.5">
          <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
          {a?.own
            ? <>Using <strong className="text-white">your own HMRC application</strong> ({a.env}, client ID ending {a.clientIdEnding}).</>
            : a ? <>Using <strong className="text-white">Biscuit CRM’s HMRC application</strong> ({a.env}).</>
            : <>No HMRC application yet. Add your own to submit returns.</>}
        </p>
        <div className="flex gap-2">
          {a?.own && <button disabled={busy} onClick={() => send('DELETE')} className="px-2.5 py-1 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 font-semibold">{info.sharedAvailable ? 'Use Biscuit CRM’s instead' : 'Remove'}</button>}
          <button onClick={() => { setOpen(!open); setMsg(null); }} className="px-2.5 py-1 rounded-lg border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 font-semibold">{open ? 'Cancel' : a?.own ? 'Change' : 'Use your own HMRC application'}</button>
        </div>
      </div>
      {!a?.own && a?.env === 'sandbox' && (
        <p className="text-slate-500">Biscuit CRM’s application only reaches HMRC’s test service. To file real returns, register your business’s own application with HMRC and add it here. <a href={GUIDE} target="_blank" rel="noopener noreferrer" className="text-sky-300 hover:underline">How to get one</a></p>
      )}
      {open && (
        <div className="space-y-2 pt-2 border-t border-slate-800">
          <p className="text-slate-400">On the HMRC Developer Hub, add this return address to your application first:</p>
          <code className="block bg-slate-900 border border-slate-800 rounded-md px-2 py-1 text-emerald-300 break-all select-all">{info.redirectUri}</code>
          <div className="grid md:grid-cols-[1fr_1fr_140px] gap-2">
            <label className="text-[10px] uppercase font-bold text-slate-500">Client ID<input aria-label="HMRC client ID" autoComplete="off" className={input} value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} /></label>
            <label className="text-[10px] uppercase font-bold text-slate-500">Client secret<input aria-label="HMRC client secret" type="password" autoComplete="off" className={input} value={form.clientSecret} onChange={(e) => setForm({ ...form, clientSecret: e.target.value })} /></label>
            <label className="text-[10px] uppercase font-bold text-slate-500">Service
              <select aria-label="HMRC service" className={input} value={form.env} onChange={(e) => setForm({ ...form, env: e.target.value as 'sandbox' | 'production' })}>
                <option value="sandbox">Sandbox (test)</option><option value="production">Production (live)</option>
              </select>
            </label>
          </div>
          <p className="text-slate-500">Biscuit CRM checks these with HMRC, then keeps them encrypted in this browser where the page can’t read them. Signing out of Biscuit CRM removes them.</p>
          <button disabled={busy || !form.clientId || !form.clientSecret} onClick={() => send('POST')} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5">
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Check and save
          </button>
        </div>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'text-emerald-400' : 'text-rose-400'}>{msg.text}</p>}
    </div>
  );
}
