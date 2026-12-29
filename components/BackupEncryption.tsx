'use client';

// Turning on encrypted backups, and looking after them (packages/storage/src/backupLock.ts).
// Nothing is switched on until the passphrase and recovery key have both opened a test backup.

import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, LockKeyhole } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { BACKUP_LOCK_EVENT, BackupLock, checkSecret, newLock, NewLock, passphraseProblem, savedBackupLock, tidyPassphrase, turnOffLock, turnOnLock } from '../packages/storage/src/backupLock';
import { buildSnapshot } from '../packages/storage/src/driveBackup';
import { isSample } from '../packages/storage/src/workspace';

const input = 'mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-normal text-slate-100 focus:border-emerald-400 focus:outline-hidden';
const label = 'block text-xs font-semibold text-slate-200';
const main = 'rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50';
const plain = 'rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50';

function Secret({ name, value, onChange, auto = 'off', focus }: { name: string; value: string; onChange: (v: string) => void; auto?: string; focus?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label className={label}>{name}
        <input type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={auto} spellCheck={false} autoCapitalize="off" autoFocus={focus} className={input} />
      </label>
      <button type="button" onClick={() => setShow(!show)} aria-label={`${show ? 'Hide' : 'Show'}: ${name}`} className="mt-1 text-[11px] text-slate-400 underline hover:text-slate-200">{show ? 'Hide' : 'Show'}</button>
    </div>
  );
}

/** Asked for when someone restores an encrypted backup. */
export function UnlockBackup({ from, busy, error, onOpen, onCancel }: { from: string; busy: boolean; error: string; onOpen: (secret: string) => void; onCancel: () => void }) {
  const [secret, setSecret] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (secret.trim()) onOpen(secret); }} aria-label="Open an encrypted backup" className="space-y-3 rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-3">
      <p className="flex items-start gap-2 text-xs text-slate-200"><LockKeyhole className="h-4 w-4 shrink-0 text-emerald-400" /> The backup {from} is encrypted.</p>
      <Secret name="Backup passphrase or recovery key" value={secret} onChange={setSecret} focus />
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex gap-2">
        <button disabled={busy || !secret.trim()} className={main}>{busy ? 'Opening…' : 'Open it'}</button>
        <button type="button" onClick={onCancel} className={plain}>Cancel</button>
      </div>
    </form>
  );
}

type Step = 'idle' | 'choose' | 'save' | 'prove' | 'check' | 'off';

