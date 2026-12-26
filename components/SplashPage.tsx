'use client';

// The front door: what Biscuit is, and sign-in with Google or Microsoft.
// Nothing else in the app shows until someone has signed in.

import React from 'react';
import { Cloud, Loader2, Lock, PhoneCall, PoundSterling, Server, Users } from 'lucide-react';
import type { DepartmentRole } from '../packages/storage/src/db';
import type { Identity } from '../packages/storage/src/identity';
import BiscuitLogo from './BiscuitLogo';
import { DONATE_URL } from '../lib/supportLinks';

export interface ServerForm { url: string; username: string; password: string; name: string; role: DepartmentRole; soleTrader: boolean }

interface Props {
  onGoogle: () => void;
  onMicrosoft: () => void;
  /** No cloud account: data stays on this device, or a folder or server chosen later. */
  onLocal: (name: string, role: DepartmentRole, soleTrader: boolean) => void;
  /** Opens a made-up business to look around. */
  onSample?: () => void;
  /** An account on the business's own server. Left out where that can't be offered. */
  onServer?: (form: ServerForm) => void;
  /** Opens the server form filled in. `returning` is who is still signed in and only needs to give their password again. */
  server?: { url: string; username?: string; returning?: string } | null;
  /** Signed in, but working out who they are. */
  pending: boolean;
  /** Signed in, but the role couldn't be detected: ask. */
  identity: Identity | null;
  onChooseRole: (role: DepartmentRole) => void;
  onSignOut: () => void;
  error?: string | null;
}

const ROLES: Array<[DepartmentRole, string]> = [
  ['MD', 'Owner or Managing Director'],
  ['Sales', 'Sales'],
  ['Finance', 'Finance and accounts'],
  ['Operations', 'Operations and dispatch'],
  ['Procurement', 'Procurement and stock'],
  ['Customer Services', 'Customer services'],
  ['HR', 'HR and people'],
  ['Marketing', 'Marketing'],
  ['IT', 'IT and systems'],
];

const FEATURES = [
  { icon: Users, title: 'Customers and pipeline', text: 'Leads to loyal customers, with Companies House lookup, projects and a team newsfeed.' },
  { icon: PoundSterling, title: 'Finance and VAT', text: 'Invoices, a double-entry ledger, VAT returns sent to HMRC, and Bacs supplier payments.' },
  { icon: PhoneCall, title: 'Calls', text: 'Click to dial, pop-ups when customers ring, call logs and recordings saved to your own cloud.' },
  { icon: Cloud, title: 'Your storage, not ours', text: 'Data stays in your browser and your own Google Drive or OneDrive. No Biscuit database.' },
];

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="w-4 h-4" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.3-.4-3.5z" />
    </svg>
  );
}

function MicrosoftMark() {
  return (
    <svg viewBox="0 0 23 23" className="w-4 h-4" aria-hidden="true">
      <path fill="#f25022" d="M1 1h10v10H1z" />
      <path fill="#7fba00" d="M12 1h10v10H12z" />
      <path fill="#00a4ef" d="M1 12h10v10H1z" />
      <path fill="#ffb900" d="M12 12h10v10H12z" />
    </svg>
  );
}

