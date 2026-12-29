// packages/storage/src/companySwitch.ts
//
// Moving between one person's companies, and finding ones that are backed up but
// not in this browser. What a company is, and who may open it, is in workspace.ts.
//
// HMRC and Stripe connections, and a second cloud account, are kept for the
// browser rather than for a company. So they're dropped before another opens:
// left alone, they'd send one company's VAT return or card payments as the other.

import { companiesIn, type BackedUpCompany } from './backupNames';
import { BackupTarget, googleDriveTarget, oneDriveTarget } from './driveBackup';
import { ensureGoogleSession, GOOGLE_CONNECTED_FLAG } from './googleSession';
import { accountOf, loadIdentity } from './identity';
import { ensureMicrosoftSession } from './microsoftSync';
import { ownBackupTargets } from './ownStorage';
import { cloudStays, companiesOf, Company, openCompany } from './workspace';

const FLAGS = { google: GOOGLE_CONNECTED_FLAG, microsoft: 'biscuit_ms_connected' } as const;

/** Who's signed in, and their companies in this browser. */
export function myCompanies(): Company[] {
  const me = loadIdentity();
  return me ? companiesOf(accountOf(me)) : [];
}

/** Opens another company. The caller reloads the page. Throws, with nothing changed, if the connections couldn't be dropped. */
export async function goToCompany(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const me = loadIdentity();
  if (!me) throw new Error('Sign in first.');
  const account = accountOf(me);
  if (!companiesOf(account).some((c) => c.id === id)) throw new Error('That company isn’t yours to open.');
  const drop = (['google', 'microsoft'] as const).filter((p) => p !== me.provider && !cloudStays(p, id));
  const out = (q: string) => fetchImpl(`/api/auth/logout?provider=${q}`, { method: 'POST' }).then((r) => r.ok, () => false);
  // The business's own connections first: if that fails, everything's still as it was.
  if (!(await out('company'))) throw new Error('Biscuit CRM has to disconnect HMRC and card payments before it opens another company, and couldn’t reach its server to do that. Check you’re online, then try again.');
  for (const p of drop) {
    if (!(await out(p))) throw new Error(`Biscuit CRM couldn’t disconnect ${p === 'google' ? 'Google' : 'Microsoft'}, so it hasn’t opened the other company. Try again.`);
    globalThis.localStorage?.removeItem(FLAGS[p]);
  }
  openCompany(account, id);
}

/** Every backup place that's connected now. Never asks for anything. */
async function places(): Promise<BackupTarget[]> {
  const on = (k: string) => globalThis.localStorage?.getItem(k);
  const folder = on('biscuit_crm_drive_folder_id');
  const g = folder && on(FLAGS.google) === '1' ? await ensureGoogleSession().catch(() => null) : null;
  const m = on(FLAGS.microsoft) === '1' ? await ensureMicrosoftSession().catch(() => null) : null;
  return [...(g ? [googleDriveTarget(g.accessToken, folder!)] : []), ...(m ? [oneDriveTarget(m.accessToken)] : []), ...(await ownBackupTargets(false).catch(() => []))];
}

export interface FoundCompany extends BackedUpCompany { where: string }

/** Companies with a backup somewhere that's connected, but not in this browser. `missed` says where couldn't be looked in. */
export async function findBackedUpCompanies(targets?: BackupTarget[]): Promise<{ found: FoundCompany[]; looked: string[]; missed: string[] }> {
  const here = new Set(myCompanies().map((c) => c.company)), best = new Map<string, FoundCompany>(), looked: string[] = [], missed: string[] = [];
  for (const t of targets ?? (await places())) {
    try {
      for (const c of companiesIn(await t.companyFiles())) if (!here.has(c.company) && (best.get(c.company)?.createdAt ?? '') < c.createdAt) best.set(c.company, { ...c, where: t.label });
      looked.push(t.label);
    } catch { missed.push(t.label); }
  }
  return { found: [...best.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), looked, missed };
}
