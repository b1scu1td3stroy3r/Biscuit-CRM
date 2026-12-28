// packages/storage/src/backupNames.ts
//
// What backups are called, and so whose they are. All of a person's companies
// may back up to the same Google Drive, OneDrive, folder or server, so the name
// says which company a backup is of:
//
//   biscuit_backup_2026-12-28T09-00-00-000Z.json                          the first company
//   biscuit_company_0a1b2c3d4e5f_harbour-cafe_backup_2026-…Z.json          any other
//
// The first keeps the names it always had. The others start differently on
// purpose: copies of Biscuit from before 28 December 2026 only know the first
// kind, so they never list, restore or clear away another company's.

import { loadedCompany } from './workspace';

const NAME = /^biscuit_(?:company_([0-9a-f]{12})_([a-z0-9-]*)_)?backup_(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(?:-encrypted)?(?:_[0-9a-f]{64})?\.json$/;

export interface BackupName {
  /** Undefined for a person's first company. */
  company?: string;
  /** The company's name as it was, in lower case with hyphens. */
  slug?: string;
  createdAt: string;
}

export function readBackupName(name: string): BackupName | null {
  const m = NAME.exec(name || '');
  return m && { ...(m[1] ? { company: m[1], slug: m[2] } : {}), createdAt: `${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z` };
}

const slug = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');

/** How this page's company's backups start. */
export function backupPrefix(company = loadedCompany()): string {
  if (!company) return 'biscuit_backup_';
  return `biscuit_company_${company}_${slug(globalThis.localStorage?.getItem('biscuit_crm_company_name') || '')}_backup_`;
}

/** Whether a backup is of the company this page has open. */
export const isOurBackup = (name: string, company = loadedCompany()): boolean => { const n = readBackupName(name); return !!n && n.company === company; };

export interface BackedUpCompany { company: string; name: string; createdAt: string }

/** The later companies with a backup among these files, each with its newest, latest first. */
export function companiesIn(names: string[]): BackedUpCompany[] {
  const newest = new Map<string, BackedUpCompany>();
  for (const f of names) {
    const n = readBackupName(f);
    if (!n?.company || (newest.get(n.company)?.createdAt ?? '') >= n.createdAt) continue;
    const words = (n.slug || '').replace(/-+/g, ' ').trim();
    newest.set(n.company, { company: n.company, name: words ? words[0].toUpperCase() + words.slice(1) : 'Unnamed company', createdAt: n.createdAt });
  }
  return [...newest.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
