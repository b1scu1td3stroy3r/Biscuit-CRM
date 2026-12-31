// packages/storage/src/scamReport.ts
//
// A scam call written up, ready for the person to report (UK). Biscuit CRM
// doesn't send it: Report Fraud takes reports from people, on its website or by
// phone, and has no published way for software to file one.
// Checked 31 December 2026: reportfraud.police.uk/should-i-report-to-report-fraud
// and Ofcom's page on scam calls.

import { locale } from './country';

export type Lost = 'money' | 'code' | 'computer' | 'people';
export const LOST: { id: Lost; ask: string; report: string }[] = [
  { id: 'money', ask: 'Money, or bank or card details', report: 'money, or bank or card details' },
  { id: 'code', ask: 'A password, PIN or code', report: 'a password, PIN or code' },
  { id: 'computer', ask: 'Onto one of our computers', report: 'access to a computer' },
  { id: 'people', ask: 'Details about customers or staff', report: 'details about customers or staff' },
];

export interface ScamCall {
  at: Date;
  number?: string;
  /** The customer whose number it matched. It may have been faked, so they're not the suspect. */
  matches?: string;
  signs: string[];
  claimed?: string;
  more?: string;
  lost: Lost[];
  business?: string;
}

export const REPORT_FRAUD = 'https://www.reportfraud.police.uk/reporting-a-fraud/';
export const ICO_BREACH = 'https://ico.org.uk/for-organisations/report-a-breach/';

const digits = (n?: string) => (n || '').replace(/[^\d+]/g, '');
/** What to text to 7726. Not for a number on a customer's record: that could get a real customer blocked. */
export const textFor7726 = (c: Pick<ScamCall, 'number' | 'matches'>) => (digits(c.number).length >= 10 && !c.matches ? `Call ${digits(c.number)}` : null);

export function writeReport(c: ScamCall): string {
  const when = c.at.toLocaleString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const got = LOST.filter((l) => c.lost.includes(l.id)).map((l) => l.report);
  return [
    'Scam phone call',
    '',
    ...(c.business?.trim() ? [`Business: ${c.business.trim()}`] : []),
    `When: ${when}`,
    `Number shown: ${c.number?.trim() || 'not known'}`,
    ...(c.matches ? [`That number belongs to a customer of ours, ${c.matches}. It may have been faked, so they may have had nothing to do with the call.`] : []),
    `Who they said they were: ${c.claimed?.trim() || 'not noted'}`,
    '',
    'What the caller did:',
    ...(c.signs.length ? c.signs.map((s) => `- ${s}`) : ['- Not noted']),
    ...(c.more?.trim() ? ['', `Also: ${c.more.trim()}`] : []),
    '',
    got.length ? `What they got: ${got.join('; ')}.` : 'What they got: nothing that we know of. This was an attempt.',
  ].join('\n');
}
