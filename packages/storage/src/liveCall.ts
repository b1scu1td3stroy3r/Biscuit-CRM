// packages/storage/src/liveCall.ts
//
// The call going on now, kept for this tab so refreshing the page doesn't lose
// it or its notes. Cleared when the call ends and on signing out.

import type { CallCampaign, CampaignPerson } from './callCampaigns';
import { loadedDatabaseName } from './workspace';

const KEY = 'biscuit_crm_live_call', LONGEST = 4 * 3_600_000;

export interface KeptCall {
  contactId: number; name: string; direction: 'Outbound' | 'Inbound'; startedAt: number;
  notes: string; outcome: string; nextStep: string; nextStepTouched: boolean; followUpOn: string; noCalls: boolean;
  from?: { campaign: CallCampaign; person: CampaignPerson };
}

export function keepCall(call: KeptCall | null): void {
  try { if (call) sessionStorage.setItem(KEY, JSON.stringify({ ...call, db: loadedDatabaseName() })); else sessionStorage.removeItem(KEY); } catch {}
}

/** Only for the company it was made in, and not one forgotten about hours ago. */
export function keptCall(now = Date.now()): KeptCall | null {
  try {
    const k = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return k && k.db === loadedDatabaseName() && Number.isInteger(k.contactId) && typeof k.startedAt === 'number' && k.startedAt <= now && now - k.startedAt < LONGEST ? k : null;
  } catch { return null; }
}
