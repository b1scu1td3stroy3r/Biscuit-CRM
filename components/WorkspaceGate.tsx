'use client';

// Stands in front of the whole app. Works out which account is signed in and
// whether the data in this browser is theirs, before anything else loads: no
// records are read, synced, backed up or emailed until it lets the app through.
// The rules are in packages/storage/src/workspace.ts.

import AgreeTerms from './AgreeTerms';
import AppLock from './AppLock';
import { AskPasscode, SetPasscode } from './PasscodeCard';
import ServerPasswordPrompt from './ServerPasswordPrompt';
import { loadLock } from '../lib/appLock';
import { keepCall } from '../packages/storage/src/liveCall';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import SplashPage, { ServerForm } from './SplashPage';
import { fetchApp } from './LazyApp';
import { buildSnapshot, businessRecords } from '../packages/storage/src/driveBackup';
import { connectGoogle, ensureGoogleSession, GOOGLE_CONNECTED_FLAG } from '../packages/storage/src/googleSession';
import { accountOf as savedAccount, Identity, loadIdentity, localIdentity, saveIdentity, serverAccountId, serverFromAccountId, serverIdentity } from '../packages/storage/src/identity';
import { db } from '../packages/storage/src/db';
import { settleHome } from '../packages/storage/src/homeCurrencyStore';
import { SAMPLE_OWNER, seedSampleBusiness } from '../packages/storage/src/sampleBusiness';
import { connectMicrosoft, ensureMicrosoftSession, ENDED_NOTE } from '../packages/storage/src/microsoftSync';
import {
  accessFor, Account, addOwner, currentWorkspace, dropNameOnlyOwners, forgetWorkspace, maskLabel, reloadOnAccountChange, repairWorkspace, requestLink, startSampleWorkspace, startSeparateWorkspace, switchWorkspace, takeLinkRequest, workspaceSettings,
} from '../packages/storage/src/workspace';
import {
  checkWebDavUrl, holdServerPassword, proveServerLogin, savedServer, saveWebDavConfig, WebDavConfig,
} from '../packages/storage/src/sync/webdavStore';

const MS_FLAG = 'biscuit_ms_connected';
type Cloud = 'google' | 'microsoft';

