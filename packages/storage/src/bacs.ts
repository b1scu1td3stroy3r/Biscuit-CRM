// packages/storage/src/bacs.ts
//
// Builds supplier payment files for UK bank upload.
//
// Standard 18 here means the payment records themselves: one 100-character
// line per payment (transaction code 99, Bacs credit) and a contra line
// (code 17) debiting the business's own account with the total. Business
// banking portals such as NatWest Bankline, Barclays.net and Lloyds Commercial
// Banking Online accept this layout for bulk payments. The VOL1/HDR1/UHL1
// labels are only needed when submitting straight to Bacs with your own
// Service User Number, and Bacs-approved software adds those.
//
// The CSV is the fallback: payee, sort code, account, amount, reference. Most
// portals import it, though column order sometimes needs matching to the
// bank's template.
//
// Biscuit checks the shape of sort codes and account numbers. It does not run
// Vocalink's modulus check, which needs a licensed weights table; the bank
// does that on upload.

export interface PayerAccount {
  accountName: string;
  sortCode: string;
  accountNumber: string;
}

export interface SupplierPayment {
  id: string;
  payeeName: string;
  sortCode: string;
  accountNumber: string;
  amount: number; // pounds
  reference: string;
}

/** Characters Bacs allows in names and references. */
export function bacsText(input: string, length = 18): string {
  const clean = String(input || '')
    .toUpperCase()
    .replace(/[^A-Z0-9.&/\- ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.slice(0, length).padEnd(length, ' ');
}

/** 12-34-56, 12 34 56 or 123456 → 123456, or null. */
export function normaliseSortCode(input: string): string | null {
  const digits = String(input || '').replace(/[\s-]/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}

/** UK accounts are 8 digits; older 6 or 7 digit accounts are padded with leading zeros. */
export function normaliseAccountNumber(input: string): string | null {
  const digits = String(input || '').replace(/[\s-]/g, '');
  return /^\d{6,8}$/.test(digits) ? digits.padStart(8, '0') : null;
}

/** Bacs references need at least 6 letters or digits, and not all the same one. */
export function referenceProblem(reference: string): string | null {
  const core = bacsText(reference).replace(/[^A-Z0-9]/g, '');
  if (core.length < 6) return 'needs at least 6 letters or numbers';
  if (/^(.)\1+$/.test(core)) return 'cannot be the same character repeated';
  return null;
}

const toPence = (pounds: number) => Math.round((Number(pounds) || 0) * 100);

/** Problems in plain words, one per issue. An empty list means the batch can be built. */
export function checkBatch(payer: PayerAccount, payments: SupplierPayment[]): string[] {
  const problems: string[] = [];
  if (!bacsText(payer.accountName).trim()) problems.push('Your account name is missing.');
  if (!normaliseSortCode(payer.sortCode)) problems.push('Your sort code must be 6 digits.');
  if (!normaliseAccountNumber(payer.accountNumber)) problems.push('Your account number must be 8 digits.');
  if (!payments.length) problems.push('There are no payments in this batch.');
  for (const p of payments) {
    const who = p.payeeName || p.id;
    if (!bacsText(p.payeeName).trim()) problems.push(`${p.id}: the payee name is missing.`);
    if (!normaliseSortCode(p.sortCode)) problems.push(`${who}: the sort code must be 6 digits.`);
    if (!normaliseAccountNumber(p.accountNumber)) problems.push(`${who}: the account number must be 8 digits.`);
    const pence = toPence(p.amount);
    if (!(pence > 0)) problems.push(`${who}: the amount must be more than £0.`);
    if (pence > 99999999999) problems.push(`${who}: the amount is too large for one Bacs payment.`);
    const ref = referenceProblem(p.reference);
    if (ref) problems.push(`${who}: the reference ${ref}.`);
    if (
      normaliseSortCode(p.sortCode) === normaliseSortCode(payer.sortCode) &&
      normaliseAccountNumber(p.accountNumber) === normaliseAccountNumber(payer.accountNumber)
    ) {
      problems.push(`${who}: this pays your own account.`);
    }
  }
  return problems;
}

function record(destSort: string, destAcc: string, code: '99' | '17', origSort: string, origAcc: string, pence: number, userName: string, reference: string, destName: string): string {
  const line =
    destSort + destAcc + '0' + code + origSort + origAcc + '    ' + String(pence).padStart(11, '0') + bacsText(userName) + bacsText(reference) + bacsText(destName);
  if (line.length !== 100) throw new Error('Internal error: Standard 18 record is not 100 characters.');
  return line;
}

export interface BuiltBatch {
  content: string;
  count: number;
  totalPence: number;
}

/** Standard 18 payment records plus contra. Throws with every problem if the batch is not valid. */
export function buildStandard18(payer: PayerAccount, payments: SupplierPayment[]): BuiltBatch {
  const problems = checkBatch(payer, payments);
  if (problems.length) throw new Error(problems.join('\n'));
  const origSort = normaliseSortCode(payer.sortCode)!;
  const origAcc = normaliseAccountNumber(payer.accountNumber)!;
  const lines: string[] = [];
  let total = 0;
  for (const p of payments) {
    const pence = toPence(p.amount);
    total += pence;
    lines.push(record(normaliseSortCode(p.sortCode)!, normaliseAccountNumber(p.accountNumber)!, '99', origSort, origAcc, pence, payer.accountName, p.reference, p.payeeName));
  }
  lines.push(record(origSort, origAcc, '17', origSort, origAcc, total, payer.accountName, 'CONTRA', payer.accountName));
  return { content: lines.join('\r\n') + '\r\n', count: payments.length, totalPence: total };
}

const csvCell = (v: string) => {
  // Quote everything, and stop spreadsheet apps treating a cell as a formula.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** Generic bulk payment CSV, checked the same way as Standard 18. */
export function buildPaymentCsv(payer: PayerAccount, payments: SupplierPayment[]): BuiltBatch {
  const problems = checkBatch(payer, payments);
  if (problems.length) throw new Error(problems.join('\n'));
  let total = 0;
  const rows = [['Payee name', 'Sort code', 'Account number', 'Amount', 'Reference'].map(csvCell).join(',')];
  for (const p of payments) {
    const pence = toPence(p.amount);
    total += pence;
    rows.push([bacsText(p.payeeName).trim(), normaliseSortCode(p.sortCode)!, normaliseAccountNumber(p.accountNumber)!, (pence / 100).toFixed(2), bacsText(p.reference).trim()].map(csvCell).join(','));
  }
  return { content: rows.join('\r\n') + '\r\n', count: payments.length, totalPence: total };
}
