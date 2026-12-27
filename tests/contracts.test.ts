import { beforeEach, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { db } from '../packages/storage/src/db';
import { blocks, broken, changes, cleanContract, cleanLog, Contract, describe as say, earliestEnd, fill, inOrder, keyDates, lockProblem, lostLetters, monthly, Terms, termsProblem } from '../packages/storage/src/contracts';
import { ukDate } from '../packages/storage/src/invoicing';
import { attachSigned, copyContract, deleteContract, giveNotice, lockContract, saveClause, saveContract, signContract, unlockContract, withdrawNotice } from '../packages/storage/src/contractStore';
import { contractEmail, contractFileName, contractPdf } from '../packages/storage/src/contractPdf';
import { ENTITY_LABELS, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const base: Terms = { title: 'Maintenance', side: 'customer', partyName: 'Harbour Cafe', text: '# Work\n{{us}} looks after the boiler for {{them}}.\n# Price\n{{value}}, from {{start}}.', value: 120, per: 'month', start: '2026-02-01', end: '2027-01-31', renewMonths: 12, noticeDays: 30 };
const made = (p: Partial<Contract> = {}): Contract => ({ ...base, id: 'c', status: 'signed', version: 1, createdAt: '', updatedAt: '', ...p });
const locked = async (p: Partial<Terms> = {}) => lockContract((await saveContract({ ...base, ...p }, 'Mia')).id, 'Tin & Co', 'Mia');
const log = (id: string) => db.contractLog.where('contractId').equals(id).toArray();

beforeEach(async () => { for (const t of db.tables) await t.clear(); });

describe('key dates', () => {
  it('knows the last day to stop a renewal, and rolls on after it', () => {
    const c = made();
    expect(keyDates(c, '2026-06-01')).toEqual({ state: 'running', endsOn: '2027-01-31', noticeBy: '2027-01-01' });
    expect(keyDates(c, '2026-11-02').state).toBe('decide'); // 60 days before
    expect(keyDates(c, '2026-11-01').state).toBe('running');
    expect(keyDates(c, '2027-01-01').state).toBe('decide'); // the last day still counts
    expect(keyDates(c, '2027-01-02').state).toBe('renewing');
    expect(keyDates(c, '2027-01-31').state).toBe('renewing');
    expect(keyDates(c, '2027-02-01')).toEqual({ state: 'running', endsOn: '2028-01-31', noticeBy: '2028-01-01' });
  });
  it('a monthly one ending in February goes back to the end of March', () => {
    const c = made({ start: '2026-02-01', end: '2026-02-28', renewMonths: 1, noticeDays: 7 });
    expect(['2026-03-01', '2026-04-01', '2026-05-15'].map((d) => keyDates(c, d).endsOn)).toEqual(['2026-03-31', '2026-04-30', '2026-05-31']);
    expect(keyDates(made({ end: '2028-02-29', renewMonths: 12 }), '2028-03-01').endsOn).toBe('2029-02-28');
  });
  it('fixed terms, open-ended ones and ones that aren’t signed', () => {
    const fixed = made({ renewMonths: undefined });
    expect(['2026-06-01', '2026-12-02', '2027-01-31', '2027-02-01'].map((d) => keyDates(fixed, d).state)).toEqual(['running', 'ending', 'ending', 'ended']);
    expect(keyDates(made({ end: undefined, renewMonths: undefined }), '2040-01-01')).toEqual({ state: 'running' });
    expect(keyDates(made({ status: 'draft' }), '2040-01-01')).toEqual({ state: 'draft' });
  });
  it('notice given in time ends this term, and too late ends the next', () => {
    expect([earliestEnd(made(), '2027-01-01'), earliestEnd(made(), '2027-01-02')]).toEqual(['2027-01-31', '2028-01-31']);
    expect(earliestEnd(made({ end: undefined, renewMonths: undefined }), '2026-03-01')).toBe('2026-03-31');
    expect(earliestEnd(made({ renewMonths: undefined }), '2027-01-20')).toBe('2027-01-31');
  });
  it('puts whatever needs somebody first', () => {
    const today = '2026-12-01';
    expect(inOrder([made({ id: 'ok', end: '2027-11-30' }), made({ id: 'old', renewMonths: undefined, end: '2025-01-01' }), made({ id: 'act' }), made({ id: 'new', status: 'draft' })], today).map((x) => x.c.id)).toEqual(['act', 'new', 'ok', 'old']);
    expect(say(made(), keyDates(made(), today))).toMatch(/give notice by/);
  });
  it('adds up what’s running, and leaves out one-offs, drafts and ended ones', () => {
    const cs = [made(), made({ value: 1200, per: 'year', side: 'supplier' }), made({ value: 9999, per: 'once' }), made({ status: 'locked' }), made({ end: '2026-03-01', renewMonths: undefined }), made({ start: '2030-01-01', end: '2030-12-31' }), made({ side: 'staff', value: 2000 })];
    expect(monthly(cs, '2026-06-01')).toEqual({ in: 120, out: 100 });
  });
});

describe('the words', () => {
  it('fills the gaps, whatever’s in a name', () => {
    expect(fill('{{them}} and {{ US }}', { ...base, partyName: "$& $1 Ltd" }, 'Tin')).toBe('$& $1 Ltd and Tin');
    expect(fill('{{constructor}} {{end}}', { ...base, end: undefined }, 'Tin')).toBe('{{constructor}} {{end}}');
    expect(blocks('# A\nx\n## B').map((b) => b.heading ?? b.body)).toEqual(['1. A', 'x', '2. B']);
  });
  it('won’t lock with a gap left, or letters the PDF would lose', () => {
    expect(lockProblem(base, 'Tin')).toBeNull();
    expect(lockProblem(base, ' ')).toMatch(/business’s name/);
    expect(lockProblem({ ...base, value: undefined }, 'Tin')).toMatch(/\{\{value\}\}/);
    expect(lockProblem({ ...base, partyName: 'Paweł' }, 'Tin')).toMatch(/ł/);
    expect(lostLetters('Café “£5” – 100%? • done…')).toEqual([]);
    expect(lockProblem({ ...base, text: ' ' }, 'Tin')).toMatch(/Write/);
  });
  it('says what’s wrong with the terms', () => {
    expect(termsProblem({ ...base, end: '2026-01-01' })).toMatch(/ends before/);
    expect(termsProblem({ ...base, end: undefined })).toMatch(/last day/);
    expect(termsProblem({ ...base, renewMonths: 0 })).toMatch(/months/);
    expect(termsProblem({ ...base, noticeDays: 1.5 })).toMatch(/whole/);
    expect(termsProblem({ ...base, value: NaN })).toMatch(/worth/);
  });
  it('shows what changed', () => {
    const c = changes('a\nb\nc\nd', 'a\nx\nc\nd\ne');
    expect(c.filter((r) => r.kind !== 'same').map((r) => `${r.kind} ${r.text}`)).toEqual(['out b', 'in x', 'in e']);
    expect(changes('a\nb', 'a\nb').every((r) => r.kind === 'same')).toBe(true);
    expect(changes('', 'a')).toEqual([{ kind: 'in', text: 'a' }]);
  });
});

describe('from draft to signed', () => {
  it('locks, signs both sides and keeps the history', async () => {
    const c = await locked();
    expect(c.final).toBe('# Work\nTin & Co looks after the boiler for Harbour Cafe.\n# Price\n£120.00 a month, from ' + ukDate('2026-02-01') + '.');
    await expect(saveContract({ ...base, value: 1 }, 'Mia', c.id)).rejects.toThrow(/locked/);
    const one = await signContract(c.id, 'ours', 'Mia', PNG, 'Mia', '2026-01-20');
    expect(one.status).toBe('locked');
    await expect(signContract(c.id, 'ours', 'Mia', PNG, 'Mia', '2026-01-20')).rejects.toThrow(/already signed/);
    const two = await signContract(c.id, 'theirs', 'Ana', PNG, 'Mia', '2026-01-21');
    expect([two.status, two.signedOn, await broken(two)]).toEqual(['signed', '2026-01-21', []]);
    expect((await log(c.id)).map((l) => l.what).sort()).toEqual(['Ana signed for Harbour Cafe. Both sides have signed', 'Locked version 1', 'Mia signed for Tin & Co', 'Started']);
    await expect(unlockContract(c.id, 'Mia')).rejects.toThrow();
    await expect(deleteContract(c.id)).rejects.toThrow(/record/);
  });
  it('shows any change made after signing', async () => {
    const c = await locked();
    await signContract(c.id, 'ours', 'Mia', PNG, 'Mia', '2026-01-20');
    const s = await signContract(c.id, 'theirs', 'Ana', PNG, 'Mia', '2026-01-20');
    for (const p of [{ final: s.final + ' ' }, { value: 121 }, { end: '2028-01-31' }, { noticeDays: 90 }, { partyName: 'Other' }, { renewMonths: undefined }, { ourName: 'Else' }] as Partial<Contract>[]) expect(await broken({ ...s, ...p }), JSON.stringify(p)).toEqual(['ours', 'theirs']);
    expect(await broken({ ...s, theirs: { ...s.theirs!, name: 'Bob' } })).toEqual(['theirs']);
    expect(await broken({ ...s, theirs: s.ours })).toEqual(['theirs']); // one side's can't stand in for the other's
    expect(await broken(cleanContract({ ...s, contactId: 99, syncId: 'x' })!)).toEqual([]); // numbers differ on each computer
  });
  it('unlocking takes signatures off, and the next lock is a new version', async () => {
    const c = await locked();
    await signContract(c.id, 'theirs', 'Ana', PNG, 'Mia', '2026-01-20');
    const d = await unlockContract(c.id, 'Mia');
    expect([d.status, d.theirs, d.final]).toEqual(['draft', undefined, undefined]);
    await saveContract({ ...base, value: 130 }, 'Mia', c.id);
    expect((await lockContract(c.id, 'Tin & Co', 'Mia')).version).toBe(2);
    const vs = (await log(c.id)).filter((l) => l.version);
    expect(vs.map((v) => v.text!.includes('£130'))).toEqual(expect.arrayContaining([true, false]));
    expect((await log(c.id)).some((l) => l.what.includes('Signature removed: Ana'))).toBe(true);
  });
  it('two people signing the same side: one gets through', async () => {
    const c = await locked();
    const r = await Promise.allSettled([signContract(c.id, 'ours', 'Mia', PNG, 'Mia', '2026-01-20'), signContract(c.id, 'ours', 'Sam', PNG, 'Sam', '2026-01-20')]);
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
  });
  it('needs a name and a drawing', async () => {
    const c = await locked();
    await expect(signContract(c.id, 'ours', ' ', PNG, 'Mia', '2026-01-20')).rejects.toThrow(/name/);
    await expect(signContract(c.id, 'ours', 'Mia', '', 'Mia', '2026-01-20')).rejects.toThrow(/box/);
    await expect(signContract(c.id, 'ours', 'Mia', 'data:image/svg+xml;base64,AAAA', 'Mia', '2026-01-20')).rejects.toThrow();
  });
  it('keeps one signed on paper, with no words needed', async () => {
    const c = await saveContract({ ...base, text: '', side: 'supplier' }, 'Mia');
    await expect(attachSigned(c.id, { name: 'x', data: PNG, signedOn: '2027-01-01' }, 'Mia', '2026-06-01')).rejects.toThrow(/day/);
    await expect(attachSigned(c.id, { name: 'x', data: 'data:text/html,hi', signedOn: '2026-01-01' }, 'Mia', '2026-06-01')).rejects.toThrow(/PDF/);
    expect((await attachSigned(c.id, { name: 'scan.png', data: PNG, signedOn: '2026-01-01' }, 'Mia', '2026-06-01')).status).toBe('signed');
    expect((await log(c.id)).find((l) => l.data)!.name).toBe('scan.png');
  });
  it('records notice and takes it back', async () => {
    const c = await saveContract(base, 'Mia');
    await expect(giveNotice(c.id, { on: '2026-06-01', by: 'us' }, 'Mia')).rejects.toThrow(/signed/);
    await attachSigned(c.id, { name: 'x', data: PNG, signedOn: '2026-01-01' }, 'Mia', '2026-06-01');
    const n = await giveNotice(c.id, { on: '2026-06-01', by: 'them' }, 'Mia');
    expect([n.ending!.lastDay, keyDates(n, '2026-06-02').state, keyDates(n, '2027-02-01').state]).toEqual(['2027-01-31', 'ending', 'ended']);
    await expect(giveNotice(c.id, { on: '2026-06-01', by: 'us', lastDay: '2026-05-01' }, 'Mia')).rejects.toThrow(/before/);
    expect((await withdrawNotice(c.id, 'Mia')).ending).toBeUndefined();
  });
  it('a copy starts again without dates, signatures or history', async () => {
    const c = await locked();
    await signContract(c.id, 'ours', 'Mia', PNG, 'Mia', '2026-01-20');
    const n = await copyContract(c.id, 'Sam');
    expect(n).toMatchObject({ status: 'draft', version: 0, text: base.text });
    expect([n.end, n.renewMonths, n.ours, n.final, (await log(n.id)).length]).toEqual([undefined, undefined, undefined, undefined, 1]);
    await deleteContract(n.id);
    expect([await db.contracts.get(n.id), (await log(n.id)).length]).toEqual([undefined, 0]);
  });
  it('keeps a clause, and changing it doesn’t make another', async () => {
    const c = await saveClause({ title: 'Payment', text: '30 days' });
    await saveClause({ title: 'Payment', text: '14 days' }, c.id);
    expect((await db.contractClauses.toArray()).map((x) => x.text)).toEqual(['14 days']);
    await expect(saveClause({ title: '', text: 'x' })).rejects.toThrow();
  });
});

describe('the PDF', () => {
  it('is made for a long one, signed or not, and only once locked', async () => {
    const c = await locked({ text: '# Work\n' + 'A long line about the work, with a tab\tin it. '.repeat(400) + '\n{{them}} • café', title: 'Care & "repair"' });
    expect((await PDFDocument.load(await contractPdf(c))).getPageCount()).toBeGreaterThan(2);
    await signContract(c.id, 'ours', 'Mia', PNG, 'Mia', '2026-01-20');
    const s = await signContract(c.id, 'theirs', 'Paweł', PNG, 'Mia', '2026-01-20').catch((e) => e);
    expect(s).toBeInstanceOf(Error);
    expect((await contractPdf((await db.contracts.get(c.id))!)).length).toBeGreaterThan(1000);
    expect(contractFileName(c)).toBe('Care repair - Harbour Cafe - v1.pdf');
    await expect(contractPdf(made({ final: undefined }))).rejects.toThrow(/Lock/);
    expect(contractEmail(c).text).toContain('sign it and send it back');
  });
});

describe('sharing', () => {
  const spec = (t: string) => SYNCED_TABLES.find((s) => s.table === t)!;
  it('staff contracts and ones kept here never leave, nor does their history', async () => {
    const staff = await saveContract({ ...base, side: 'staff' }, 'Mia'), mine = await saveContract({ ...base, onlyHere: true }, 'Mia'), open = await saveContract(base, 'Mia');
    expect([staff, mine, open].map((c) => spec('contracts').isPrivate!(c))).toEqual([true, true, false]);
    for (const c of [staff, mine]) { await lockContract(c.id, 'Tin', 'Mia'); expect((await log(c.id)).every((l) => spec('contractLog').isPrivate!(l))).toBe(true); }
    expect((await log(open.id)).some((l) => spec('contractLog').isPrivate!(l))).toBe(false);
    for (const t of ['contracts', 'contractLog', 'contractClauses']) expect(ENTITY_LABELS[spec(t).entityType]).toBeTruthy();
  });
  it('sharing one shares its history, and a shared one can’t be hidden again', async () => {
    const c = await saveContract({ ...base, onlyHere: true }, 'Mia');
    await saveContract(base, 'Mia', c.id);
    expect((await log(c.id)).some((l) => l.onlyHere)).toBe(false);
    await db.contracts.update(c.id, { syncId: 's1' } as any);
    await expect(saveContract({ ...base, onlyHere: true }, 'Mia', c.id)).rejects.toThrow(/already been shared/);
    await expect(saveContract({ ...base, side: 'staff' }, 'Mia', c.id)).rejects.toThrow(/already been shared/);
  });
  it('odd records from a colleague’s computer can’t crash a screen', () => {
    for (const bad of [null, 'x', {}, { ...made(), title: 4 }, { ...made(), status: 'done' }, { ...made(), id: '' }]) expect(cleanContract(bad)).toBeNull();
    const c = cleanContract({ ...made(), side: 'constructor', end: 'soon', renewMonths: 5, value: '9', ours: { name: 'x' }, ending: { on: 'x' }, start: '2026-13-45' })!;
    expect(c).toMatchObject({ side: 'other', end: undefined, renewMonths: undefined, value: undefined, ours: undefined, ending: undefined, start: undefined });
    expect(keyDates(c, '2026-01-01').state).toBe('running');
    expect([cleanLog({ id: 'a', contractId: 'c', at: 'later' }), cleanLog({ id: 'a', contractId: 'c', at: '2026-01-01', data: 'javascript:1' })!.data]).toEqual([null, undefined]);
  });
});