/** Which account the browser is signed in to, straight from Google or Microsoft. */
async function cloudAccount(provider: Cloud): Promise<Account | null> {
  const token = (provider === 'google' ? await ensureGoogleSession() : await ensureMicrosoftSession())?.accessToken;
  if (!token) return null;
  const res = await fetch(provider === 'google' ? 'https://www.googleapis.com/oauth2/v3/userinfo' : 'https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const me = await res.json();
  const id = String((provider === 'google' ? me.sub : me.id) || '');
  const label = String((provider === 'google' ? me.email : me.mail || me.userPrincipalName) || '').toLowerCase();
  return id && label ? { provider, id, label } : null;
}


const PASSCODE_ASKED = 'biscuit_passcode_offered';
/**
 * Someone with only a name and no passcode: offered one, once per workspace. Not
 * on the first visit, when there's nothing to protect yet: the next time they
 * open Biscuit with records in it. The setup checklist offers it before then.
 */
const offerPasscode = () => !currentWorkspace().sample && loadIdentity()?.provider === 'local' && !loadLock().pinHash && !localStorage.getItem(PASSCODE_ASKED);

/** Ends connections the previous person may have left behind, keeping the one just made. */
async function dropOtherConnections(keep: Account['provider']) {
  const post = (q: string) => fetch(`/api/auth/logout${q}`, { method: 'POST' });
  const jobs: Promise<unknown>[] = [post('?provider=company')];
  if (keep !== 'google') { localStorage.removeItem(GOOGLE_CONNECTED_FLAG); jobs.push(post('?provider=google')); }
  if (keep !== 'microsoft') { localStorage.removeItem(MS_FLAG); jobs.push(post('?provider=microsoft')); }
  const done = await Promise.allSettled(jobs);
  // If any of these fail, stop: the last person's tax or card connection could still be live.
  if (done.some((d) => d.status === 'rejected' || !(d.value as Response).ok)) throw new Error('offline');
}

/** Whether they're here because they signed out everywhere, on another computer. Said once. */
function endedNote() {
  try { const was = sessionStorage.getItem(ENDED_NOTE); sessionStorage.removeItem(ENDED_NOTE); return !!was; } catch { return false; }
}

async function signOutCompletely() {
  saveIdentity(null);
  keepCall(null);
  localStorage.removeItem(GOOGLE_CONNECTED_FLAG);
  localStorage.removeItem(MS_FLAG);
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
}

type State =
  | { at: 'checking' }
  | { at: 'signed-out'; error?: string }
  | { at: 'open' }
  /** A typed name isn't proof: the passcode of the workspace it would open comes first. */
  | { at: 'passcode'; settings: Pick<Storage, 'getItem'>; then: () => void }
  | { at: 'ask'; account: Account; owners: Account[] }
  | { at: 'unknown'; account: Account }
  | { at: 'link'; account: Account; asking: Account };

const RESULT_TEXT: Record<string, string> = {
  cancelled: 'Sign-in was cancelled.',
  invalid_state: 'Sign-in could not be verified. Please try again.',
  not_configured: 'That sign-in is not set up on this server yet.',
  error: 'Sign-in failed. Please try again.',
};

export default function WorkspaceGate({ front, children }: { front?: React.ReactNode; children: React.ReactNode }) {
  const [state, setState] = useState<State>({ at: 'checking' });
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  /** The server form, filled in for someone who has to give their password again or prove an account. */
  const [server, setServer] = useState<{ url: string; username?: string; returning?: string } | null>(null);
  /** The server login proven on this page, and a cloud account they had just connected. */
  const proven = useRef<WebDavConfig | null>(null);
  const connecting = useRef<Cloud | null>(null);
  const hasRecords = useRef(false);
  /** Who has been let in, so the terms are agreed to by them. */
  const who = useRef<Account | null>(null);
  const [, redraw] = useState(0);

  /** Decides what this account may open. `fresh` means they signed in just now. */
  const enter = useCallback(async (account: Account, fresh: boolean) => {
    if (account.provider === 'server' && (!proven.current || serverAccountId(proven.current) !== account.id)) throw new Error('Sign in to your server first.');
    if (currentWorkspace().sample) await seedSampleBusiness();
    if (await settleHome()) return window.location.reload();
    who.current = account;
    const records = businessRecords(await buildSnapshot());
    hasRecords.current = records > 0;
    const access = accessFor(account, records);
    if (access.kind === 'claim') addOwner(account);
    if (access.kind === 'claim' || access.kind === 'open') {
      addOwner(account); // fills in the account ID if only the email was known
      adoptServer(account);
      const asking = fresh ? takeLinkRequest() : null;
      return setState(asking ? { at: 'link', account, asking } : { at: 'open' });
    }
    // Anything else means the last person here was someone else.
    // Google and Microsoft identities are saved again by the app once it opens; the others are already this person's.
    if (account.provider === 'google' || account.provider === 'microsoft') saveIdentity(null);
    await dropOtherConnections(account.provider);
    if (access.kind === 'switch' || (access.kind === 'other' && access.empty)) {
      if (access.kind === 'switch') switchWorkspace(access.to); else startSeparateWorkspace(account);
      return window.location.reload();
    }
    setState(access.kind === 'other' ? { at: 'ask', account, owners: access.owners } : { at: 'unknown', account });
  }, []);

  /** Backups and team sync use the server they signed in to, unless this workspace already has a different one. */
  function adoptServer(account: Account) {
    const c = proven.current;
    if (account.provider !== 'server' || !c) return;
    const now = savedServer();
    if (!now || (now.url === c.url && now.username === c.username)) saveWebDavConfig(c);
  }

  /** Opens the workspace for a server account that has just been checked. */
  const enterServer = useCallback(async (c: WebDavConfig, account: Account) => {
    proven.current = c;
    holdServerPassword(c);
    const cloud = connecting.current;
    connecting.current = null;
    if (cloud && accessFor(account, 1).kind === 'open') {
      const other = await cloudAccount(cloud).catch(() => null);
      if (other) addOwner(other);
    }
    await enter(account, true);
  }, [enter]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      repairWorkspace();
      const params = new URLSearchParams(window.location.search);
      const result = params.get('google') || params.get('microsoft');
      const fresh: Cloud | null = params.get('google') === 'connected' ? 'google' : params.get('microsoft') === 'connected' ? 'microsoft' : null;
      if (fresh) localStorage.setItem(fresh === 'google' ? GOOGLE_CONNECTED_FLAG : MS_FLAG, '1');
      const saved = loadIdentity();
      // Leaving the sample business, by signing out or by signing in to a real account: delete it, then carry on as normal.
      if (currentWorkspace().sample && (fresh || saved?.provider !== 'local' || saved.name !== SAMPLE_OWNER)) {
        await dropOtherConnections(fresh || 'local');
        await db.delete();
        forgetWorkspace();
        if (fresh) saveIdentity(null);
        return window.location.reload();
      }
      savedServer(); // takes a password saved by an earlier version out of storage

      // An account on their own server: the server has to agree again each time the page opens. That includes
      // the reload that opens a different workspace, because the password is never stored to carry it across.
      if (saved?.provider === 'server') {
        const at = serverFromAccountId(saved.accountId!);
        connecting.current = fresh;
        setServer(at && { ...at, returning: saved.name });
        return setState({ at: 'signed-out', error: result && !fresh ? RESULT_TEXT[result] || RESULT_TEXT.error : undefined });
      }

      // Someone already signed in, perhaps connecting their other cloud account from inside the app.
      if (saved && fresh !== saved.provider) {
        const me = savedAccount(saved);
        // An older sign-in: whoever was signed in when Biscuit was updated owns what's here.
        if (accessFor(me, 1).kind === 'unknown') addOwner(me);
        const mine = accessFor(me, 1).kind === 'open';
        if (mine && fresh) {
          // Their backups go to this account too, so it may open the same data here.
          const other = await cloudAccount(fresh).catch(() => null);
          if (other) addOwner(other);
        }
        if (mine && saved.provider !== 'local' && !saved.accountId) {
          // Learn the permanent ID in the background; the email was only a stand-in.
          cloudAccount(saved.provider).then((a) => { if (a && a.label === saved.email.toLowerCase()) { addOwner(a); const now = loadIdentity(); if (now) saveIdentity({ ...now, accountId: a.id }); } }).catch(() => {});
        }
        return enter(me, false);
      }

      const check: Cloud | null = fresh ?? (localStorage.getItem(GOOGLE_CONNECTED_FLAG) === '1' ? 'google' : localStorage.getItem(MS_FLAG) === '1' ? 'microsoft' : null);
      const account = check ? await cloudAccount(check).catch(() => null) : null;
      if (!account) {
        if (fresh) saveIdentity(null); // can't tell who this is, so don't assume it's the last person
        if (result) window.history.replaceState(null, '', window.location.pathname);
        return setState({ at: 'signed-out', error: fresh ? 'Signed in, but Biscuit CRM could not check which account it was. Try again.' : endedNote() ? 'You signed out everywhere, so this computer was signed out too. Your records are still here: sign in again to open them.' : result ? RESULT_TEXT[result] || RESULT_TEXT.error : undefined });
      }
      // An owner from before owners were kept: the last Google account used here.
      const hint = localStorage.getItem('biscuit_crm_user_email');
      if (hint && accessFor(account, 1).kind === 'unknown') addOwner({ provider: 'google', label: hint });
      await enter(account, true);
    })().catch(() => setState({ at: 'signed-out', error: 'Biscuit CRM could not finish signing you in. Check your connection and try again.' }));
  }, [enter]);

  useEffect(() => reloadOnAccountChange(), []);

  // Fetch the app alongside the checks for someone who's been here before; anyone else sees the front page.
  useEffect(() => { if ('returning' in document.documentElement.dataset) fetchApp().catch(() => {}); }, []);
  useEffect(() => { if (state.at === 'signed-out') delete document.documentElement.dataset.returning; }, [state.at]);

  const run = (fn: () => Promise<void> | void) => async () => {
    setBusy(true);
    try { await fn(); } catch (e) {
      setBusy(false);
      setState({ at: 'signed-out', error: e instanceof Error && e.message !== 'offline' ? e.message : 'Biscuit CRM could not finish that. Check your connection and try again.' });
    }
  };
  const goBack = run(async () => { await signOutCompletely(); window.location.replace('/'); });
  const separate = (a: Account) => run(() => { startSeparateWorkspace(a); window.location.reload(); });
  /** Runs `then` straight away, or once the passcode of that workspace has been entered. */
  const withPasscode = (workspaceId: string | undefined, then: () => void) => {
    const settings = workspaceSettings(workspaceId);
    if (loadLock(settings).pinHash) setState({ at: 'passcode', settings, then }); else then();
  };
  const signInLocal = (name: string, role: Identity['role'] & string, soleTrader: boolean) => {
    const who = localIdentity(name, role, soleTrader);
    const access = accessFor(savedAccount(who), 1);
    const go = run(async () => {
      saveIdentity(who);
      await enter(savedAccount(who), true);
      setBusy(false);
    });
    // Nothing is saved until the passcode is right, so reloading doesn't get round it.
    if (access.kind === 'open' || access.kind === 'switch') withPasscode(access.kind === 'switch' ? access.to : undefined, go); else go();
  };
  /** The made-up business, in a workspace of its own. */
  const trySample = run(() => {
    startSampleWorkspace(savedAccount(localIdentity(SAMPLE_OWNER, 'MD', true)));
    saveIdentity(localIdentity(SAMPLE_OWNER, 'MD', true));
    window.location.reload();
  });
  const signInServer = (f: ServerForm) => run(async () => {
    const c = { url: checkWebDavUrl(f.url), username: f.username.trim(), password: f.password };
    await proveServerLogin(c);
    const was = loadIdentity();
    const who = was?.provider === 'server' && was.accountId === serverAccountId(c) ? was : serverIdentity(c, f.name, f.role, f.soleTrader);
    saveIdentity(who);
    await enterServer(c, savedAccount(who));
    setBusy(false);
  })();
  /** Opens data that has no proven owner. A server account then takes over from the typed name. */
  const claim = (a: Account) => withPasscode(undefined, () => {
    who.current = a;
    addOwner(a);
    if (a.provider === 'server') dropNameOnlyOwners();
    adoptServer(a);
    setState({ at: 'open' });
  });

  if (state.at === 'open' && hasRecords.current && offerPasscode()) return <SetPasscode onDone={() => { localStorage.setItem(PASSCODE_ASKED, '1'); redraw((n) => n + 1); }} />;
  if (state.at === 'open') return <AppLock onSignOut={async () => { await signOutCompletely(); window.location.replace('/'); }}><AgreeTerms who={currentWorkspace().sample ? null : who.current} hasRecords={hasRecords.current} onSignOut={goBack}>{children}<ServerPasswordPrompt /></AgreeTerms></AppLock>;
  if (state.at === 'passcode') return <AskPasscode settings={state.settings} onRight={state.then} onBack={goBack} />;
  if (state.at === 'checking' || state.at === 'signed-out') {
    return (
      <SplashPage
        // Choosing another way in means whoever was signed in before has gone.
        onGoogle={() => { saveIdentity(null); connectGoogle(); }}
        onMicrosoft={() => { saveIdentity(null); connectMicrosoft(); }}
        onLocal={signInLocal}
        onSample={trySample}
        onServer={signInServer}
        server={server}
        checking={state.at === 'checking'}
        pending={busy}
        front={front}
        identity={null}
        onChooseRole={() => {}}
        onSignOut={goBack}
        error={state.at === 'signed-out' ? state.error : null}
      />
    );
  }

  const button = 'w-full text-left px-4 py-3 rounded-xl border disabled:opacity-50';
  const plain = `${button} bg-slate-950 border-slate-700 hover:border-amber-500/60`;
  const strong = `${button} bg-amber-500 border-amber-500 hover:bg-amber-400 text-slate-950`;
  const small = 'block text-xs opacity-80 mt-0.5';
  const clouds = state.at === 'ask' ? state.owners.filter((o) => o.provider !== 'local') : [];
  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center px-6 py-14">
      <section className="w-full max-w-lg p-6 rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl space-y-4" aria-label="Whose data is this">
        <h1 className="text-lg font-bold flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-amber-400" />
          {state.at === 'link' ? 'Let another account open your data?' : state.at === 'ask' ? 'This browser has someone else’s Biscuit CRM data' : 'There’s Biscuit CRM data in this browser already'}
        </h1>
        {state.at === 'link' ? (
          <>
            <p className="text-sm text-slate-300">You’re signed in as {state.account.label}. <strong>{state.asking.label}</strong> asked to open the same data on this computer. Only say yes if that account is yours, or you want its owner to see everything here.</p>
            <button disabled={busy} className={strong} onClick={() => { addOwner(state.asking); setState({ at: 'open' }); }}><strong>Yes, they can open it</strong><span className={small}>From now on, either account opens this data in this browser.</span></button>
            <button disabled={busy} className={plain} onClick={() => setState({ at: 'open' })}><strong>No</strong><span className={small}>Carry on as {state.account.label}. Nothing is shared.</span></button>
          </>
        ) : (
          <>
            <p className="text-sm text-slate-300">
              You’re signed in as {state.account.label}. {state.at === 'ask'
                ? <>The data here belongs to {state.owners.map(maskLabel).join(' and ')}, so Biscuit CRM hasn’t opened it, and won’t sync it or back it up to your account.</>
                : 'It’s from before Biscuit CRM kept track of whose data was whose, so it hasn’t been opened yet.'}
            </p>
            <button disabled={busy} className={strong} onClick={separate(state.account)}><strong>Start separately</strong><span className={small}>Your own empty workspace. The other data stays as it is, hidden from you.</span></button>
            {state.at === 'unknown' && (
              <button disabled={busy} className={plain} onClick={() => claim(state.account)}><strong>It’s mine: open it</strong><span className={small}>Only if you’ve used Biscuit CRM in this browser before.</span></button>
            )}
            {state.at === 'ask' && !clouds.length && (
              <button disabled={busy} className={plain} onClick={() => claim(state.account)}><strong>It’s my data too: open it</strong><span className={small}>{loadLock().pinHash ? 'You’ll need its passcode.' : 'It was made without an account, so Biscuit CRM can’t check. Only say so if it’s yours.'}{state.account.provider === 'server' && ' From then on it opens with your server sign-in, not by typing a name.'}</span></button>
            )}
            {clouds.length > 0 && state.account.provider === 'local' && <p className="text-xs text-slate-400">Is it yours? Go back and sign in with {clouds.map(maskLabel).join(' or ')}. A typed name can’t open it.</p>}
            {state.at === 'ask' && state.account.provider !== 'local' && clouds.map((o) => (
              <button key={`${o.provider}${o.label}`} disabled={busy} className={plain} onClick={run(async () => { const a = state.account; await signOutCompletely(); requestLink(a); if (o.provider === 'google') connectGoogle(); else if (o.provider === 'microsoft') connectMicrosoft(); else { const at = serverFromAccountId(o.id || ''); setServer(at && { url: at.url }); setBusy(false); setState({ at: 'signed-out' }); } })}>
                <strong>It’s my data too</strong><span className={small}>Sign in to {maskLabel(o)} {o.provider === 'google' ? '(Google) ' : o.provider === 'microsoft' ? '(Microsoft) ' : ''}to prove it. After that, either account opens it.</span>
              </button>
            ))}
            <button disabled={busy} className="text-xs text-slate-400 underline hover:text-slate-200 disabled:opacity-50" onClick={goBack}>Go back and sign out</button>
          </>
        )}
        {busy && <p className="text-xs text-slate-400 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> One moment…</p>}
      </section>
    </main>
  );
}
