// packages/storage/src/signatureDigest.ts
//
// A fingerprint of a signed contract record. It covers every field and the whole
// drawing. It shows whether a record was changed after signing by someone who
// didn't also redo the fingerprint; it doesn't prove who signed.

export interface SignedFields { documentTitle: string; signerName: string; signerEmail: string; timestamp: string; signature: string }

export async function signatureDigest(f: SignedFields): Promise<string> {
  // A JSON list keeps the fields apart, so text can't slide from one into the next.
  const data = new TextEncoder().encode(JSON.stringify([f.documentTitle, f.signerName, f.signerEmail, f.timestamp, f.signature]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) => b.toString(16).padStart(2, '0')).join('');
}
