// packages/storage/src/importRecords.ts
// Imports for suppliers and quotes from CSV, and saving staff with their managers.
// Customers and staff are read by importUtils.ts.

import { dayHere, monthFirst } from './country';
import { db, EmployeeProfile } from './db';
import { ParseResult, parseCSV } from './importUtils';
import { sha256Hex } from './apiRelay';
import { addRecord, listRecords } from './recordTables';
import { newRecordId } from './contract/ids';
import { Quote, QuoteLine, QuoteStatus } from './quoting';
import { ukTax } from './homeCurrency';
import { codeForPercent } from './taxRates';
import { usualCode, VAT_CODES, VatCode } from './vat';

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');
const num = (v: string | undefined) => { const n = parseFloat(String(v ?? '').replace(/[£$€,\s%]/g, '')); return Number.isFinite(n) ? n : NaN; };
const isEmail = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/** YYYY-MM-DD, or DD/MM/YYYY (MM/DD/YYYY in the US and Canada) → YYYY-MM-DD. */
export function ukDate(v: string): string {
  const s = (v || '').trim();
  if (isDate(s)) return s;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (!m) return '';
  const [month, day] = monthFirst() ? [m[1], m[2]] : [m[2], m[1]];
  return `${m[3]}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function table(text: string) {
  const rows = parseCSV(text);
  const headers = (rows[0] || []).map(norm);
  const idx = (names: string[]) => headers.findIndex((h) => names.includes(h));
  return { rows: rows.slice(1), idx };
}

// ---- Suppliers ----

export interface SupplierRow { name: string; contact: string; email: string; phone?: string; vatNumber: string; paymentTerms: string; address?: string; status: 'Approved' | 'Pending Review' | 'Dormant' }

export function parseSuppliersCSV(text: string): ParseResult<SupplierRow> {
  const { rows, idx } = table(text);
  if (!rows.length) return { valid: [], errors: ['The file has no rows under the headings.'] };
  const c = {
    name: idx(['supplier', 'suppliername', 'vendor', 'vendorname', 'company', 'name']),
    contact: idx(['contact', 'contactname', 'contactperson']),
    email: idx(['email', 'emailaddress']),
    phone: idx(['phone', 'telephone']),
    vat: idx(['vat', 'vatnumber', 'vatno', 'vatregistration']),
    terms: idx(['paymentterms', 'terms']),
    address: idx(['address', 'billingaddress']),
    status: idx(['status']),
  };
  const valid: SupplierRow[] = []; const errors: string[] = [];
  rows.forEach((r, i) => {
    const name = c.name !== -1 ? r[c.name] : '';
    if (!name) return errors.push(`Row ${i + 2}: no supplier name, skipped.`);
    const email = c.email !== -1 ? r[c.email] : '';
    if (email && !isEmail(email)) errors.push(`Row ${i + 2}: "${email}" isn't an email address; left blank.`);
    const st = (c.status !== -1 ? r[c.status] : '').toLowerCase();
    valid.push({
      name, contact: c.contact !== -1 ? r[c.contact] : '', email: isEmail(email) ? email.toLowerCase() : '',
      phone: c.phone !== -1 ? r[c.phone] || undefined : undefined, vatNumber: c.vat !== -1 ? r[c.vat] : '',
      paymentTerms: (c.terms !== -1 && r[c.terms]) || 'Net 30', address: c.address !== -1 ? r[c.address] || undefined : undefined,
      status: st.includes('dormant') || st.includes('inactive') ? 'Dormant' : st.includes('pending') || st.includes('review') ? 'Pending Review' : 'Approved',
    });
  });
  return { valid, errors };
}

/** Adds suppliers that aren't already there (matched by name). */
export async function importSuppliers(rows: SupplierRow[]): Promise<{ added: number; skipped: string[] }> {
  const all = await listRecords<{ id: string; name: string; syncId?: string }>('procurementVendors');
  const existing = new Set(all.map((v) => v.name.trim().toLowerCase())), taken = new Set(all.flatMap((v) => [v.id, v.syncId]));
  const skipped: string[] = []; let added = 0;
  for (const r of rows) {
    const key = r.name.trim().toLowerCase();
    if (existing.has(key)) { skipped.push(r.name); continue; }
    // The same on every computer, so two people importing one list before they share it don't get everybody twice.
    // Somebody renamed since still has theirs, so a new one with the old name can't take it.
    const same = `ven-${(await sha256Hex(key)).slice(0, 32)}`, id = taken.has(same) ? `ven-${newRecordId()}` : same;
    await addRecord('procurementVendors', { ...r, id, syncId: id });
    taken.add(id);
    existing.add(key); added++;
  }
  return { added, skipped };
}

