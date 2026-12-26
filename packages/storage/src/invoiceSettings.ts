// packages/storage/src/invoiceSettings.ts
//
// Invoice settings kept in the local database (and in backups): business
// details printed on invoices, payment terms, reminder schedule and credit rules.

import { db } from './db';
import { localDocs } from './localDocs';
import { CompanyDetails, CreditPolicy, DEFAULT_CREDIT_POLICY, DEFAULT_REMINDERS, ReminderRule } from './invoicing';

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

/** Fired when team sync brings in the VAT number, so open screens use it. */
export const BUSINESS_DETAILS_EVENT = 'biscuit:business-details';
/** "gb 123 4567 89" and "123456789" are the same VAT number. */
export const plainVatNumber = (n?: string) => (n || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^GB/, '');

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
  if (!saved) return base;
  // The one kept for HMRC fills a blank, unless that's the number they took out.
  if (saved.vatRemoved && plainVatNumber(saved.vatRemoved) === plainVatNumber(base.company.vatNumber)) base.company.vatNumber = '';
  return {
    ...base,
    ...saved,
    company: { ...base.company, ...Object.fromEntries(Object.entries(saved.company || {}).filter(([, v]) => v !== '' && v != null)) },
    reminders: Array.isArray(saved.reminders) && saved.reminders.length ? saved.reminders : DEFAULT_REMINDERS,
    credit: { ...DEFAULT_CREDIT_POLICY, ...(saved.credit || {}) },
  };
}

export async function saveInvoiceSettings(s: InvoiceSettings) {
  await db.settings.put({ key: KEY, value: s, updatedAt: new Date().toISOString() } as any);
}

/**
 * Saves a settings form. `opened` is what the form started from: if the VAT
 * number wasn't touched, one that arrived from the team meanwhile is kept.
 */
export async function saveSettingsForm(s: InvoiceSettings, opened: InvoiceSettings): Promise<InvoiceSettings> {
  const now = await loadInvoiceSettings();
  const touched = (s.company.vatNumber || '') !== (opened.company.vatNumber || '');
  const vatNumber = (touched ? s : now).company.vatNumber?.trim() || '';
  const vatRemoved = vatNumber ? undefined : touched ? opened.company.vatNumber : now.vatRemoved;
  const next = { ...s, company: { ...s.company, vatNumber }, vatRemoved };
  await saveInvoiceSettings(next);
  return next;
}

export async function fetchGbpRate(currency: string, date?: string): Promise<number> {
  const q = new URLSearchParams({ from: currency });
  if (date) q.set('date', date);
  const res = await fetch(`/api/fx?${q}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !(body.rate > 0)) throw new Error(body.error || 'No rate available. Type it in instead.');
  return body.rate;
}