export default function BackupEncryption({ hasGoogle, onBinReadable }: { hasGoogle: boolean; onBinReadable: () => void }) {
  const [lock, setLock] = useState<BackupLock | null>(null);
  const [broken, setBroken] = useState('');
  const [step, setStep] = useState<Step>('idle');
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [typedKey, setTypedKey] = useState('');
  const [made, setMade] = useState<NewLock | null>(null);
  const [keepSheet, setKeepSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => { savedBackupLock().then((l) => { setLock(l); setBroken(''); }).catch((e) => { setLock(null); setBroken(e.message); }); }, []);
  useEffect(() => { load(); window.addEventListener(BACKUP_LOCK_EVENT, load); return () => window.removeEventListener(BACKUP_LOCK_EVENT, load); }, [load]);

  /** Drops everything typed or shown, so it isn't left on the screen or in memory. */
  const reset = (next: Step = 'idle') => { setStep(next); setPass(''); setAgain(''); setTypedKey(''); setMade(null); setKeepSheet(false); };
  const go = async (fn: () => Promise<void>) => {
    setBusy(true); setSay(null);
    try { await fn(); } catch (e) { setSay({ ok: false, text: e instanceof Error ? e.message : 'That didn’t work.' }); } finally { setBusy(false); }
  };

  const choose = (e: React.FormEvent) => { e.preventDefault(); go(async () => {
    const problem = passphraseProblem(pass);
    if (problem) throw new Error(problem);
    if (tidyPassphrase(pass) !== tidyPassphrase(again)) throw new Error('The two passphrases don’t match.');
    setMade(await newLock(pass));
    setPass(''); setAgain(''); setStep('save');
  }); };
  const prove = (e: React.FormEvent) => { e.preventDefault(); go(async () => {
    const changing = !!lock;
    await turnOnLock(made!, { passphrase: pass, recovery: typedKey }, JSON.stringify(await buildSnapshot()), keepSheet);
    reset();
    setSay({ ok: true, text: `${changing ? 'Changed' : 'Backups are now encrypted'}, and both ways back in were tested. Press Back up now to make the first one.${changing ? ' Older encrypted backups still need the old passphrase or recovery key, so keep those too.' : ' Older backups are still readable: choose Bin the readable backups once there’s an encrypted one.'}` });
  }); };
  const download = () => {
    const url = URL.createObjectURL(new Blob([`Biscuit CRM backup recovery key\r\n\r\n${made!.recovery}\r\n\r\nFor key ${made!.lock.keyId}, made ${new Date().toLocaleDateString(locale())}.\r\n\r\nThis opens your encrypted backups if you forget the passphrase. Anyone who has it can open them too, so don't keep it in the same Drive, OneDrive or folder as the backups. Print it, then delete this file.\r\n`], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `biscuit-recovery-key-${made!.lock.keyId}.txt`; a.click();
    URL.revokeObjectURL(url);
  };

  if (isSample()) return null;
  return (
    <section aria-labelledby="enc-h" className="space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
      <h4 id="enc-h" className="flex items-center gap-2 text-sm font-bold text-slate-100"><LockKeyhole className={`h-4 w-4 ${lock ? 'text-emerald-400' : 'text-amber-400'}`} /> {lock ? 'Backups are encrypted' : 'Encrypt my backups'}</h4>

      {broken && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-rose-200">{broken}</p>}

      {step === 'idle' && !lock && (
        <>
          <p>Backups are ordinary files, so anyone who can open that Drive, OneDrive, folder or server can read your whole business. Encrypting them means they need your passphrase too.</p>
          <button type="button" onClick={() => { setSay(null); reset('choose'); }} className={main}>Set it up</button>
        </>
      )}

      {step === 'idle' && lock && (
        <>
          <p>Key <span className="font-mono text-slate-100">{lock.keyId}</span>, on this browser since {new Date(lock.since).toLocaleDateString(locale())}. Automatic backups don’t need the passphrase, but restoring does.{hasGoogle && !lock.keepSheet ? ' Customers are no longer copied to a Google Sheet. The old sheets are still in your Drive: delete “Biscuit_CRM_Pipeline_Master” and “Biscuit_CRM_Audit_Ledger” there if you don’t need them.' : ''}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { setSay(null); reset('check'); }} className={plain}>Check I still know it</button>
            <button type="button" onClick={() => { setSay(null); reset('choose'); }} className={plain}>Change passphrase</button>
            <button type="button" onClick={onBinReadable} className={plain}>Bin the readable backups</button>
            <button type="button" onClick={() => { setSay(null); reset('off'); }} className={plain}>Turn off</button>
          </div>
        </>
      )}

      {step === 'choose' && (
        <form onSubmit={choose} aria-label="Choose a passphrase" className="space-y-3">
          <p><strong className="text-slate-100">1 of 3.</strong> Choose a passphrase you don’t use anywhere else. Four or five words that don’t go together work well.</p>
          <Secret name="Passphrase (at least 15 characters)" value={pass} onChange={setPass} auto="new-password" focus />
          <Secret name="Passphrase again" value={again} onChange={setAgain} auto="new-password" />
          <div className="flex gap-2"><button disabled={busy} className={main}>{busy ? 'Making your key…' : 'Next'}</button><button type="button" onClick={() => reset()} className={plain}>Cancel</button></div>
        </form>
      )}

      {step === 'save' && made && (
        <div className="space-y-3">
          <p><strong className="text-slate-100">2 of 3.</strong> This recovery key opens your backups if you forget the passphrase. It’s only shown now.</p>
          <p className="flex items-start gap-2 rounded-lg border border-amber-500/50 bg-amber-500/5 p-3"><KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" /><span data-testid="recovery-key" className="select-all break-words font-mono text-sm text-amber-100">{made.recovery}</span></p>
          <p>Write it down or print it, and keep it away from this computer. Don’t put it in the same Drive or folder as the backups: anyone who has it can open them.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={download} className={plain}>Download to print</button>
            <button type="button" onClick={() => { setSay(null); setStep('prove'); }} className={main}>I’ve saved it</button>
            <button type="button" onClick={() => reset()} className={plain}>Cancel</button>
          </div>
        </div>
      )}

      {step === 'prove' && (
        <form onSubmit={prove} aria-label="Test it" className="space-y-3">
          <p><strong className="text-slate-100">3 of 3.</strong> Now type them both back. Biscuit CRM makes a test backup and opens it with each one before it switches anything on.</p>
          <Secret name="Your passphrase" value={pass} onChange={setPass} focus />
          <Secret name="Your recovery key, from your copy" value={typedKey} onChange={setTypedKey} />
          {hasGoogle && <label className="flex items-start gap-2"><input type="checkbox" checked={keepSheet} onChange={(e) => setKeepSheet(e.target.checked)} className="mt-0.5" /> Keep copying customers to the Google Sheet. It’s readable by anyone who can open your Drive, so leave this off unless you use it.</label>}
          <p className="rounded-lg border border-rose-500/40 bg-rose-500/5 p-2 text-rose-100"><strong>If you lose both, nobody can open these backups.</strong> Not Biscuit CRM, not Google, not Microsoft. There’s no reset.</p>
          <div className="flex flex-wrap gap-2">
            <button disabled={busy || !pass || !typedKey} className={main}>{busy ? 'Testing…' : 'Test and turn on'}</button>
            <button type="button" onClick={() => setStep('save')} className={plain}>Show the recovery key again</button>
            <button type="button" onClick={() => reset()} className={plain}>Cancel</button>
          </div>
        </form>
      )}

      {(step === 'check' || step === 'off') && (
        <form aria-label={step === 'check' ? 'Check passphrase' : 'Turn off encryption'} className="space-y-3" onSubmit={(e) => { e.preventDefault(); go(async () => {
          if (step === 'off') { await turnOffLock(pass); reset(); return setSay({ ok: true, text: 'New backups will be readable files again. Encrypted ones stay encrypted, so keep the passphrase.' }); }
          const right = await checkSecret(pass);
          if (right) reset(); else setPass('');
          setSay(right ? { ok: true, text: 'That’s right. It opens your backups.' } : { ok: false, text: 'That’s not it. If you’ve lost both the passphrase and the recovery key, choose Change passphrase now, while your records are still in this browser.' });
        }); }}>
          {step === 'off' && <p>New backups will be readable by anyone who can open the place they’re kept.</p>}
          <Secret name="Backup passphrase or recovery key" value={pass} onChange={setPass} focus />
          <div className="flex gap-2"><button disabled={busy || !pass.trim()} className={main}>{busy ? 'Checking…' : step === 'check' ? 'Check' : 'Turn off encryption'}</button><button type="button" onClick={() => reset()} className={plain}>Cancel</button></div>
        </form>
      )}

      {say && <p role={say.ok ? 'status' : 'alert'} className={say.ok ? 'text-emerald-300' : 'text-rose-300'}>{say.text}</p>}
    </section>
  );
}
