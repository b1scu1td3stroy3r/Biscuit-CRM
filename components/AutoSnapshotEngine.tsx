'use client';

import React, { useEffect, useState } from 'react';
import { db } from '../packages/storage/src/db';
import { HardDrive, ShieldCheck, Download, Cloud, RefreshCw, X, Check } from 'lucide-react';
import {
  backupTo,
  BackupProvider,
  BackupTarget,
  fetchLatestFrom,
  getLastVerifiedBackup,
  googleDriveTarget,
  maybeAutoBackupTo,
  oneDriveTarget,
  restoreSnapshot,
  VerifiedBackup,
} from '../packages/storage/src/driveBackup';
import { connectMicrosoft, disconnectMicrosoft, ensureMicrosoftSession } from '../packages/storage/src/microsoftSync';
import { ensureGoogleSession } from '../packages/storage/src/googleSession';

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
  const [lastVerified, setLastVerified] = useState<Record<BackupProvider, VerifiedBackup | null>>({ google: null, microsoft: null });
  const [driveBusy, setDriveBusy] = useState<string | null>(null);
  const [driveMessage, setDriveMessage] = useState<string | null>(null);
  const [msConnected, setMsConnected] = useState(false);

  const refreshVerified = () =>
    setLastVerified({ google: getLastVerifiedBackup('google'), microsoft: getLastVerifiedBackup('microsoft') });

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
    return () => {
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
    const m = await ensureMicrosoftSession();
    return m ? oneDriveTarget(m.accessToken) : null;
  };

  const signInHint = (provider: BackupProvider) =>
    provider === 'google' ? 'Sign in with Google first (use Sync), then try again.' : 'Connect Microsoft 365 first, then try again.';

  const handleDriveBackup = async (provider: BackupProvider) => {
    setDriveBusy(`backup-${provider}`);
    setDriveMessage(null);
    try {
      const target = await getTarget(provider);
      if (!target) return setDriveMessage(signInHint(provider));
      const verified = await backupTo(target);
      refreshVerified();
      setDriveMessage(`Backed up to ${target.label} and verified: ${verified.fileName}`);
    } catch (err: any) {
      setDriveMessage(err?.message || 'Backup failed.');
    } finally {
      setDriveBusy(null);
    }
  };

  const handleDriveRestore = async (provider: BackupProvider) => {
    setDriveBusy(`restore-${provider}`);
    setDriveMessage(null);
    try {
      const target = await getTarget(provider);
      if (!target) return setDriveMessage(signInHint(provider));
      const { file, snapshot } = await fetchLatestFrom(target);
      const when = new Date(file.createdTime).toLocaleString();
      const ok = window.confirm(
        `Restore the ${target.label} backup from ${when}?\n\nThis replaces the data in this browser. A copy of your current data will download first, so nothing is lost.`
      );
      if (!ok) return;
      await triggerDatabaseExport();
      const result = await restoreSnapshot(snapshot);
      alert(`Restored ${result.rows} records across ${result.tables} tables. The page will now reload.`);
      window.location.reload();
    } catch (err: any) {
      setDriveMessage(err?.message || 'Restore failed.');
    } finally {
      setDriveBusy(null);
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

  const triggerDatabaseExport = async () => {
    try {
      const dump: Record<string, any[]> = {};
      const tableNames = db.tables.map(t => t.name);

      for (const name of tableNames) {
        dump[name] = await db.table(name).toArray();
      }

      const backupPayload = {
        meta: {
          app: 'Biscuit CRM',
          version: '1.0.0',
          exportedAt: new Date().toISOString(),
          recordCounts: Object.fromEntries(Object.entries(dump).map(([k, v]) => [k, v.length]))
        },
        data: dump
      };

      const blob = new Blob([JSON.stringify(backupPayload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `biscuit_secure_snapshot_${new Date().toISOString().split('T')[0]}.json`;
      link.click();
      URL.revokeObjectURL(url);

      const now = new Date().toLocaleString();
      localStorage.setItem('biscuit_last_snapshot', now);
      setLastSnapshot(now);
      setShowPrompt(false);
    } catch (err) {
      alert('Failed to export local database snapshot.');
    }
  };

  return (
    <>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setShowPrompt(true)}
          title="Zero-Knowledge Local Storage Status"
          className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-lg text-[11px] font-mono text-slate-300 transition"
        >
          <HardDrive className={`w-3.5 h-3.5 ${isPersisted ? 'text-emerald-400' : 'text-amber-400'}`} />
          <span>Backups</span>
        </button>
      </div>

      {showPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs font-sans">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <span className="p-2 bg-emerald-500/10 text-emerald-400 rounded-xl border border-emerald-500/20">
                  <ShieldCheck className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-white">Backups and restore</h3>
                  <p className="text-xs text-slate-400">Copies of your data in your own Google Drive or OneDrive</p>
                </div>
              </div>
              <button type="button" onClick={() => setShowPrompt(false)} className="text-slate-400 hover:text-slate-200">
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
                    <span>Last Exported Snapshot:</span>
                    <span className="text-slate-400">{lastSnapshot || 'Never'}</span>
                  </div>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  Biscuit keeps your records in this browser, which can be cleared. Back up to your own Google Drive or OneDrive, or export a file, so you can recover them.
                </p>

                <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-3 text-xs">
                  {(['google', 'microsoft'] as BackupProvider[]).map((provider) => {
                    const label = provider === 'google' ? 'Google Drive' : 'OneDrive';
                    const last = lastVerified[provider];
                    const needsConnect = provider === 'microsoft' && !msConnected;
                    return (
                      <div key={provider} className="space-y-1.5">
                        <div className="flex justify-between font-mono text-slate-300">
                          <span>Last verified {label} backup:</span>
                          <span className={last ? 'text-emerald-400' : 'text-amber-400'}>
                            {last ? new Date(last.verifiedAt).toLocaleString() : 'Never'}
                          </span>
                        </div>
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
                      </div>
                    );
                  })}
                  <p className="text-[11px] text-slate-500">
                    A backup only counts once it has been read back and checked. Google Drive backs up after each sync and OneDrive every ten minutes while connected, keeping the newest five. OneDrive backups go in Biscuit's own app folder.
                  </p>
                  {driveMessage && <p className="text-[11px] text-slate-300">{driveMessage}</p>}
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={triggerDatabaseExport}
                    className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-lg shadow-emerald-600/20 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Full Snapshot (.json)
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
