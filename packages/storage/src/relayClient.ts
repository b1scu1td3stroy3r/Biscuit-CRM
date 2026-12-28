// packages/storage/src/relayClient.ts
//
// The browser's connection to the business's webhook relay: where its
// settings live, and a small status store the telephony screen can show.
//
// The pull token and storage key are kept in this browser's localStorage,
// like other per-device sign-in state. They let this browser read the relay's
// queue, nothing more; the relay deletes what it holds within 7 days
// (Cloudflare can restore it for 30 more, still encrypted).

import type { RelaySettings } from './edgeWorkerRelay';
import { usedByAnotherCompany } from './workspace';

const KEY = 'biscuit_relay_settings';

export function loadRelaySettings(): RelaySettings | null {
  try {
    const s = JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null');
    return s && s.url && s.pullToken && s.storageKey ? s : null;
  } catch {
    return null;
  }
}

const sameHost = (a: string, b: string) => { try { return new URL(a).host === new URL(b).host; } catch { return a === b; } };

export function saveRelaySettings(s: RelaySettings | null) {
  // A relay hands each call and enquiry over once, so whichever company was open would get the other's.
  const other = s && usedByAnotherCompany(KEY, (v) => typeof v.url === 'string' && sameHost(v.url, s.url));
  if (other) throw new Error(`${other} already uses that relay. Each company needs its own, or one would get the other’s calls and enquiries.`);
  if (s) globalThis.localStorage?.setItem(KEY, JSON.stringify(s));
  else globalThis.localStorage?.removeItem(KEY);
  emit({ ...status, configured: !!s, error: null });
  globalThis.dispatchEvent?.(new Event('biscuit-relay-settings'));
}

export interface RelayStatus {
  configured: boolean;
  lastPollAt: string | null;
  lastEventAt: string | null;
  error: string | null;
}

let status: RelayStatus = { configured: false, lastPollAt: null, lastEventAt: null, error: null };
const listeners = new Set<(s: RelayStatus) => void>();

export function relayStatus(): RelayStatus {
  return status;
}

export function emit(next: RelayStatus) {
  status = next;
  listeners.forEach((l) => l(status));
}

export function onRelayStatus(listener: (s: RelayStatus) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Checks the URL and pull token without collecting any events. */
export async function testRelay(s: RelaySettings, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const base = s.url.replace(/\/+$/, '');
  if (!/^https:\/\//.test(base)) return 'The relay URL must start with https://';
  try {
    const res = await fetchImpl(`${base}/events?probe=1`, { headers: { Authorization: `Bearer ${s.pullToken}` } });
    if (res.status === 401) return 'The relay refused the pull token.';
    if (res.status === 503) return 'The relay is missing one of its secrets.';
    if (!res.ok) return `The relay returned ${res.status}.`;
    return null;
  } catch {
    return 'Could not reach the relay. Check the URL.';
  }
}

/** Lets the telephony screen show a test pop without a real call. */
export function dispatchTestScreenPop(phone: string, callerName?: string) {
  globalThis.dispatchEvent?.(new CustomEvent('biscuit-test-screen-pop', { detail: { phone, callerName } }));
}