// ---- Quotes (one row per line; rows with the same quote number make one quote) ----

export interface QuoteImport { number: string; customer: string; customerEmail: string; status: QuoteStatus; validUntil: string; depositPct: number; notes?: string; lines: QuoteLine[] }

const STATUS_WORDS: [RegExp, QuoteStatus][] = [[/accept|won/, 'accepted'], [/declin|lost|reject/, 'declined'], [/sent|issued|open/, 'sent'], [/draft|^$/, 'draft']];
const VAT_WORDS: Record<string, VatCode> = { standard: 'standard', '20': 'standard', '20%': 'standard', reduced: 'reduced', '5': 'reduced', '5%': 'reduced', zero: 'zero', '0': 'zero', '0%': 'zero', exempt: 'exempt', overseas: 'overseas', outside: 'outside_scope', outsidescope: 'outside_scope' };

export function parseQuotesCSV(text: string): ParseResult<QuoteImport> {
  const { rows, idx } = table(text);
  if (!rows.length) return { valid: [], errors: ['The file has no rows under the headings.'] };
  const c = {
    ref: idx(['quote', 'quotenumber', 'quoteref', 'quoteno', 'reference', 'ref']),
    customer: idx(['customer', 'company', 'customername', 'account']),
    email: idx(['customeremail', 'email']),
    status: idx(['status']),
    valid: idx(['validuntil', 'expires', 'expirydate', 'validto']),
    deposit: idx(['deposit', 'depositpct', 'depositpercent']),
    notes: idx(['notes', 'note']),
    desc: idx(['description', 'item', 'product', 'line']),
    qty: idx(['quantity', 'qty']),
    price: idx(['unitprice', 'price', 'rate']),
    disc: idx(['discount', 'discountpct', 'discountpercent']),
    vat: idx(['vat', 'vatcode', 'vatrate', 'taxrate']),
    cost: idx(['unitcost', 'cost']),
  };
  const errors: string[] = [];
  if (c.ref === -1 || c.customer === -1 || c.desc === -1) return { valid: [], errors: ['Needs at least these columns: Quote Number, Customer, Description.'] };
  const byRef = new Map<string, QuoteImport>();
  rows.forEach((r, i) => {
    const row = i + 2;
    const ref = r[c.ref]?.trim();
    const desc = r[c.desc]?.trim();
    if (!ref || !desc) return errors.push(`Row ${row}: needs a quote number and a description, skipped.`);
    const qty = c.qty !== -1 ? num(r[c.qty]) : 1;
    const price = c.price !== -1 ? num(r[c.price]) : NaN;
    if (!(qty > 0) || !(price >= 0)) return errors.push(`Row ${row}: quantity or price isn't a number, skipped.`);
    const disc = c.disc !== -1 && r[c.disc] ? num(r[c.disc]) : 0;
    const vatRaw = (c.vat !== -1 ? r[c.vat] : '').toLowerCase().replace(/\s+/g, '');
    const pct = /^\d+(\.\d+)?%?$/.test(vatRaw) ? parseFloat(vatRaw) : null, named = VAT_CODES.find((v) => v.label.toLowerCase().replace(/\s+/g, '') === vatRaw)?.code;
    const vatCode = !ukTax() ? named ?? (pct !== null ? codeForPercent(pct) : vatRaw ? 'exempt' : usualCode()) : (VAT_WORDS[vatRaw] || (VAT_CODES.find((v) => v.code === vatRaw)?.code) || 'standard') as VatCode;
    const cost = c.cost !== -1 && r[c.cost] ? num(r[c.cost]) : NaN;
    let q = byRef.get(ref);
    if (!q) {
      const st = (c.status !== -1 ? r[c.status] : '').toLowerCase().trim();
      const validUntil = c.valid !== -1 ? ukDate(r[c.valid]) : '';
      if (c.valid !== -1 && r[c.valid] && !validUntil) errors.push(`Row ${row}: valid-until date "${r[c.valid]}" not understood; set to 30 days from today.`);
      const email = c.email !== -1 ? r[c.email] : '';
      q = {
        number: ref, customer: r[c.customer] || '', customerEmail: isEmail(email) ? email.toLowerCase() : '',
        status: STATUS_WORDS.find(([re]) => re.test(st))?.[1] || 'draft',
        validUntil: validUntil || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
        depositPct: c.deposit !== -1 && r[c.deposit] ? Math.max(0, Math.min(100, num(r[c.deposit]) || 0)) : 0,
        notes: c.notes !== -1 ? r[c.notes] || undefined : undefined, lines: [],
      };
      byRef.set(ref, q);
    }
    q.lines.push({ description: desc, quantity: qty, unitPrice: price, discountPct: Number.isFinite(disc) ? Math.max(0, Math.min(100, disc)) : 0, vatCode, unitCost: Number.isFinite(cost) ? cost : undefined });
  });
  return { valid: [...byRef.values()], errors };
}

