import { describe, expect, it } from 'vitest';
import { textFor7726, writeReport } from '../packages/storage/src/scamReport';
import { suggestedNextStep } from '../packages/storage/src/callFollowUp';

const call = { at: new Date(2026, 11, 31, 20, 34), number: '07700 900100', signs: ['Asks for a one-time code'], lost: [] };

describe('a scam call, written up to report', () => {
  it('says when, the number, what they did, and that it was an attempt', () => {
    const r = writeReport({ ...call, business: 'Baker Signs' });
    for (const part of ['Business: Baker Signs', '31 December 2026', '20:34', 'Number shown: 07700 900100', '- Asks for a one-time code', 'This was an attempt.']) expect(r).toContain(part);
  });
  it('lists what they got', () => expect(writeReport({ ...call, lost: ['money', 'computer'] })).toContain('What they got: money, or bank or card details; access to a computer.'));
  it('says a customer whose number was shown may have had nothing to do with it', () => expect(writeReport({ ...call, matches: 'Harbour Café' })).toMatch(/Harbour Café\. It may have been faked/));
  it('copes with knowing nothing', () => expect(writeReport({ at: call.at, signs: [], lost: [] })).toMatch(/not known[\s\S]*Not noted/));
  it('gives the text for 7726, but never for a customer’s number or a withheld one', () => {
    expect(textFor7726(call)).toBe('Call 07700900100');
    expect(textFor7726({ ...call, matches: 'Harbour Café' })).toBeNull();
    expect(textFor7726({ number: 'withheld' })).toBeNull();
  });
  it('sets nothing to follow up', () => expect(suggestedNextStep('Scam Call')).toBe('none'));
});
