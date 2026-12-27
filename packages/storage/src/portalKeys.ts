// packages/storage/src/portalKeys.ts
//
// The customer portal's keys. The design, and who can read what, is in
// docs/customer-portal.md.
//
// Each access link has its own key pair, made in Biscuit. Biscuit keeps the
// public half and locks that customer's copy with it. The private half goes to
// the portal locked with the link's secret, and is locked again with the
// device's secret once the link is used. The portal keeps neither secret, only
// a value to check them against, so its storage can't be read by itself.
//
// Web Crypto only, so the same code runs in Biscuit, the Worker and the tests.

const enc = new TextEncoder();
const EC = { name: 'ECDH', namedCurve: 'P-256' };

/** Customers and links: 128 random bits. Secrets and checks: 256. */
export const PORTAL_ID = /^[A-Za-z0-9_-]{22}$/;
export const PORTAL_SECRET = /^[A-Za-z0-9_-]{43}$/;

/** Something locked with AES-GCM. A copy also carries the public half of the one-off key it was locked with. */
export interface Locked { iv: string; data: string; from?: string }

export const toB64Url = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64Url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const random = (bytes: number) => toB64Url(crypto.getRandomValues(new Uint8Array(bytes)));
export const newPortalId = () => random(16);
export const newPortalSecret = () => random(32);

/** One secret gives several unrelated values, one for each purpose. Knowing one says nothing about the others. */
async function derive(from: Uint8Array<ArrayBuffer>, purpose: string, salt = new Uint8Array(0)): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', from, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(`biscuit-portal|1|${purpose}`) }, key, 256));
}

/** What the portal keeps to recognise a secret. A link's and a device's differ, so neither works as the other. */
export const secretCheck = async (secret: string, kind: 'link' | 'device') => toB64Url(await derive(enc.encode(secret), `check|${kind}`));
/** Goes in a device's own forms. Another site can't know it. */
export const formToken = async (deviceSecret: string, form: string) => toB64Url(await derive(enc.encode(deviceSecret), `form|${form}`));

const aes = (raw: Uint8Array<ArrayBuffer>, use: 'encrypt' | 'decrypt') => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);
/** `about` is bound in, so something locked for one customer or link can't be passed off as another's. */
async function lock(raw: Uint8Array<ArrayBuffer>, about: string, plain: Uint8Array<ArrayBuffer>): Promise<Locked> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv: toB64Url(iv), data: toB64Url(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(about) }, await aes(raw, 'encrypt'), plain))) };
}
async function unlock(raw: Uint8Array<ArrayBuffer>, about: string, locked: Locked): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64Url(locked.iv), additionalData: enc.encode(about) }, await aes(raw, 'decrypt'), fromB64Url(locked.data)));
}

/** What Biscuit sends the portal for a new link. None of it opens anything. */
export interface LinkForPortal { check: string; key: Locked }

/** Makes a link. The secret goes in the email and nowhere else; Biscuit keeps `id` and `publicKey`. */
export async function newAccessLink(customer: string): Promise<{ id: string; secret: string; publicKey: string; forPortal: LinkForPortal }> {
  const id = newPortalId(), secret = newPortalSecret();
  const pair = (await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair;
  const privateKey = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  return {
    id, secret,
    publicKey: toB64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    forPortal: { check: await secretCheck(secret, 'link'), key: await lock(await derive(enc.encode(secret), 'key|link'), `${customer}|${id}|link`, privateKey) },
  };
}

export const linkAddress = (portal: string, customer: string, secret: string) => `${portal.replace(/\/+$/, '')}/in/${customer}.${secret}`;

/** The portal's half of using a link: the same private key, locked with the device's secret instead. */
export async function relockForDevice(customer: string, id: string, key: Locked, linkSecret: string, deviceSecret: string): Promise<Locked> {
  const privateKey = await unlock(await derive(enc.encode(linkSecret), 'key|link'), `${customer}|${id}|link`, key);
  return lock(await derive(enc.encode(deviceSecret), 'key|device'), `${customer}|${id}|device`, privateKey);
}

const copyKey = async (mine: CryptoKey, theirs: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>) =>
  derive(new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, EC, false, []) }, mine, 256)), 'copy', salt);

