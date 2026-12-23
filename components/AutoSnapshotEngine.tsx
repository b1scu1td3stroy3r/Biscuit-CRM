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
  const [cloudTab, setCloudTab] = useState(false);
  const [lastVerified, setLastVerified] = useState<Record<BackupProvider, VerifiedBackup | null>>({ google: null, microsoft: null });
  const [driveBusy, setDriveBusy] = useState<string | null>(null);
  const [driveMessage, setDriveMessage] = useState<string | null>(null);
  const [msConnected, setMsConnected] = useState(false);

  const refreshVerified = () =>
    setLastVerified({ google: getLastVerifiedBackup('google'), microsoft: getLastVerifiedBackup('microsoft') });

  useEffect(() => {
    refreshVerified();
    window.addEventListener('biscuit:backup-verified', refreshVerified);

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

  // BYO S3 / R2 Configuration
  const [s3Endpoint, setS3Endpoint] = useState('');
  const [s3Bucket, setS3Bucket] = useState('');
  const [s3AccessKey, setS3AccessKey] = useState('');
  const [s3SecretKey, setS3SecretKey] = useState('');
  const [isCloudConfigured, setIsCloudConfigured] = useState(false);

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

    const storedS3 = localStorage.getItem('biscuit_s3_backup_config');
    if (storedS3) {
      try {
        const parsed = JSON.parse(storedS3);
        setS3Endpoint(parsed.endpoint || '');
        setS3Bucket(parsed.bucket || '');
        setS3AccessKey(parsed.accessKey || '');
        // The secret key is NEVER restored from storage — it is kept in memory
        // only (see saveCloudConfig). Purge any legacy plaintext secret written
        // by an older build so it no longer sits at rest in the browser.
        if (parsed.secretKey) {
          localStorage.setItem('biscuit_s3_backup_config', JSON.stringify({
            endpoint: parsed.endpoint || '',
            bucket: parsed.bucket || '',
            accessKey: parsed.accessKey || '',
          }));
        }
        setIsCloudConfigured(Boolean(parsed.endpoint && parsed.bucket));
      } catch {}
    }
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

  const saveCloudConfig = (e: React.FormEvent) => {
    e.preventDefault();
    // SECURITY: never persist the secret access key in the browser. localStorage
    // is readable by any script on the page (e.g. via XSS) and survives across
    // sessions. We store only the non-secret config; the secret key stays in
    // memory for this session and must be re-entered next time.
    localStorage.setItem('biscuit_s3_backup_config', JSON.stringify({
      endpoint: s3Endpoint.trim(),
      bucket: s3Bucket.trim(),
      accessKey: s3AccessKey.trim()
    }));
    setIsCloudConfigured(true);
    alert('Cloud backup target saved. For security, your secret key is kept only in memory for this session — you will re-enter it next time.');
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
          <span>{isPersisted ? 'Storage Locked' : 'Persistent Storage'}</span>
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
                  <h3 className="text-sm font-bold text-white">Client-Side Database Safeguards</h3>
                  <p className="text-xs text-slate-400 font-mono">Zero-Custody Local &amp; Private Cloud Backup</p>
                </div>
              </div>
              <button type="button" onClick={() => setShowPrompt(false)} className="text-slate-400 hover:text-slate-200">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 gap-1 text-xs">
              <button
                type="button"
                onClick={() => setCloudTab(false)}
                className={`flex-1 py-1.5 rounded-lg font-semibold transition ${!cloudTab ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'}`}
              >
                Local Persistence &amp; File Export
              </button>
              <button
                type="button"
                onClick={() => setCloudTab(true)}
                className={`flex-1 py-1.5 rounded-lg font-semibold transition ${cloudTab ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'}`}
              >
                BYO Private Cloud (S3 / R2)
              </button>
            </div>

            {!cloudTab ? (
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
            ) : (
              <form onSubmit={saveCloudConfig} className="space-y-3">
                <p className="text-xs text-slate-400">
                  Preview: saving a bucket here does not upload anything yet. Use the Google Drive or OneDrive backup on the other tab.
                </p>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-0.5">S3-Compatible Endpoint URL</label>
                  <input
                    type="text"
                    required
                    placeholder="https://&lt;accountid&gt;.r2.cloudflarestorage.com"
                    value={s3Endpoint}
                    onChange={(e) => setS3Endpoint(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 font-mono focus:outline-hidden"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-0.5">Bucket Name</label>
                  <input
                    type="text"
                    required
                    placeholder="my-company-biscuit-backups"
                    value={s3Bucket}
                    onChange={(e) => setS3Bucket(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 font-mono focus:outline-hidden"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-0.5">Access Key ID</label>
                    <input
                      type="text"
                      required
                      value={s3AccessKey}
                      onChange={(e) => setS3AccessKey(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 font-mono focus:outline-hidden"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-0.5">Secret Access Key</label>
                    <input
                      type="password"
                      required
                      value={s3SecretKey}
                      onChange={(e) => setS3SecretKey(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 font-mono focus:outline-hidden"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="submit"
                    className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    Save Private Bucket Target
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
