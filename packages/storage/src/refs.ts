// packages/storage/src/refs.ts
//
// Reference numbers for invoices, credit notes and transactions. Drawn from the
// secure random generator (not Math.random, which is predictable), and long
// enough not to collide (8 symbols: about a trillion combinations). The alphabet leaves out I, O, 0 and 1, so a reference
// read out over the phone is unambiguous. It has exactly 32 symbols, which
// divide 256 evenly, so every symbol is equally likely.

const SYMBOLS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomRef(prefix: string, length = 8): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(length));
  const code = Array.from(bytes, (b) => SYMBOLS[b % 32]).join('');
  return prefix ? `${prefix}-${code}` : code;
}
