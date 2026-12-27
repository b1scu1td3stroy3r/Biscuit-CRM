// packages/storage/src/signingCode.ts
//
// The code a customer is given by phone to sign a contract in their portal. On
// its own because the portal checks for typing mistakes, and nothing else.

/** A code to give by phone: six random digits, and one that catches a slip in typing it. */
export function newSigningCode(): string {
  const six: number[] = [];
  while (six.length < 6) for (const b of crypto.getRandomValues(new Uint8Array(12))) if (b < 250 && six.length < 6) six.push(b % 10);
  const s = six.join('');
  for (let d = 0; d < 10; d++) if (digitsAdd(s + d)) return s + d;
  return s; // never: one of the ten always works
}
/** The usual check for card numbers: any one wrong digit, and most swaps, are caught. Says nothing about whether a code is right. */
export const digitsAdd = (s: string) => [...s].reverse().reduce((t, c, i) => { const n = Number(c) * (i % 2 ? 2 : 1); return t + (n > 9 ? n - 9 : n); }, 0) % 10 === 0;
