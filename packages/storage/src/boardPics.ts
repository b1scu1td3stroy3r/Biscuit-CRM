// packages/storage/src/boardPics.ts
//
// Photos on board items. An item holds only a list of them: an ID, and the key
// that opens it. The pictures are kept apart, so a board with a thousand photos
// still loads and syncs like one without. Rules only; boardPicStore.ts keeps them.

export interface Pic { id: string; key: string }
/** On one item, in one column. */
export const MAX_PICS = 6;
/** Characters, once it's been made smaller. About 1.1 MB. */
export const MAX_PIC = 1_500_000;

const isPic = (p: any): p is Pic => !!p && typeof p === 'object' && typeof p.id === 'string' && /^[0-9a-f-]{36}$/.test(p.id) && typeof p.key === 'string' && /^[\w-]{43}$/.test(p.key);
/** Undefined if there aren't any, like any other empty column. */
export function cleanPics(v: unknown): Pic[] | undefined {
  const seen = new Set<string>(), out = (Array.isArray(v) ? v : []).filter(isPic).filter((p) => !seen.has(p.id) && !!seen.add(p.id)).slice(0, MAX_PICS).map((p) => ({ id: p.id, key: p.key }));
  return out.length ? out : undefined;
}
/** Every photo in an item's columns, including columns this version doesn't show. */
export const picsIn = (values: unknown): Pic[] => (values && typeof values === 'object' ? Object.values(values).flatMap((v) => (Array.isArray(v) ? v.filter(isPic) : [])) : []);
export const sayPics = (n: number) => `${n} ${n === 1 ? 'photo' : 'photos'}`;

/** A photo made here is always a JPEG, so anything else that arrives isn't one, whatever it says. */
export const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
export const JPEG = 'data:image/jpeg;base64,';
export const isPhoto = (d: unknown): d is string => typeof d === 'string' && d.length <= MAX_PIC && d.startsWith(`${JPEG}/9j/`) && /^[A-Za-z0-9+/]+={0,2}$/.test(d.slice(JPEG.length));
export function toBytes(data: string): Uint8Array { const s = atob(data.slice(JPEG.length)), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }
export function toData(b: Uint8Array): string { let s = ''; for (let i = 0; i < b.length; i += 30_000) s += String.fromCharCode(...b.subarray(i, i + 30_000)); return JPEG + btoa(s); }