/**
 * Saves imported quotes against existing customers (matched by company or
 * contact name, then email). Sent, accepted and declined quotes come in as they
 * were in the old system: they aren't re-approved.
 */
export async function importQuotes(quotes: QuoteImport[], by: Pick<EmployeeProfile, 'id' | 'name'>): Promise<{ added: number; skipped: string[]; unmatched: string[] }> {
  const [contacts, existing] = await Promise.all([db.contacts.toArray(), db.quotes.toArray()]);
  const numbers = new Set(existing.map((q) => q.number));
  const skipped: string[] = []; const unmatched: string[] = []; let added = 0;
  const now = new Date().toISOString();
  for (const q of quotes) {
    if (numbers.has(q.number)) { skipped.push(q.number); continue; }
    const key = q.customer.trim().toLowerCase();
    const c = contacts.find((x) => (x.company || '').trim().toLowerCase() === key || x.name.trim().toLowerCase() === key)
      || (q.customerEmail ? contacts.find((x) => (x.email || '').toLowerCase() === q.customerEmail) : undefined);
    if (!c) unmatched.push(`${q.number} (${q.customer})`);
    const quote: Quote = {
      id: newRecordId(), number: q.number, version: 1, contactId: c?.id, customerName: c ? (c.company || c.name) : q.customer,
      customerEmail: c?.email || q.customerEmail, lines: q.lines, validUntil: q.validUntil, depositPct: q.depositPct,
      orderType: 'on_account', notes: q.notes, status: q.status, createdBy: by.name, createdById: by.id,
      approval: q.status !== 'draft' ? { rank: 0, reasons: [], requestedAt: now, decidedBy: 'Imported', decidedAt: now, approved: true, note: 'Imported from another system' } : undefined,
      sentAt: q.status !== 'draft' ? now : undefined, decidedOn: q.status === 'accepted' || q.status === 'declined' ? dayHere(now) : undefined,
      createdAt: now, updatedAt: now,
    };
    await db.quotes.put(quote);
    numbers.add(q.number); added++;
  }
  return { added, skipped, unmatched };
}

// ---- Staff, with managers matched by name ----

export async function importStaff(rows: (Partial<EmployeeProfile> & { managerName?: string })[]): Promise<{ added: number; skipped: string[]; managersLinked: number; managersMissing: string[] }> {
  const existing = await db.employees.toArray();
  const taken = new Set(existing.flatMap((e) => [e.name.trim().toLowerCase(), (e.email || '').toLowerCase()].filter(Boolean)));
  const skipped: string[] = []; let added = 0;
  const pending: { id: number; manager: string; name: string }[] = [];
  for (const r of rows) {
    const name = (r.name || '').trim();
    if (!name || taken.has(name.toLowerCase()) || (r.email && taken.has(r.email.toLowerCase()))) { skipped.push(name || '(no name)'); continue; }
    const { managerName, ...rest } = r;
    const id = await db.employees.add({
      ...rest, name, role: r.role || 'Specialist', department: r.department || 'Sales', tier: r.tier || 'Staff',
      status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false,
    } as EmployeeProfile);
    taken.add(name.toLowerCase()); if (r.email) taken.add(r.email.toLowerCase());
    if (managerName) pending.push({ id, manager: managerName.trim().toLowerCase(), name });
    added++;
  }
  const all = await db.employees.toArray();
  let managersLinked = 0; const managersMissing: string[] = [];
  for (const p of pending) {
    const m = all.find((e) => e.name.trim().toLowerCase() === p.manager && e.id !== p.id);
    if (m) { await db.employees.update(p.id, { primaryManagerId: m.id }); managersLinked++; }
    else managersMissing.push(`${p.name} → ${p.manager}`);
  }
  return { added, skipped, managersLinked, managersMissing };
}
