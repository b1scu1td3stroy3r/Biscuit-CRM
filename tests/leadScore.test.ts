import { describe, expect, it } from 'vitest';
import { matches } from '../packages/storage/src/automation';
import { byScore, isOpenLead, scoreLead, scoreLeads } from '../packages/storage/src/leadScore';

const NOW = Date.parse('2027-03-01T12:00:00Z');
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const lead = (p: object = {}) => ({ id: 1, accountNumber: 'A1', name: 'Pat', email: 'pat@example.com', stage: 'Lead', ...p }) as any;
const call = (d: number, outcome = 'Left Voicemail', direction = 'Outbound', contactId = 1) => ({ contactId, outcome, direction, timestamp: ago(d) }) as any;
const quote = (status: string, d = 3, p: object = {}) => ({ id: `q${d}`, contactId: 1, number: 'Q-1', status, sentAt: ago(d), updatedAt: ago(d), validUntil: '2027-04-01', ...p }) as any;
const score = (c: object = {}, own: object = {}) => scoreLead(lead(c), { calls: [], quotes: [], invoices: [], ...own } as any, NOW);
const why = (s: ReturnType<typeof score>) => s.reasons.map(r => r.text).join('; ');

describe('lead scores', () => {
  it('adds up to the reasons it shows, and stays between 0 and 100', () => {
    const s = score({ leadSource: 'Referral' }, { calls: [call(2, 'Spoke with DM')] });
    expect([s.score, s.band]).toEqual([25 + 20 + 15, 'warm']);
    const best = score({ leadSource: 'Referral', dealValue: 9, createdAt: ago(1) }, { calls: [call(1, 'Spoke with DM', 'Inbound')], quotes: [quote('sent')], invoices: [{ status: 'paid' }] });
    const worst = score({ email: '', createdAt: ago(200), marketingConsent: 'opted_out' }, { quotes: [quote('declined', 150)] });
    expect([best.score, best.band, worst.score, worst.band]).toEqual([90, 'warm', 0, 'cold']);
  });

  it('is hot only when they’ve said they’ll order, and haven’t yet', () => {
    const band = (c: object, own?: object) => score(c, own).band;
    const yes = { saidYesAt: ago(2) };
    expect(score(yes)).toMatchObject({ score: 95, band: 'hot' });
    expect(band({}, { quotes: [quote('accepted')] })).toBe('hot');
    expect(band({ saidYesAt: '' })).toBe('cold');
    expect(band({ saidYesAt: ago(31), createdAt: ago(31) })).not.toBe('hot');
    expect(band(yes, { quotes: [quote('declined', 1)] })).not.toBe('hot');
    expect(band(yes, { quotes: [quote('declined', 9)] })).toBe('hot'); // turned one down, then agreed
    expect(band(yes, { invoices: [{ status: 'issued', createdAt: ago(1) }] })).not.toBe('hot'); // they've bought
    expect(band(yes, { invoices: [{ status: 'paid', createdAt: ago(90) }] })).toBe('hot');
  });

  it('knows nothing about an imported customer, and doesn’t hold that against them', () => {
    expect(score()).toEqual({ score: 25, band: 'cold', reasons: [] });
  });

  it('goes down with silence, and a note counts as contact', () => {
    expect(why(score({ createdAt: ago(45) }))).toBe('Nothing for 45 days');
    expect(why(score({ createdAt: ago(200), internalNotes: `Hi\n[NOTE ${ago(5).slice(0, 16).replace('T', ' ')}]: chatted` }))).toBe('');
  });

  it('only counts missed calls since you last got through', () => {
    const missed = [call(1), call(2), call(3)];
    expect(why(score({}, { calls: missed }))).toMatch(/3 calls without/);
    expect(why(score({}, { calls: [...missed, call(0, 'Spoke with DM')] }))).not.toMatch(/without/);
  });

  it('goes by the latest quote, and one that has run out isn’t a buying sign', () => {
    expect(why(score({}, { quotes: [quote('declined', 9), quote('sent', 2)] }))).toMatch(/to answer/);
    expect(score({}, { quotes: [quote('sent', 40, { validUntil: '2027-02-01' })] }).score).toBeLessThan(25);
    expect(score({}, { quotes: [quote('draft')] }).reasons).toEqual([]);
  });

  it('survives records with missing or broken dates', () => {
    expect(score({ createdAt: 'nonsense' }, { calls: [{ ...call(1), timestamp: undefined }], quotes: [quote('sent', 1, { sentAt: undefined, validUntil: '' })] }).score).toBe(50);
  });
});

describe('a list of leads', () => {
  const people = [lead(), lead({ id: 2, syncId: 's2' }), lead({ id: 3, stage: 'Sales' }), lead({ id: 4, isDeleted: true })];
  const records = { calls: [call(1, 'Spoke with DM', 'Outbound', 2)], quotes: [], invoices: [{ id: 'i', status: 'paid', contactId: 1, contactSyncId: 's2' }] } as any;

  it('leaves out customers who’ve bought, and matches invoices by the shared ID', () => {
    const s = scoreLeads(people, records, NOW);
    expect([...s.keys()]).toEqual([1, 2]);
    expect([why(s.get(1)!).includes('bought'), why(s.get(2)!).includes('bought')]).toEqual([true, true]);
    const other = scoreLeads([lead({ syncId: 's1' }), people[1]], records, NOW);
    expect(why(other.get(1)!)).not.toMatch(/bought/);
    expect([...people].sort(byScore(s)).map(c => c.id)).toEqual([2, 1, 3, 4]);
    expect(isOpenLead({ stage: 'Winback' })).toBe(true);
  });

  it('can set off an automation when a lead becomes hot', () => {
    const w = { contacts: [people[0], { ...people[1], saidYesAt: ago(1) }], tickets: [], ...records };
    expect(matches({ trigger: { kind: 'lead_hot' } }, w, new Date(NOW).toISOString())).toEqual([{ key: 'hot:2', contactId: 2, ref: undefined }]);
  });
});
