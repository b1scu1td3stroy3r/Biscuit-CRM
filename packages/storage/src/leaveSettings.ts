// packages/storage/src/leaveSettings.ts
// Leave settings and the bank holiday list, kept in the local database so
// day counts still work offline once they've been fetched.

import { country, inUK } from './country';
import { db } from './db';
import { holidaysAround } from './publicHolidays';
import { DEFAULT_LEAVE_SETTINGS, LeaveSettings, parseBankHolidays } from './leave';

const KEY = 'biscuit_leave_settings';
const BH_KEY = 'biscuit_bank_holidays';

export async function loadLeaveSettings(): Promise<LeaveSettings> {
  const v: any = (await db.settings.get(KEY).catch(() => null))?.value;
  return { ...DEFAULT_LEAVE_SETTINGS, ...(v || {}) };
}

export async function saveLeaveSettings(s: LeaveSettings) {
  await db.settings.put({ key: KEY, value: s, updatedAt: new Date().toISOString() } as any);
}

/** Bank holidays where this business is, for anything that needs the next working day. Empty if they can't be loaded. */
export async function ourBankHolidays(): Promise<Set<string>> {
  try { return (await loadBankHolidays(await loadLeaveSettings())).dates; } catch { return new Set(); }
}

/** Outside the UK they're worked out here (publicHolidays.ts). In the UK: fresh from gov.uk when online (at most daily), otherwise the saved copy. */
export async function loadBankHolidays({ region, holidaysWorked = [], closedOn = [] }: Pick<LeaveSettings, 'region' | 'holidaysWorked' | 'closedOn'>): Promise<{ dates: Set<string>; fetchedAt?: string; error?: string }> {
  if (country() !== 'GB') return { dates: new Set([...holidaysAround(country(), new Date().getFullYear()).filter((h) => !holidaysWorked.includes(h.name)).map((h) => h.date), ...closedOn]) };
  const saved: any = (await db.settings.get(BH_KEY).catch(() => null))?.value;
  const fresh = saved?.fetchedAt && Date.now() - Date.parse(saved.fetchedAt) < 86_400_000;
  if (!fresh && typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const res = await fetch('/api/bank-holidays');
      if (res.ok) {
        const json = await res.json();
        const value = { fetchedAt: new Date().toISOString(), json };
        await db.settings.put({ key: BH_KEY, value, updatedAt: value.fetchedAt } as any);
        return { dates: new Set(parseBankHolidays(json, region)), fetchedAt: value.fetchedAt };
      }
    } catch {}
  }
  if (saved?.json) return { dates: new Set(parseBankHolidays(saved.json, region)), fetchedAt: saved.fetchedAt };
  return { dates: new Set(), error: `${inUK() ? 'Bank' : 'Public'} holidays not loaded yet: day counts include them until Biscuit CRM is online.` };
}
