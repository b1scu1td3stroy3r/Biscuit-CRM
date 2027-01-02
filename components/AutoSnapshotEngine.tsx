'use client';

import { locale } from '../packages/storage/src/country';
import OpenOffline from './OpenOffline';
import AppLockSettings from './AppLockSettings';
import BackupEncryption, { UnlockBackup } from './BackupEncryption';
import { isSealed } from '../packages/storage/src/backupLock';
import React, { useEffect, useRef, useState } from 'react';
import { db } from '../packages/storage/src/db';
import { HardDrive, ShieldCheck, Download, Cloud, RefreshCw, X, Check } from 'lucide-react';
import {
  backupLight,
  BACKUP_OFFER_EVENT,
  backupFile,
  BackupOffer,
  binReadableBackups,
  backupOffers,
  backupTo,
  buildSnapshot,
  BackupProvider,
  BackupTarget,
  businessRecords,
  DriveBackupFile,
  fetchBackup,
  getLastVerifiedBackup,
  googleDriveTarget,
  isEncryptedFile,
  markRestored,
  maybeAutoBackupTo,
  oneDriveTarget,
  openBackup,
  OpenedBackup,
  restoreSnapshot,
  VerifiedBackup,
} from '../packages/storage/src/driveBackup';
import { connectMicrosoft, disconnectMicrosoft, ensureMicrosoftSession } from '../packages/storage/src/microsoftSync';
import { ensureGoogleSession } from '../packages/storage/src/googleSession';
import { chooseFolder, folderAccessSupported, ownBackupTargets, savedFolder, usableFolder } from '../packages/storage/src/ownStorage';
import { folderBackupTarget } from '../packages/storage/src/sync/folderStore';
import { loadTeamSyncSettings, runTeamSyncNow } from '../packages/storage/src/sync/teamSync';
import { saveIdentity } from '../packages/storage/src/identity';
import { forgetWorkspace } from '../packages/storage/src/workspace';
import { isSample } from '../packages/storage/src/workspace';
import { myCompanies } from '../packages/storage/src/companySwitch';
import { loadWebDavConfig, savedServer, SERVER_READY_EVENT, webDavBackupTarget } from '../packages/storage/src/sync/webdavStore';

const MS_CONNECTED_FLAG = 'biscuit_ms_connected';

