// packages/storage/src/invoiceSettings.ts
//
// Invoice settings kept in the local database (and in backups): business
// details printed on invoices, payment terms, reminder schedule and credit rules.

import { country, here } from './country';
import { db } from './db';
import { localDocs } from './localDocs';
import { CompanyDetails, CreditPolicy, DEFAULT_CREDIT_POLICY, DEFAULT_REMINDERS, ReminderRule } from './invoicing';
import { home, ukTax } from './homeCurrency';

export interface InvoiceSettings {
  company: CompanyDetails;
  termsDays: number;
  prefix: string;
  reminders: ReminderRule[];
  /** Send due reminders by themselves whenever Biscuit is open. */
  autoSendReminders: boolean;
  credit: CreditPolicy;
  /** The VAT number someone took out on purpose, so a blank one here isn't mistaken for one never filled in. */
  vatRemoved?: string;
}

/** The business details a team shares (sync/businessDetailsSync.ts). The VAT number is shared too, by its own rules. */
export const SHARED_DETAILS = ['name', 'address', 'email', 'phone', 'companyNumber', 'bankName', 'sortCode', 'accountNumber', 'iban', 'bic', 'footer'] as const;
export type DetailKey = (typeof SHARED_DETAILS)[number];
export type BusinessDetails = Record<DetailKey, string>;

/** Fired when team sync brings in business details, so open screens use them. */
export const BUSINESS_DETAILS_EVENT = 'biscuit:business-details';
/** "gb 123 4567 89" and "123456789" are the same VAT number. */
export const plainVatNumber = (n?: string) => (n || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^GB/, '');

/** Enough for a customer to see who a quote or invoice is from. */
export const hasDetails = (c?: Pick<CompanyDetails, 'name' | 'address'>): boolean => !!(c?.name?.trim() && c.address?.trim());

const KEY = 'biscuit_invoice_settings';

export async function loadInvoiceSettings(): Promise<InvoiceSettings> {
  const saved: any = (await db.settings.get(KEY).catch(() => null))?.value;
  const bank: any = await db.settings.get('operatingBank').catch(() => null);
  let vrn = '';
  try { vrn = JSON.parse(localDocs.getItem('biscuit_crm_hmrc_settings') || '{}').vrn || ''; } catch {}
  const base: InvoiceSettings = {
    company: {
      name: localStorage.getItem('biscuit_crm_company_name') || '',
      email: localStorage.getItem('biscuit_crm_user_email') || '',
      vatNumber: vrn ? `GB${String(vrn).replace(/^GB/i, '')}` : '',
      bankName: bank?.bankName || bank?.value?.bankName || '',
      sortCode: bank?.sortCode || bank?.value?.sortCode || '',
      accountNumber: bank?.accountNumber || bank?.value?.accountNumber || '',
      invoicePrefix: 'INV',
    },
    termsDays: 30,
    prefix: 'INV',
    reminders: DEFAULT_REMINDERS,
    autoSendReminders: false,
    credit: DEFAULT_CREDIT_POLICY,
  };
  // A number kept from before means nothing where Biscuit doesn't work out tax.
  if (!ukTax()) base.company.vatNumber = '';
  if (!saved) return base;
  // The one kept for HMRC fills a blank, unless that's the number they took out.
  if (saved.vatRemoved && plainVatNumber(saved.vatRemoved) === plainVatNumber(base.company.vatNumber)) base.company.vatNumber = '';
  return {
    ...base,
    ...saved,
    company: { ...base.company, ...Object.fromEntries(Object.entries(saved.company || {}).filter(([k, v]) => v !== '' && v != null && (k !== 'vatNumber' || ukTax() || (country() !== 'GB' && country() !== 'XX' && !!here().taxNumber && !/^\s*GB/i.test(String(v)))))) },
    reminders: Array.isArray(saved.reminders) && saved.reminders.length ? saved.reminders : DEFAULT_REMINDERS,
    credit: { ...DEFAULT_CREDIT_POLICY, ...(saved.credit || {}) },
  };
}

/** Later than the last save, even if this computer's clock was put back: team sync goes by it. */
const laterThan = (was?: string) => new Date(Math.max(Date.now(), (Date.parse(was || '') || 0) + 1)).toISOString();
const savedRow = async (): Promise<any> => db.settings.get(KEY);

export async function saveInvoiceSettings(s: InvoiceSettings) {
  await db.settings.put({ key: KEY, value: s, updatedAt: laterThan((await savedRow())?.updatedAt) } as any);
}

/** The business details as saved here, without the ones Biscuit fills in from elsewhere, and when. */
export async function savedDetails(): Promise<{ values: BusinessDetails; at: string }> {
  const row = await savedRow();
  return { values: Object.fromEntries(SHARED_DETAILS.map((k) => [k, String(row?.value?.company?.[k] ?? '').trim()])) as BusinessDetails, at: String(row?.updatedAt || '') };
}

/** Changes just these details. With `at`, only if nothing was saved since; returns when it was saved, or null if not. */
export async function patchCompany(patch: Partial<CompanyDetails>, at?: string, extra: Partial<InvoiceSettings> = {}): Promise<string | null> {
  const saved = await db.transaction('rw', db.settings, async () => {
    const row = await savedRow();
    if (at !== undefined && at !== String(row?.updatedAt || '')) return null;
    const updatedAt = laterThan(row?.updatedAt);
    await db.settings.put({ key: KEY, value: { ...row?.value, ...extra, company: { ...row?.value?.company, ...patch } }, updatedAt } as any);
    return updatedAt;
  });
  if (saved && patch.name !== undefined) localStorage.setItem('biscuit_crm_company_name', patch.name);
  return saved;
}

/**
 * Saves a settings form. `opened` is what the form started from: details that
 * weren't touched keep what arrived from the team meanwhile.
 */
export async function saveSettingsForm(s: InvoiceSettings, opened: InvoiceSettings): Promise<InvoiceSettings> {
  const now = await loadInvoiceSettings();
  const touched = (s.company.vatNumber || '') !== (opened.company.vatNumber || '');
  const vatNumber = (touched ? s : now).company.vatNumber?.trim() || '';
  const vatRemoved = vatNumber ? undefined : touched ? opened.company.vatNumber : now.vatRemoved;
  const row = await savedRow(), company = { ...s.company, vatNumber };
  for (const k of SHARED_DETAILS) {
    const typed = s.company[k] || '', untouched = typed === (opened.company[k] || '');
    // One Biscuit filled in, such as their own email, only becomes the business's on the first save or if they type it.
    company[k] = !untouched ? typed.trim() : row ? String(row.value?.company?.[k] ?? '') : now.company[k] || '';
    if (k === 'name' && (!untouched || !row)) localStorage.setItem('biscuit_crm_company_name', company.name);
  }
  await saveInvoiceSettings({ ...s, company, vatRemoved });
  return loadInvoiceSettings();
}

/** What one of a currency is worth in the home one. */
export async function fetchHomeRate(currency: string, date?: string): Promise<number> {
  const q = new URLSearchParams({ from: currency, to: home() });
  if (date) q.set('date', date);
  const res = await fetch(`/api/fx?${q}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !(body.rate > 0)) throw new Error(body.error || 'No rate available. Type it in instead.');
  return body.rate;
}
