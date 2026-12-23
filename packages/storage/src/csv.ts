// packages/storage/src/csv.ts
// Every spreadsheet Biscuit exports goes through here, so names and notes typed
// by customers can't break the columns or run as a formula when it's opened.

const PLAIN_NUMBER = /^[+-]?[\d\s().,]+$/; // also phone numbers such as +44 7700 900123

export function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  // Excel and Sheets run a cell that starts with one of these. A leading ' makes it text.
  const safe = /^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(rows: unknown[][]): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

export function downloadCsv(rows: unknown[][], fileName: string) {
  // The mark at the start tells Excel it's UTF-8, so £ signs and accents survive.
  const url = URL.createObjectURL(new Blob(['\ufeff', toCsv(rows)], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