/** The signed-in Google session and workspace folder, refreshed through the server if needed. */
async function getDriveSession(): Promise<{ token: string; folderId: string } | null> {
  const session = await ensureGoogleSession();
  const folderId = localStorage.getItem('biscuit_crm_drive_folder_id');
  return session && folderId ? { token: session.accessToken, folderId } : null;
}
export default function AutoSnapshotEngine() {
  const [isPersisted, setIsPersisted] = useState<boolean | null>(null);
  const [lastSnapshot, setLastSnapshot] = useState<string | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  useEffect(() => {
    if (!showPrompt) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowPrompt(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showPrompt]);
  const [lastVerified, setLastVerified] = useState<Record<BackupProvider, VerifiedBackup | null>>({ google: null, microsoft: null, folder: null, webdav: null });
  const [folderName, setFolderName] = useState<string | null>(null);
  const [driveBusy, setDriveBusy] = useState<string | null>(null);
  const [driveMessage, setDriveMessage] = useState<string | null>(null);
  const [msConnected, setMsConnected] = useState(false);

  const [offers, setOffers] = useState<BackupOffer[]>([]);
  /** An encrypted backup waiting for its passphrase. */
  const [unlock, setUnlock] = useState<{ from: string; open: (secret: string) => void } | null>(null);
  const [unlockError, setUnlockError] = useState('');
  const pickFile = useRef<HTMLInputElement>(null);
  const [older, setOlder] = useState<{ provider: BackupProvider; files: DriveBackupFile[] } | null>(null);

  // This browser is new or has been cleared, and there's a backup: ask before anything else happens.
  useEffect(() => {
    const show = () => {
      setOffers(backupOffers());
      if (backupOffers().length && !sessionStorage.getItem('biscuit_backup_offer_seen')) {
        sessionStorage.setItem('biscuit_backup_offer_seen', '1');
        setShowPrompt(true);
      }
    };
    show();
    window.addEventListener(BACKUP_OFFER_EVENT, show);
    return () => window.removeEventListener(BACKUP_OFFER_EVENT, show);
  }, []);

  const refreshVerified = () =>
    setLastVerified({ google: getLastVerifiedBackup('google'), microsoft: getLastVerifiedBackup('microsoft'), folder: getLastVerifiedBackup('folder'), webdav: getLastVerifiedBackup('webdav') });

  useEffect(() => {
    refreshVerified();
    window.addEventListener('biscuit:backup-verified', refreshVerified);
    // Other screens (Getting started) can open the backups panel.
    const open = () => setShowPrompt(true);
    window.addEventListener('biscuit:open-backups', open);

    // Microsoft: check the session only if this browser has connected before,
    // then back up automatically every ten minutes while connected.
    let timer: ReturnType<typeof setInterval> | undefined;
    if (localStorage.getItem(MS_CONNECTED_FLAG) === '1') {
      ensureMicrosoftSession().then((s) => {
        setMsConnected(!!s);
        if (!s) {
          localStorage.removeItem(MS_CONNECTED_FLAG);
          return;
        }
        const tick = async () => {
          const live = await ensureMicrosoftSession();
          if (!live) return setMsConnected(false);
          if (await maybeAutoBackupTo(oneDriveTarget(live.accessToken))) refreshVerified();
        };
        tick();
        timer = setInterval(tick, 10 * 60 * 1000);
      });
    }
    // A folder or your own server: back up every ten minutes too, if set up
    // and (for a folder) the browser still has permission. Never prompts.
    savedFolder('backup').then(d => setFolderName(d?.name || null));
    const ownTick = async () => {
      for (const t of await ownBackupTargets(false)) if (await maybeAutoBackupTo(t)) refreshVerified();
    };
    ownTick();
    const ownTimer = setInterval(ownTick, 10 * 60 * 1000);
    window.addEventListener(SERVER_READY_EVENT, ownTick);
    return () => {
      clearInterval(ownTimer);
      window.removeEventListener(SERVER_READY_EVENT, ownTick);
      window.removeEventListener('biscuit:backup-verified', refreshVerified);
      window.removeEventListener('biscuit:open-backups', open);
      if (timer) clearInterval(timer);
    };
  }, []);

  const getTarget = async (provider: BackupProvider): Promise<BackupTarget | null> => {
    if (provider === 'google') {
      const g = await getDriveSession();
      return g ? googleDriveTarget(g.token, g.folderId) : null;
    }
    if (provider === 'folder') {
      // Called from a click, so the browser may ask for permission again.
      const d = (await usableFolder('backup', true)) || (await chooseFolder('backup'));
      setFolderName(d.name);
      return folderBackupTarget(d, `the folder "${d.name}"`);
    }
    if (provider === 'webdav') {
      const c = loadWebDavConfig();
      if (!c && savedServer()) throw new Error('Enter your server password first (bottom left). Biscuit CRM doesn’t keep it when the page closes.');
      return c ? webDavBackupTarget(c) : null;
    }
    const m = await ensureMicrosoftSession();
    return m ? oneDriveTarget(m.accessToken) : null;
  };

  /** Shared computer: back up, check the backup, then delete everything of yours from this browser. */
  const handleRemoveMyData = async () => {
    setDriveBusy('remove');
    setDriveMessage(null);
    try {
      const sync = loadTeamSyncSettings();
      if (sync?.enabled) {
        const r = await runTeamSyncNow();
        if (!r || Object.keys(r.report.errors).length || r.conflicts.length) throw new Error('Team sync has changes that haven’t been sent or settled yet. Sort those out first, so nothing is lost.');
      }
      const snapshot = await buildSnapshot();
      let kept = '';
      if (businessRecords(snapshot) > 0) {
        const waiting = backupOffers()[0];
        if (waiting) throw new Error(`${waiting.label} has a backup that isn't in this browser. Restore it, or press Back up now, first.`);
        const target = (await getDriveSession().then((g) => g && googleDriveTarget(g.token, g.folderId)).catch(() => null))
          || (await ensureMicrosoftSession().then((m) => m && oneDriveTarget(m.accessToken)).catch(() => null))
          || (await ownBackupTargets(false))[0];
        if (!target) throw new Error('Set up a backup first (Google Drive, OneDrive, a folder or your own server). Biscuit CRM won’t delete the only copy of your data.');
        const v = await backupTo(target, { snapshot });
        kept = `Backed up to ${target.label} and checked: ${v.records ?? businessRecords(snapshot)} records.${v.encrypted ? ' It’s encrypted, so make sure you have your backup passphrase or recovery key: this browser’s copy of the key goes too.' : ''}\n\n`;
      }
      const all = myCompanies(), here = all.find((c) => c.current), others = all.filter((c) => !c.current).map((c) => c.name || 'one with no name');
      // Each is backed up and removed by itself, so say what stays.
      const stays = others.length ? `Only ${here?.name || 'this company'} is removed. ${others.join(' and ')} ${others.length === 1 ? 'stays' : 'stay'} in this browser: open ${others.length === 1 ? 'it' : 'each'} and do this again to remove ${others.length === 1 ? 'it' : 'them'} too.\n\n` : '';
      if (!window.confirm(`${kept}${others.length ? `Remove ${here?.name || 'this company'} from this browser and sign out?\n\n${stays}` : 'Remove your Biscuit CRM data from this browser and sign out?\n\n'}To get it back, sign in again and restore the backup. Phone relay, own-server and Stripe connections will need setting up again.`)) return setDriveMessage('Nothing was removed.');
      await db.delete();
      forgetWorkspace();
      saveIdentity(null);
      for (const k of ['biscuit_google_connected', MS_CONNECTED_FLAG]) localStorage.removeItem(k);
      await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
      window.location.replace('/');
    } catch (err: any) {
      setDriveMessage(err?.message || 'Nothing was removed.');
    } finally {
      setDriveBusy(null);
    }
  };

  const signInHint = (provider: BackupProvider) =>
    provider === 'google' ? 'Sign in with Google first (use Sync), then try again.'
      : provider === 'microsoft' ? 'Connect Microsoft 365 first, then try again.'
      : provider === 'folder' ? 'Choose a folder first.'
      : 'Set up your server first: Tools → Team sync → Own server.';

  const handleDriveBackup = async (provider: BackupProvider) => {
    const offer = offers.find((o) => o.provider === provider);
    if (offer && !window.confirm(`${offer.label} has a backup from ${new Date(offer.file.createdTime).toLocaleString(locale())} that isn't in this browser.\n\nBack up what's here now instead? It becomes the newest backup. The older one is kept.`)) return;
    setDriveBusy(`backup-${provider}`);
    setDriveMessage(null);
    try {
      const target = await getTarget(provider);
      if (!target) return setDriveMessage(signInHint(provider));
      const verified = await backupTo(target);
      refreshVerified();
      setOffers(backupOffers());
      if (older?.provider === provider) await target.list().then((files) => setOlder((o) => (o?.provider === provider ? { provider, files } : o)), () => setOlder(null)); // the open list would miss the new one
      setDriveMessage(`Backed up to ${target.label} and verified: ${verified.fileName}`);
    } catch (err: any) {
      setDriveMessage(err?.message || 'Backup failed.');
    } finally {
      setDriveBusy(null);
    }
  };

  const handleChooseFolder = async () => {
    try {
      const d = await chooseFolder('backup');
      setFolderName(d.name);
      setOlder(null);
      refreshVerified();
      setOffers(backupOffers());
      setDriveMessage(`Backups will go to "${d.name}".`);
    } catch (e: any) {
      setDriveMessage(e?.name === 'AbortError' ? 'The folder wasn’t changed. Biscuit CRM needs you to choose one and then press Allow.' : e?.message || 'No folder chosen.');
    }
  };

  /** Asks, saves a copy of what's here, then replaces it. Used for backups from storage and from a file. */
  const restoreOpened = async ({ snapshot, encrypted, adopt }: OpenedBackup, where: string, when: string, note = '', done: () => void = () => {}) => {
    const count = (t: string) => snapshot.tables[t]?.length ?? 0;
    const inside = businessRecords(snapshot)
      ? `It holds ${businessRecords(snapshot)} records, including ${count('contacts')} customers, ${count('invoices')} invoices and ${count('inventory')} stock items.`
      : 'This backup is EMPTY: it has no business records in it. Cancel and choose an older one.';
    // Nothing here means nothing to save, and a new browser may not be able to encrypt a copy yet.
    const hasSomething = businessRecords(await buildSnapshot()) > 0;
    if (!window.confirm(`Restore the backup from ${when}${where}?\n\n${inside}${note}\n\nThis replaces the data in this browser.${hasSomething ? ' A copy of your current data will download first, so nothing is lost.' : ''}`)) return;
    if (hasSomething) await downloadCopy();
    const result = await restoreSnapshot(snapshot);
    done();
    let next = '';
    if (encrypted) await adopt().then(() => { next = '\n\nBackups from this browser are encrypted.'; }, () => { next = '\n\nEncryption couldn’t be set up in this browser, so turn it on in Backups before you back up.'; });
    if (result.switchedOff) next = `\n\nAutomations and messages to other apps are switched off, so nothing that’s already gone out is sent again. Switch them back on when you’re ready.${next}`;
    alert(`Restored ${result.rows} records across ${result.tables} tables. The page will now reload.${next}`);
    window.location.reload();
  };

  const handleDriveRestore = async (provider: BackupProvider, chosen?: DriveBackupFile, secret?: string) => {
    setDriveBusy(`restore-${provider}`);
    setDriveMessage(null);
    setUnlockError('');
    try {
      const target = await getTarget(provider);
      if (!target) return setDriveMessage(signInHint(provider));
      const all = await target.list();
      const wanted = chosen ?? all[0];
      if (!wanted) return setDriveMessage(`No Biscuit backups were found in ${target.label}.${provider === 'folder' ? ' Choose the folder you picked when you backed up: it has a folder called Biscuit inside it.' : ''}`);
      if (isEncryptedFile(wanted) && !secret) return setUnlock({ from: `from ${new Date(wanted.createdTime).toLocaleString(locale())} in ${target.label}`, open: (typed) => handleDriveRestore(provider, wanted, typed) });
      const opened = await fetchBackup(target, wanted, secret);
      setUnlock(null);
      // The date inside an encrypted backup can't be changed, unlike the one the storage shows.
      const when = new Date((opened.encrypted && opened.snapshot.createdAt) || wanted.createdTime).toLocaleString(locale());
      const odd = !opened.encrypted && all.some((f) => isEncryptedFile(f) && f.createdTime < wanted.createdTime)
        ? '\n\nCAREFUL: this one isn’t encrypted, but there are older ones here that are. If you didn’t make it on another computer, someone else may have put it there.' : '';
      await restoreOpened(opened, ` in ${target.label}`, when, odd, () => markRestored(provider, wanted, opened.snapshot));
    } catch (err: any) {
      if (secret && err?.kind === 'locked') setUnlockError(err.message); else { setUnlock(null); setDriveMessage(err?.message || 'Restore failed.'); }
    } finally {
      setDriveBusy(null);
    }
  };

  const handleFileRestore = async (name: string, text: string, secret?: string) => {
    setDriveBusy('restore-file');
    setDriveMessage(null);
    setUnlockError('');
    try {
      if (isSealed(text) && !secret) return setUnlock({ from: `in “${name}”`, open: (typed) => handleFileRestore(name, text, typed) });
      const opened = await openBackup(name, text, secret);
      setUnlock(null);
      await restoreOpened(opened, ` in “${name}”`, opened.snapshot.createdAt ? new Date(opened.snapshot.createdAt).toLocaleString(locale()) : 'an unknown date');
    } catch (err: any) {
      if (secret && err?.kind === 'locked') setUnlockError(err.message); else { setUnlock(null); setDriveMessage(err?.message || 'Restore failed.'); }
    } finally {
      setDriveBusy(null);
    }
  };

  /** Readable backups left over from before encryption, everywhere that's connected. */
  const handleBinReadable = async () => {
    if (!window.confirm('Move the readable backups to the bin, everywhere you have an encrypted one?\n\nThey stay in the bin until it’s emptied, so empty it yourself afterwards (in a folder or on your own server, it’s the folder called Bin beside the backups). The encrypted backups are kept.')) return;
    setDriveBusy('bin');
    const said: string[] = [];
    for (const p of ['google', 'microsoft', 'folder', 'webdav'] as const) {
      if (!getLastVerifiedBackup(p)) continue;
      try {
        const target = await getTarget(p);
        if (!target) continue;
        const { moved, left } = await binReadableBackups(target);
        said.push(`${target.label}: ${moved} moved to the bin${left ? `, ${left} couldn’t be moved` : ''}.`);
      } catch (err: any) { said.push(err?.message || 'One place couldn’t be checked.'); }
    }
    setDriveMessage(said.join(' ') || 'There’s nowhere connected with a backup in it.');
    setDriveBusy(null);
  };

  const showOlder = async (provider: BackupProvider) => {
    if (older?.provider === provider) return setOlder(null);
    setDriveMessage(null);
    try {
      const target = await getTarget(provider);
      if (!target) return setDriveMessage(signInHint(provider));
      setOlder({ provider, files: await target.list() });
    } catch (err: any) {
      setDriveMessage(err?.message || 'The backups could not be listed.');
    }
  };

  const handleDisconnectMicrosoft = async () => {
    await disconnectMicrosoft();
    localStorage.removeItem(MS_CONNECTED_FLAG);
    setMsConnected(false);
  };

  useEffect(() => {
    async function checkPersistence() {
      if (typeof window !== 'undefined' && navigator.storage && navigator.storage.persisted) {
        const persisted = await navigator.storage.persisted();
        setIsPersisted(persisted);
        if (!persisted && navigator.storage.persist) {
          const granted = await navigator.storage.persist();
          setIsPersisted(granted);
        }
      }
    }
    checkPersistence();

    const storedLast = localStorage.getItem('biscuit_last_snapshot');
    if (storedLast) setLastSnapshot(storedLast);

    // An older preview kept S3 settings here; nothing used them.
    localStorage.removeItem('biscuit_s3_backup_config');
  }, []);

  /** Downloads what's in this browser as a backup file, encrypted if that's on. Throws if it can't, so nothing is replaced without a copy. */
  const downloadCopy = async () => {
    const file = await backupFile();
    const url = URL.createObjectURL(new Blob([file.body], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    URL.revokeObjectURL(url);
    const now = new Date().toLocaleString(locale());
    localStorage.setItem('biscuit_last_snapshot', now);
    setLastSnapshot(now);
  };
  const triggerDatabaseExport = () => downloadCopy().then(() => setShowPrompt(false)).catch((err) => setDriveMessage(err?.message || 'The file couldn’t be made.'));

  // Read each time it's drawn: offers and verified backups both redraw it.
  const light = backupLight();
  return (
    <>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setShowPrompt(true)}
          title="Your backups, and getting your records back"
          className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-lg text-[11px] font-mono text-slate-300 transition"
        >
          <HardDrive className={`w-3.5 h-3.5 ${light === 'ok' ? 'text-emerald-400' : 'text-amber-400'}`} />
          <span>{light === 'restore' ? 'Backups: restore?' : light === 'none' && !isSample() ? 'Backups: not yet' : light === 'old' ? 'Backups: out of date' : 'Backups'}</span>
        </button>
      </div>

      {showPrompt && (
        // Taller than the screen on laptops: the backdrop scrolls, so the close button can always be reached.
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-xs font-sans" role="dialog" aria-modal="true" aria-label="Backups and restore">
          <div className="min-h-full flex items-start sm:items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 my-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <span className="p-2 bg-emerald-500/10 text-emerald-400 rounded-xl border border-emerald-500/20">
                  <ShieldCheck className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-white">Backups and restore</h3>
                  <p className="text-xs text-slate-400">Copies of your data in your own Google Drive, OneDrive, folder or server</p>
                </div>
              </div>
              <button type="button" aria-label="Close" onClick={() => setShowPrompt(false)} className="text-slate-400 hover:text-slate-200">
                <X className="w-5 h-5" />
              </button>
            </div>

            {(
              <div className="space-y-4">
                <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-2 text-xs font-mono">
                  <div className="flex justify-between text-slate-300">
                    <span>Browser Storage Status:</span>
                    <span className={isPersisted ? 'text-emerald-400 font-bold' : 'text-amber-400'}>
                      {isPersisted ? 'Persistent (less likely to be cleared)' : 'Standard (may be cleared)'}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Last downloaded backup file:</span>
                    <span className="text-slate-400">{lastSnapshot || 'Never'}</span>
                  </div>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  Biscuit CRM keeps your records in this browser, which can be cleared. Back up to your own Google Drive, OneDrive, a folder or network drive, or your own server, or export a file, so you can recover them.
                </p>

                {offers.map((o) => (
                  <div key={o.provider} role="status" className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-200">
                    {o.label} has a backup from {new Date(o.file.createdTime).toLocaleString(locale())} that isn&apos;t in this browser. Restore it to carry on where you left off. Automatic {o.label} backups are paused until you restore it or press Back up now.
                  </div>
                ))}

                <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-3 text-xs">
                  {(['google', 'microsoft', ...(folderAccessSupported() ? ['folder'] : []), ...(savedServer() ? ['webdav'] : [])] as BackupProvider[]).map((provider) => {
                    const label = provider === 'google' ? 'Google Drive' : provider === 'microsoft' ? 'OneDrive' : provider === 'folder' ? (folderName ? `folder "${folderName}"` : 'folder or network drive') : 'own server';
                    const last = lastVerified[provider];
                    const needsConnect = provider === 'microsoft' && !msConnected;
                    if (provider === 'folder' && !folderName) {
                      return (
                        <div key={provider} className="flex justify-between items-center gap-2">
                          <span className="text-slate-400">Also back up to a folder on this device or a network drive (no account needed)</span>
                          <button type="button" disabled={driveBusy !== null} onClick={handleChooseFolder}
                            className="px-3 py-1.5 border border-slate-700 rounded-xl text-slate-200 hover:text-white font-semibold whitespace-nowrap">Choose folder</button>
                        </div>
                      );
                    }
                    return (
                      <div key={provider} className="space-y-1.5">
                        <div className="flex justify-between font-mono text-slate-300">
                          <span>Last verified {label} backup:</span>
                          <span className={last ? 'text-emerald-400' : 'text-amber-400'}>
                            {last ? new Date(last.verifiedAt).toLocaleString(locale()) : 'Never'}
                          </span>
                        </div>
                        {provider === 'webdav' && (
                          <p className="text-slate-500">Each username has its own backup folder. Anyone your server lets into that folder could still read the files, and they hold everything on this device, so encrypt your backups below, or use a server folder only you can open.</p>
                        )}
                        <div className="flex items-center justify-end gap-2">
                          {needsConnect ? (
                            <button
                              type="button"
                              onClick={connectMicrosoft}
                              className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-xl font-bold"
                            >
                              Connect Microsoft 365
                            </button>
                          ) : (
                            <>
                              {provider === 'microsoft' && (
                                <button type="button" onClick={handleDisconnectMicrosoft} className="px-2 py-1.5 text-slate-500 hover:text-slate-300">
                                  Disconnect
                                </button>
                              )}
                              {provider === 'folder' && (
                                <button type="button" disabled={driveBusy !== null} onClick={handleChooseFolder} className="px-2 py-1.5 text-slate-400 hover:text-white">
                                  Change folder
                                </button>
                              )}
                              <button type="button" disabled={driveBusy !== null} onClick={() => showOlder(provider)} className="px-2 py-1.5 text-slate-400 hover:text-white">
                                {older?.provider === provider ? 'Hide list' : 'All backups'}
                              </button>
                              <button
                                type="button"
                                disabled={driveBusy !== null}
                                onClick={() => handleDriveRestore(provider)}
                                className="px-3 py-1.5 text-slate-300 hover:text-white border border-slate-700 rounded-xl font-semibold disabled:opacity-50"
                              >
                                {driveBusy === `restore-${provider}` ? 'Restoring...' : 'Restore latest'}
                              </button>
                              <button
                                type="button"
                                disabled={driveBusy !== null}
                                onClick={() => handleDriveBackup(provider)}
                                className="flex items-center gap-1.5 px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-xl font-bold disabled:opacity-50"
                              >
                                <RefreshCw className={`w-3.5 h-3.5 ${driveBusy === `backup-${provider}` ? 'animate-spin' : ''}`} />
                                {driveBusy === `backup-${provider}` ? 'Backing up...' : 'Back up now'}
                              </button>
                            </>
                          )}
                        </div>
                        {older?.provider === provider && (
                          <ul aria-label={`${label} backups`} className="max-h-40 overflow-y-auto divide-y divide-slate-800">
                            {older.files.length === 0 && <li className="py-1.5 text-slate-500">No backups found.</li>}
                            {older.files.map((f) => (
                              <li key={f.id} className="py-1.5 flex justify-between items-center text-slate-300">
                                <span>{new Date(f.createdTime).toLocaleString(locale())} <span className={isEncryptedFile(f) ? 'text-emerald-400' : 'text-amber-300'}>{isEncryptedFile(f) ? 'Encrypted' : 'Readable'}</span></span>
                                <button type="button" disabled={driveBusy !== null} onClick={() => handleDriveRestore(provider, f)} className="text-sky-300 hover:text-white disabled:opacity-50">
                                  Restore this one
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                  <p className="text-[11px] text-slate-500">
                    A backup only counts once it has been read back and checked. Google Drive backs up after each sync and OneDrive every ten minutes while connected, keeping the newest five and the last one from each of the past 14 days. OneDrive backups go in Biscuit CRM's own app folder. A chosen folder or your own server is backed up every ten minutes while Biscuit CRM is open, into Biscuit/Backups, each with a checksum file beside it.
                  </p>
                  {unlock && <UnlockBackup key={unlock.from} from={unlock.from} busy={driveBusy !== null} error={unlockError} onOpen={unlock.open} onCancel={() => { setUnlock(null); setUnlockError(''); }} />}
                  {driveMessage && <p className="text-[11px] text-slate-300" role="status">{driveMessage}</p>}
                </div>

                <BackupEncryption hasGoogle={!!lastVerified.google || !!localStorage.getItem('biscuit_crm_drive_folder_id')} onBinReadable={handleBinReadable} />

                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-400 max-w-sm"><strong className="text-slate-200">Shared device?</strong> Signing out hides your records from other accounts, but they stay in this browser. This backs them up, checks the backup, then deletes them here.</p>
                  <button type="button" onClick={handleRemoveMyData} disabled={driveBusy !== null} className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 disabled:opacity-50 text-[11px] font-bold">
                    {driveBusy === 'remove' ? 'Backing up first…' : 'Remove my data from this device'}
                  </button>
                </div>

                <AppLockSettings />

                <OpenOffline />

                <div className="flex items-center justify-end gap-2 pt-2">
                  <input ref={pickFile} type="file" accept=".json,application/json" aria-label="Backup file" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; if (f.size > 210 * 1024 * 1024) return setDriveMessage('That file is too big to be a Biscuit CRM backup.'); await handleFileRestore(f.name, await f.text()); }} />
                  <button type="button" disabled={driveBusy !== null} onClick={() => pickFile.current?.click()} className="px-4 py-2 border border-slate-700 rounded-xl text-slate-200 hover:text-white text-xs font-semibold disabled:opacity-50">Restore from a file</button>
                  <button
                    type="button"
                    onClick={triggerDatabaseExport}
                    className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-lg shadow-emerald-600/20 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download a backup file
                  </button>
                </div>
              </div>
            )}
          </div>
          </div>
        </div>
      )}
    </>
  );
}