/** Locks something so that only the holder of the private half can open it. */
async function lockFor(publicKey: string, about: string, value: unknown): Promise<Locked> {
  const pair = (await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair;
  const from = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { ...(await lock(await copyKey(pair.privateKey, fromB64Url(publicKey), from), about, enc.encode(JSON.stringify(value)))), from: toB64Url(from) };
}
async function openFor(pkcs8: Uint8Array<ArrayBuffer>, about: string, locked: Locked): Promise<unknown> {
  const mine = await crypto.subtle.importKey('pkcs8', pkcs8, EC, false, ['deriveBits']), from = fromB64Url(locked.from || '');
  return JSON.parse(new TextDecoder().decode(await unlock(await copyKey(mine, from, from), about, locked)));
}

/**
 * Locks a customer's copy for one link or device. `publicKey` must come from
 * Biscuit's own records, never from the portal: someone who could add a key
 * there would be sent the next copy.
 */
export const lockCopy = (customer: string, id: string, publicKey: string, copy: unknown) => lockFor(publicKey, `${customer}|${id}|copy`, copy);

/** Opens a copy with the secret from the device's cookie. */
export async function openCopy(customer: string, id: string, key: Locked, deviceSecret: string, copy: Locked): Promise<unknown> {
  const pkcs8 = await unlock(await derive(enc.encode(deviceSecret), 'key|device'), `${customer}|${id}|device`, key);
  return openFor(pkcs8, `${customer}|${id}|copy`, copy);
}

/**
 * The keys for what comes back on one link. Biscuit keeps the private half. The
 * public half goes inside the locked copy, so only the customer's own device can
 * use it: the publishing token alone can't write a reply, or read one.
 */
export async function newReplyKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = (await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair;
  return { publicKey: toB64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), privateKey: toB64Url(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))) };
}
const reply = (customer: string, access: string, id: string) => `${customer}|${access}|${id}|reply`;
export const lockReply = (customer: string, access: string, id: string, publicKey: string, value: unknown) => lockFor(publicKey, reply(customer, access, id), value);
export const openReply = (customer: string, access: string, id: string, privateKey: string, locked: Locked) => openFor(fromB64Url(privateKey), reply(customer, access, id), locked);

/** Someone asking for a new link isn't signed in, so theirs is locked with a key made from the publishing token. It's never in the portal's storage. */
export const lockAsk = async (token: string, id: string, value: unknown) => lock(await derive(enc.encode(token), 'key|inbox'), `${id}|ask`, enc.encode(JSON.stringify(value)));
export const openAsk = async (token: string, id: string, locked: Locked): Promise<unknown> => JSON.parse(new TextDecoder().decode(await unlock(await derive(enc.encode(token), 'key|inbox'), `${id}|ask`, locked)));

/**
 * Names exactly what a customer was asked to sign. Not shortened, unlike a
 * quote's. Whether your side has signed yet isn't part of it, because that can
 * change without changing what they're agreeing to.
 */
export async function contractRef(customer: string, contract: { ref: string; oursSigned: unknown; signed: unknown }): Promise<string> {
  const { ref: _, oursSigned: __, signed: ___, ...shown } = contract;
  return toB64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`biscuit-portal|1|contract|${customer}|${JSON.stringify(shown)}`))));
}

/** An item's name in one customer's portal. It's made from a random key, so it says nothing about the stock code, and two customers can't compare. */
export async function itemId(customer: string, key: string): Promise<string> {
  return toB64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`biscuit-portal|1|item-id|${customer}|${key}`))).subarray(0, 16));
}

/** Names an item exactly as one customer was shown it: its name, prices and VAT. Stock words change too often to count. */
export async function itemRef(customer: string, item: { id: string; name: string; prices: [number, number][]; vat: string }): Promise<string> {
  const shown = [item.id, item.name, item.prices, item.vat];
  return toB64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`biscuit-portal|1|item|${customer}|${JSON.stringify(shown)}`))).subarray(0, 16));
}

/**
 * Names exactly what a customer was shown. The portal can't make one, only pass
 * it back; Biscuit works it out again, so a yes to anything different won't match.
 */
export async function quoteRef(customer: string, quote: { ref?: string }): Promise<string> {
  const { ref: _, ...shown } = quote;
  return toB64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`biscuit-portal|1|quote|${customer}|${JSON.stringify(shown)}`))).subarray(0, 16));
}

// ---- files in a conversation ----

/** A chat file's ID as the portal has it, and back. The same 128 bits, written two ways. */
export const portalFileId = (uuid: string) => toB64Url(Uint8Array.from(uuid.replace(/-/g, '').match(/../g) ?? [], (h) => parseInt(h, 16)));
export const chatFileId = (id: string) => { const h = Array.from(fromB64Url(id), (b) => b.toString(16).padStart(2, '0')).join(''); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
/** Each file has a key of its own, which is only ever inside something locked for one side: a copy, or a reply. */
export async function lockFile(customer: string, id: string, key: string, bytes: ArrayBuffer): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(`${customer}|${id}|file`) }, await aes(fromB64Url(key), 'encrypt'), bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return out;
}
export const openPortalFile = async (customer: string, id: string, key: string, locked: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> =>
  crypto.subtle.decrypt({ name: 'AES-GCM', iv: locked.subarray(0, 12), additionalData: enc.encode(`${customer}|${id}|file`) }, await aes(fromB64Url(key), 'decrypt'), locked.subarray(12));
