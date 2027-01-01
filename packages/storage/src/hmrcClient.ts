// packages/storage/src/hmrcClient.ts
//
// Browser side of the HMRC connection. Collects the fraud prevention data only
// the browser can see and sends it with every call to Biscuit's HMRC routes,
// which add the access token and pass the request on to HMRC.
// No HMRC token ever reaches this code.

import type { HmrcVatReturnBody } from './hmrcVat';

const DEVICE_KEY = 'biscuit_hmrc_device_id';

/** A stable random ID for this browser, as HMRC's Gov-Client-Device-ID asks. */
export function deviceId(storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): string {
  try {
    const existing = storage?.getItem(DEVICE_KEY);
    if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
    const id = crypto.randomUUID();
    storage?.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

/** UTC±hh:mm for a time zone offset in minutes as Date.getTimezoneOffset reports it. */
export function utcOffset(offsetMinutes: number): string {
  const total = -offsetMinutes;
  const sign = total >= 0 ? '+' : '-';
  const abs = Math.abs(total);
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** Gov-Client-* headers for the current browser. `userId` identifies the Biscuit user. */
export function collectClientFraudHeaders(userId: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Gov-Client-Device-ID': deviceId(),
    'Gov-Client-Timezone': utcOffset(new Date().getTimezoneOffset()),
    'Gov-Client-Public-IP-Timestamp': new Date().toISOString(),
  };
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent.replace(/[^\x20-\x7e]/g, '');
    if (ua) headers['Gov-Client-Browser-JS-User-Agent'] = ua;
  }
  if (typeof window !== 'undefined') {
    const s = window.screen;
    // Hidden or headless windows can report 0x0, which HMRC rejects: leave the header out then.
    if (s && s.width > 0 && s.height > 0) {
      headers['Gov-Client-Screens'] = `width=${s.width}&height=${s.height}&scaling-factor=${window.devicePixelRatio || 1}&colour-depth=${s.colorDepth}`;
    }
    if (window.innerWidth > 0 && window.innerHeight > 0) {
      headers['Gov-Client-Window-Size'] = `width=${window.innerWidth}&height=${window.innerHeight}`;
    }
  }
  if (userId) headers['Gov-Client-User-IDs'] = `biscuit=${encodeURIComponent(userId)}`;
  return headers;
}

export interface HmrcStatus {
  /** Whether this server lets returns be sent at all. */
  filing?: boolean;
  configured: boolean;
  connected: boolean;
  sandbox: boolean;
}

export interface HmrcObligation {
  periodKey: string;
  start: string;
  end: string;
  due: string;
  status: 'O' | 'F';
  received?: string;
}

export interface HmrcReceipt {
  processingDate: string;
  formBundleNumber: string;
  paymentIndicator?: string;
  chargeRefNumber?: string;
}

export interface HmrcLiability {
  taxPeriod?: { from: string; to: string };
  type: string;
  originalAmount: number;
  outstandingAmount?: number;
  due?: string;
}

export interface HmrcPayment {
  amount: number;
  received?: string;
}

export interface HmrcSubmittedReturn {
  periodKey: string;
  vatDueSales: number;
  vatDueAcquisitions: number;
  totalVatDue: number;
  vatReclaimedCurrPeriod: number;
  netVatDue: number;
  totalValueSalesExVAT: number;
  totalValuePurchasesExVAT: number;
  totalValueGoodsSuppliedExVAT: number;
  totalAcquisitionsExVAT: number;
}

/** The last 12 months up to today, in HMRC's date format. */
export function lastYearRange(today = new Date()): { from: string; to: string } {
  const to = today.toISOString().slice(0, 10);
  const f = new Date(Date.UTC(today.getUTCFullYear() - 1, today.getUTCMonth(), today.getUTCDate() + 1));
  return { from: f.toISOString().slice(0, 10), to };
}

export class HmrcError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function call<T>(path: string, userId: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { ...collectClientFraudHeaders(userId), ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HmrcError(res.status, data?.code || 'ERROR', hmrcMessage(data));
  return data as T;
}

/** HMRC error bodies carry a code, a message and sometimes a list of errors. */
export function hmrcMessage(data: any): string {
  if (!data) return 'HMRC returned an error.';
  const parts = [data.message, ...(Array.isArray(data.errors) ? data.errors.map((e: any) => e?.message) : [])].filter(Boolean);
  return parts.length ? parts.join(' ') : String(data.code || 'HMRC returned an error.');
}

/** What's asked for goes in the body, so a VAT number never reaches the host's logs of addresses. */
const ask = <T,>(path: string, userId: string, what: Record<string, string>) =>
  call<T>(path, userId, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(what).toString() });

export const hmrc = {
  status: () => call<HmrcStatus>('/api/auth/hmrc/status', ''),
  connect: () => {
    window.location.href = '/api/auth/hmrc/start';
  },
  disconnect: (userId: string) => call<{ connected: boolean }>('/api/auth/hmrc/disconnect', userId, { method: 'POST' }),
  createTestBusiness: (userId: string) =>
    call<{ userId: string; password: string; vrn: string; organisationName?: string }>('/api/auth/hmrc/test-user', userId, { method: 'POST' }),
  validateHeaders: (userId: string) => call<any>('/api/auth/hmrc/validate-headers', userId),
  obligations: async (userId: string, vrn: string) => {
    const data = await ask<{ obligations?: HmrcObligation[] }>('/api/auth/hmrc/vat/obligations', userId, { vrn });
    return data.obligations || [];
  },
  obligationsBetween: async (userId: string, vrn: string, from: string, to: string) => {
    const data = await ask<{ obligations?: HmrcObligation[] }>('/api/auth/hmrc/vat/obligations', userId, { vrn, from, to });
    return data.obligations || [];
  },
  viewReturn: (userId: string, vrn: string, periodKey: string) =>
    ask<HmrcSubmittedReturn>(`/api/auth/hmrc/vat/returns/${encodeURIComponent(periodKey)}`, userId, { vrn }),
  liabilities: async (userId: string, vrn: string, from: string, to: string) =>
    (await ask<{ liabilities?: HmrcLiability[] }>('/api/auth/hmrc/vat/liabilities', userId, { vrn, from, to })).liabilities || [],
  payments: async (userId: string, vrn: string, from: string, to: string) =>
    (await ask<{ payments?: HmrcPayment[] }>('/api/auth/hmrc/vat/payments', userId, { vrn, from, to })).payments || [],
  submitReturn: (userId: string, vrn: string, body: HmrcVatReturnBody) =>
    call<HmrcReceipt>('/api/auth/hmrc/vat/returns', userId, { method: 'POST', body: JSON.stringify({ vrn, return: body }) }),
};
