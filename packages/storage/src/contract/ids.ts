// packages/storage/src/contract/ids.ts
//
// Globally unique record identifiers (docs/architecture.md, section 3).
//
// IndexedDB auto-increment IDs (1, 2, 3 ...) are only unique inside one browser,
// so two devices both create "contact 5". Every synchronised record instead gets
// a UUIDv7: 48 bits of millisecond timestamp followed by random bits. They are
// unique across devices without coordination, and sort roughly by creation time,
// which keeps IndexedDB and provider indexes tidy.

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function newRecordId(now: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let ts = now;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ts & 0xff;
    ts = Math.floor(ts / 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isRecordId(value: unknown): value is string {
  return typeof value === 'string' && UUID_V7.test(value);
}