export default function SplashPage({ onGoogle, onMicrosoft, onLocal, onSample, onServer, server, pending, identity, onChooseRole, onSignOut, error }: Props) {
  const [local, setLocal] = React.useState<null | { name: string; soleTrader: boolean; role: DepartmentRole }>(null);
  const [own, setOwn] = React.useState<null | ServerForm>(null);
  React.useEffect(() => {
    if (server) { setLocal(null); setOwn((o) => ({ name: '', role: 'Sales', soleTrader: false, password: '', ...o, url: server.url, username: server.username || '' })); }
  }, [server]);
  const back = server?.returning;
  const field = 'w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100';
  const choosing = !!identity && !identity.role;
  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <div className="max-w-5xl mx-auto px-6 py-14 md:py-20 grid md:grid-cols-[1.2fr_1fr] gap-12 items-start">
        <section className="space-y-6">
          <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight flex items-center gap-3">
            <BiscuitLogo className="w-12 h-12 md:w-14 md:h-14" /> Biscuit CRM
          </h1>
          <p className="text-lg text-slate-300 leading-relaxed">
            One free app for running a business: customers, finance, VAT, stock, calls and your team, kept in the Google Workspace or Microsoft 365 storage you already pay for.
          </p>
          <div className="grid sm:grid-cols-2 gap-4">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <div key={title} className="p-4 rounded-xl bg-slate-900/60 border border-slate-800">
                <Icon className="w-5 h-5 text-amber-400" />
                <h2 className="mt-2 text-sm font-bold">{title}</h2>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">{text}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500">
            Open source and free, permanently. Early release: keep your Drive or OneDrive backups switched on.{' '}
            <a href="https://github.com/b1scu1td3stroy3r/Biscuit-CRM" target="_blank" rel="noopener noreferrer" className="underline hover:text-slate-300">See the code</a>
            {' · '}<a href="/privacy" className="underline hover:text-slate-300">Privacy</a>
            {' · '}<a href="/terms" className="underline hover:text-slate-300">Terms</a>
            {' · '}<a href={DONATE_URL} target="_blank" rel="noopener noreferrer" className="underline hover:text-slate-300">Chip in</a>
          </p>
        </section>

        <section className="p-6 rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl space-y-4 md:mt-16">
          {pending ? (
            <div className="py-10 text-center space-y-3">
              <Loader2 className="w-6 h-6 animate-spin mx-auto text-amber-400" />
              <p className="text-sm text-slate-300">Signing you in…</p>
            </div>
          ) : choosing ? (
            <div className="space-y-3">
              <div>
                <h2 className="text-lg font-bold">Welcome, {identity!.name.split(' ')[0]}</h2>
                <p className="text-xs text-slate-400 mt-1">
                  {identity!.provider === 'google'
                    ? 'Google doesn’t share job titles with apps like Biscuit, so choose your role. You can change it later.'
                    : identity!.jobTitle
                      ? `Biscuit couldn’t match your job title (“${identity!.jobTitle}”) to a department, so choose your role.`
                      : 'Your Microsoft account has no job title set, so choose your role.'}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {ROLES.map(([role, label]) => (
                  <button key={role} onClick={() => onChooseRole(role)} className="text-left px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 hover:border-amber-500/60 text-sm">
                    {label}
                  </button>
                ))}
              </div>
              <button onClick={onSignOut} className="text-xs text-slate-500 underline hover:text-slate-300">Use a different account</button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold">Sign in</h2>
                <p className="text-xs text-slate-400 mt-1">Use the account your business data lives in.</p>
              </div>
              {error && <p className="text-xs text-rose-400">{error}</p>}
              <button onClick={onGoogle} className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl bg-white text-slate-900 font-semibold text-sm hover:bg-slate-100">
                <GoogleMark /> Continue with Google
              </button>
              <button onClick={onMicrosoft} className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white font-semibold text-sm hover:bg-slate-700">
                <MicrosoftMark /> Continue with Microsoft
              </button>
              {onServer && (!own ? (
                <button onClick={() => { setLocal(null); setOwn({ url: '', username: '', password: '', name: '', role: 'Sales', soleTrader: false }); }} className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white font-semibold text-sm hover:bg-slate-800">
                  <Server className="w-4 h-4 text-amber-400" /> Sign in with your own server
                </button>
              ) : (
                <form onSubmit={(e) => { e.preventDefault(); onServer(own); }} className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5 text-xs" aria-label="Sign in with your own server">
                  <p className="text-slate-400">{back ? `Welcome back, ${back.split(' ')[0]}. Biscuit doesn’t keep your server password, so enter it again to open your data.` : 'Your Nextcloud, NAS or other WebDAV account. Needs a copy of Biscuit that your business runs itself.'}</p>
                  <input required readOnly={!!back} value={own.url} onChange={(e) => setOwn({ ...own, url: e.target.value })} placeholder="Folder address, starting https://" aria-label="Folder address" className={field} />
                  <input required readOnly={!!back} value={own.username} onChange={(e) => setOwn({ ...own, username: e.target.value })} placeholder="Username" aria-label="Username" autoComplete="username" className={field} />
                  <input required autoFocus={!!back} type="password" value={own.password} onChange={(e) => setOwn({ ...own, password: e.target.value })} placeholder="App password" aria-label="App password" autoComplete="current-password" className={field} />
                  {!back && (
                    <>
                      <input required value={own.name} onChange={(e) => setOwn({ ...own, name: e.target.value })} placeholder="Your name" aria-label="Your name" autoComplete="name" className={field} />
                      <select value={own.soleTrader ? 'sole' : own.role} onChange={(e) => setOwn(e.target.value === 'sole' ? { ...own, soleTrader: true } : { ...own, soleTrader: false, role: e.target.value as DepartmentRole })} aria-label="Your role" className={field}>
                        <option value="sole">Just me: I run the business</option>
                        {ROLES.map(([role, label]) => <option key={role} value={role}>{label}</option>)}
                      </select>
                    </>
                  )}
                  <div className="flex gap-2 justify-end">
                    <button type="button" onClick={() => { setOwn(null); if (back) onSignOut(); }} className="px-3 py-1.5 text-slate-400 hover:text-white">{back ? 'Use a different account' : 'Back'}</button>
                    <button className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold">Sign in</button>
                  </div>
                  <p className="text-[11px] text-slate-500">Your password goes only to your own server and is forgotten when this page closes. Roles only shape the screens; your server decides which files you can open.</p>
                </form>
              ))}
              {onSample && !own && !local && (
                <button onClick={onSample} className="w-full px-4 py-2.5 rounded-xl border border-amber-500/50 text-amber-200 font-semibold text-sm hover:bg-amber-500/10">
                  Look around with sample data
                  <span className="block text-xs font-normal text-slate-400">No sign-in. A made-up business you can try anything in.</span>
                </button>
              )}
              {!local ? (
                <button onClick={() => { setOwn(null); setLocal({ name: '', soleTrader: true, role: 'Sales' }); }} className="w-full text-xs text-slate-400 hover:text-slate-200 underline">
                  Use without a Google or Microsoft account
                </button>
              ) : (
                <form onSubmit={(e) => { e.preventDefault(); onLocal(local.name, local.role, local.soleTrader); }} className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5 text-xs" aria-label="Use without an account">
                  <p className="text-slate-400">Your data stays in this browser. Add a folder, network drive or your own server for backups and sharing under Backups and Team sync.</p>
                  <input autoFocus required value={local.name} onChange={(e) => setLocal({ ...local, name: e.target.value })} placeholder="Your name" aria-label="Your name" className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100" />
                  <label className="flex gap-2 items-start text-slate-300"><input type="radio" checked={local.soleTrader} onChange={() => setLocal({ ...local, soleTrader: true })} className="mt-0.5" /> Just me: I run the business (full control)</label>
                  <label className="flex gap-2 items-start text-slate-300"><input type="radio" checked={!local.soleTrader} onChange={() => setLocal({ ...local, soleTrader: false })} className="mt-0.5" /> I work in a team that shares a network folder</label>
                  {!local.soleTrader && (
                    <select value={local.role} onChange={(e) => setLocal({ ...local, role: e.target.value as DepartmentRole })} aria-label="Your department" className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100">
                      {ROLES.map(([role, label]) => <option key={role} value={role}>{label}</option>)}
                    </select>
                  )}
                  <div className="flex gap-2 justify-end">
                    <button type="button" onClick={() => setLocal(null)} className="px-3 py-1.5 text-slate-400 hover:text-white">Back</button>
                    <button className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold">Continue</button>
                  </div>
                  <p className="text-[11px] text-slate-500">Roles only shape the screens. On a shared folder, who can open what is decided by the folder&apos;s network permissions.</p>
                </form>
              )}
              <div className="text-[11px] text-slate-500 space-y-1.5 pt-2 border-t border-slate-800">
                <p className="flex gap-1.5"><Lock className="w-3.5 h-3.5 shrink-0 mt-px" /> Biscuit only asks for its own files in your Drive or OneDrive, not everything in them.</p>
                <p>Personal accounts (Gmail, Outlook.com and similar) are set up as a sole trader with full control. Work accounts start in the department that matches your job title where your Microsoft account has one.</p>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
