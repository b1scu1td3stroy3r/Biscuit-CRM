import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { db } from '../packages/storage/src/db';
import {
  askAiAbout, CallScore, deleteReview, draftExample, keepLonger, loadCards, loadRules, makeTask, myReviews, myScores, reviewCoaching, reviewScore, safeReview, saveCard, saveExample, saveReview, saveRules, setChecked, setMark, setNote, setSharing, setSpeaker, teamCalls, tidyCalls, trainingFrom, useCard,
} from '../packages/storage/src/callReviewStore';
import { Line } from '../packages/storage/src/callReview';
import { transcribe, twoSides } from '../packages/storage/src/callTranscriber';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, LocalTable, recordLocalChanges, Row, shareMissing, withdrawPrivate } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const person = (id: number, name: string, tier: string, more = {}) => ({ id, name, role: '', department: 'Sales', tier, status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...more }) as any;
const boss = person(1, 'Bo', 'Manager'), sam = person(2, 'Sam', 'Staff', { primaryManagerId: 1 }), lee = person(3, 'Lee', 'Staff', { primaryManagerId: 9 }), other = person(4, 'Ola', 'Manager', { department: 'HR' });
const L = (who: Line['who'], text: string): Line => ({ who, text });
const talk: Line[] = [
  L('us', 'Hi Priya, it’s Sam. What are you looking for with the new shop, and how many signs do you think you’ll want?'), L('them', 'Two big ones for the front and a few small ones inside. Fastprint quoted us but honestly it was too expensive for what it was.'),
  L('us', 'I understand. Have you got a budget in mind for all of that, roughly, so I can point you at the right thing?'), L('them', 'About a thousand, but I would have to check with my partner first.'), L('us', 'No problem, I’ll send you a quote over by email.'),
];
const make = (more = {}) => saveReview({ lines: talk, source: 'transcript', employee: sam, contactId: 7, contactName: 'Priya Shah', at: new Date().toISOString(), ...more });

beforeEach(async () => { await Promise.all(db.tables.map((t) => t.clear())); await db.employees.bulkAdd([boss, sam, lee, other]); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('saved call reviews', () => {
  it('work everything out, and tell the call log what kind of thing came up but not what was said', async () => {
    await saveRules(boss, { keepDays: 90, competitors: ['Fastprint', ' Fastprint ', '*'] });
    const log = await db.callLogs.add({ contactId: 7, contactName: '', phoneNumber: '', callerName: 'Sam', direction: 'Outbound', durationSeconds: 60, outcome: 'Spoke with DM', notes: '', timestamp: new Date().toISOString() });
    const r = await make({ callLogId: log });
    expect(r.signals.map((s) => s.kind)).toEqual(['price', 'competitor', 'decider']);
    expect(reviewScore(r)).toBe(63); // needs, budget and objections, and half a next step
    expect((await db.callLogs.get(log))!.risks).toEqual(['price', 'competitor', 'decider']);
    expect(JSON.stringify(await db.callScores.toArray())).not.toMatch(/Priya|Fastprint|thousand/);
    expect(r.shared).toBe('no');
  });
  it('need some words, and won’t score a few', async () => {
    await expect(make({ lines: [L('us', '  ')] })).rejects.toThrow(/No words/);
    expect(reviewScore(await make({ lines: [L('us', 'What do you need?')] }))).toBeNull();
  });
  it('are for the person and whoever manages them', async () => {
    await make();
    const n = async (p: any) => [(await myReviews(p)).length, (await myScores(p)).length];
    expect([await n(sam), await n(boss), await n(lee), await n(other)]).toEqual([[1, 1], [1, 1], [0, 0], [0, 0]]);
    expect(await n(person(9, 'MD', 'Staff', { department: 'MD' }))).toEqual([1, 1]);
  });
  it('are marked by a manager, not by the person themselves', async () => {
    const r = await make();
    await expect(setMark(sam, r.id, 'decision', 'yes')).rejects.toThrow(/Your manager/);
    await expect(setChecked(sam, r.id, true)).rejects.toThrow();
    await expect(setMark(lee, r.id, 'decision', 'yes')).rejects.toThrow(/isn’t here/);
    await expect(setNote(boss, r.id, 'theirs', 'x')).rejects.toThrow();
    const m = await setMark(boss, r.id, 'decision', 'yes');
    expect([reviewScore(m), (await db.callScores.get(r.id))!.score]).toEqual([78, 78]);
    await setChecked(boss, r.id, true);
    expect((await db.callScores.get(r.id))!.checked).toBe(true);
    await setNote(sam, r.id, 'theirs', 'She was in a hurry.');
    expect((await myReviews(boss))[0]).toMatchObject({ theirNote: 'She was in a hurry.', checkedBy: 'Bo' });
  });
  it('someone working alone marks their own', async () => {
    await db.employees.clear(); await db.employees.add(sam);
    const r = await make();
    expect((await setMark(sam, r.id, 'decision', 'yes')).marks.find((m) => m.id === 'decision')!.by).toBe('person');
  });
  it('are worked out again when the sides were the wrong way round, keeping what a person decided', async () => {
    const wrong = await make({ lines: talk.map((l) => ({ ...l, who: l.who === 'us' ? 'them' : 'us' })), spans: [{ who: 'them', from: 0, to: 30 }, { who: 'us', from: 31, to: 41 }] });
    expect(wrong.figures.share).toBe(25);
    await setMark(boss, wrong.id, 'benefits', 'yes'); await setChecked(boss, wrong.id, true);
    const r = await setSpeaker(sam, wrong.id);
    expect([r.lines[0].who, r.figures.share, r.marks.find((m) => m.id === 'needs')!.result, r.marks.find((m) => m.id === 'benefits')!.by, r.checkedBy]).toEqual(['us', 75, 'yes', 'person', undefined]);
    expect((await setSpeaker(sam, wrong.id, 0, 'unknown')).lines[0].who).toBe('unknown');
  });
  it('can use another scorecard, and keep the old one if it changes later', async () => {
    const r = await make(), card = (await loadCards()).find((c) => c.name.startsWith('Customer'))!;
    expect((await useCard(sam, r.id, card.id)).card.name).toBe(card.name);
    await expect(saveCard(sam, card)).rejects.toThrow(/Managers/);
    await saveCard(boss, { ...card, criteria: [{ ...card.criteria[0], label: 'Changed' }] });
    expect((await loadCards()).filter((c) => c.id === card.id)).toHaveLength(1);
    expect((await myReviews(sam))[0].card.criteria[0].label).toBe('Said who they are');
    await expect(saveCard(boss, { name: 'x', criteria: [] })).rejects.toThrow(/at least one/);
  });
  it('turn a promise into a task once', async () => {
    const r = await make(), i = r.actions.findIndex((a) => a.by === 'us');
    await makeTask(sam, r.id, i, '2027-01-04');
    await expect(makeTask(sam, r.id, i, '2027-01-04')).rejects.toThrow(/already/);
    expect(await db.tasks.toArray()).toMatchObject([{ title: 'Do: No problem, I’ll send you a quote over by email. (Priya Shah)', assignee: 'Sam', dueDate: '2027-01-04' }]);
  });
  it('take what the AI adds, unless the call was changed meanwhile', async () => {
    const r = await make(), said = { summary: 'Two signs.', good: ['Warm'], improve: [], actions: [], marks: [] };
    let during = async () => {};
    vi.stubGlobal('LanguageModel', { availability: async () => 'available', create: async () => ({ prompt: async () => { await during(); return JSON.stringify(said); }, destroy() {} }) });
    const a = await askAiAbout(sam, r.id);
    expect([a.summary, a.ai!.good, a.actions.length]).toEqual(['Two signs.', ['Warm'], r.actions.length]);
    during = async () => { await setNote(sam, r.id, 'theirs', 'hm'); };
    await expect(askAiAbout(sam, r.id)).rejects.toThrow(/changed while/);
  });
});

describe('how long they’re kept', () => {
  it('words go after the set time, results after a year', async () => {
    const r = await make(), day = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
    expect(r.keepUntil).toBe(day(90));
    expect([await tidyCalls(day(90)), await tidyCalls(day(91))]).toEqual([0, 1]);
    expect(await db.callScores.count()).toBe(1);
    await tidyCalls(day(367));
    expect(await db.callScores.count()).toBe(0);
  });
  it('a shorter time applies to what’s already here; a longer one doesn’t', async () => {
    const r = await make();
    await saveRules(boss, { keepDays: 30, competitors: [] });
    const short = (await db.callReviews.get(r.id))!.keepUntil;
    expect(short < r.keepUntil).toBe(true);
    await saveRules(boss, { keepDays: 365, competitors: [] });
    expect((await db.callReviews.get(r.id))!.keepUntil).toBe(short);
    expect((await keepLonger(sam, r.id)).keepUntil > r.keepUntil).toBe(true);
    await expect(saveRules(boss, { keepDays: 0, competitors: [] })).rejects.toThrow();
    await expect(saveRules(sam, { keepDays: 9, competitors: [] })).rejects.toThrow(/manager/);
    expect(await db.callSetup.count()).toBe(1);
  });
  it('the newest rules win when two people made some, and nonsense is ignored', async () => {
    await db.callSetup.bulkAdd([{ id: 'a', type: 'rules', keepDays: 10, competitors: [], updatedAt: '2026-01-01' }, { id: 'b', type: 'rules', keepDays: 99999, competitors: 'x' as any, updatedAt: '2026-02-01' }]);
    expect(await loadRules()).toMatchObject({ id: 'b', keepDays: 90, competitors: [] });
  });
});

it('a colleague’s damaged copy can’t break the screen', () => {
  const ok = { id: 'x', at: '2026-12-27T10:00:00Z', lines: [{ who: 'us', text: 'hi' }, null, { who: 'x', text: 'y' }, { who: 'them', text: {} }], card: { criteria: [null, { id: 'a', label: {}, phrases: 'x' }] }, marks: [{ id: 'a', result: 'constructor' }, { id: 'a', result: 'yes', line: 99 }], signals: [{ kind: '__proto__', line: 0 }, { kind: 'price', line: 5 }], actions: 'x', figures: { share: 'lots' }, summary: {}, recordingUrl: 'javascript:alert(1)', ai: { good: [{}] } };
  const r = safeReview(ok)!;
  expect([r.lines.length, r.marks, r.signals, r.actions, r.figures.share, r.summary, r.recordingUrl, r.ai!.good]).toEqual([1, [{ id: 'a', result: 'yes', line: undefined, note: undefined }], [], [], undefined, '', undefined, []]);
  expect(() => reviewCoaching(r)).not.toThrow();
  expect([safeReview(null), safeReview({ id: 'x', lines: 'no' }), safeReview({ ...ok, at: 'never' })]).toEqual([null, null, null]);
});

describe('sharing', () => {
  class Mirror implements LocalTable {
    constructor(private name: 'callReviews' | 'callScores') {}
    all() { return db.table(this.name).toArray(); }
    add(r: Row) { return db.table(this.name).put(r); }
    async update(k: any, c: Row) { await db.table(this.name).update(k, c); }
    async remove(k: any) { await db.table(this.name).delete(k); }
  }
  class Memory implements LocalTable {
    rows = new Map<string, Row>();
    async all() { return [...this.rows.values()].map((r) => ({ ...r })); }
    async add(r: Row) { this.rows.set(r.id, { ...r }); }
    async update(k: any, c: Row) { this.rows.set(k, { ...this.rows.get(k), ...c }); }
    async remove(k: any) { this.rows.delete(k); }
  }
  it('sends nothing until asked, then the score or the words, and takes them back without losing the owner’s', async () => {
    const cloud = new MemoryCloud(); cloud.createSpace('co', 'Co', { sam: 'write', bo: 'write' });
    const spec = (t: string) => ({ ...SYNCED_TABLES.find((x) => x.table === t)!, refs: undefined });
    const dev = (user: string, t: Record<string, LocalTable>) => { const engine = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-pc`, user)), meta: BridgeMeta = { known: {} } as any; return { t, sync: async () => {
      for (const n of Object.keys(t)) { await withdrawPrivate(engine, t[n], spec(n), 'co', meta, false); await recordLocalChanges(engine, t[n], spec(n), 'co', meta); }
      await engine.sync('co');
      for (const n of Object.keys(t)) { if (await shareMissing(engine, t[n], spec(n), 'co', meta)) await engine.push(); await applyRemoteChanges(engine, t[n], spec(n), 'co', meta); }
    } }; };
    const mine = dev('sam', { callReviews: new Mirror('callReviews'), callScores: new Mirror('callScores') }), bo = dev('bo', { callReviews: new Memory(), callScores: new Memory() });
    const seen = async () => [(await bo.t.callReviews.all()).length, (await bo.t.callScores.all()).length], both = async () => { for (let i = 0; i < 2; i++) { await mine.sync(); await bo.sync(); } };
    const sent = () => [...cloud.spaces.get('co')!.files.values()].map((f) => f.body).join('');
    let r = await make({ callLogId: 55 });
    await both(); expect(await seen()).toEqual([0, 0]);
    r = await setSharing(sam, r.id, 'score'); await both();
    expect(await seen()).toEqual([0, 1]); expect(sent()).not.toMatch(/Priya|thousand/);
    r = await setSharing(sam, r.id, 'all'); await both();
    expect(await seen()).toEqual([1, 1]); expect((await bo.t.callReviews.all())[0].callLogId).toBeUndefined();
    // The manager changes something, it comes back, and then Sam stops sharing.
    const theirs = (await bo.t.callReviews.all())[0]; await bo.t.callReviews.update(theirs.id, { coachNote: 'Good' }); await bo.sync(); await both();
    expect((await db.callReviews.get(r.id))!.coachNote).toBe('Good');
    await expect(setSharing(boss, r.id, 'no')).rejects.toThrow(/Only the person/);
    r = await setSharing(sam, r.id, 'score'); await both();
    expect(await seen()).toEqual([0, 1]);
    r = await setSharing(sam, r.id, 'no'); await both(); await both();
    expect(await seen()).toEqual([0, 0]);
    expect(await myReviews(sam)).toMatchObject([{ id: r.id, coachNote: 'Good', shared: 'no', callLogId: 55, wasShared: true }]);
    expect(await db.callScores.count()).toBe(1);
    await deleteReview(sam, r.id);
    expect([await db.callReviews.count(), await db.callScores.count()]).toEqual([0, 0]);
  });
});

it('best calls lose the customer’s details, and make a training draft', async () => {
  await db.contacts.add({ id: 7, name: 'Priya Shah', company: 'Harbour Café', phone: '', email: '' } as any);
  const lines = await draftExample(await make(), 0, 2);
  expect(lines[0].text).toMatch(/^Hi \[customer\], it’s \[customer\]\./);
  const e = await saveExample(sam, { title: 'Good opening', topic: 'Needs', why: 'Asks first', lines });
  await expect(saveExample(sam, { title: '', topic: '', why: '', lines })).rejects.toThrow(/title/);
  await expect(trainingFrom(sam, '', [e])).rejects.toThrow(/Team leaders/);
  expect(await trainingFrom(boss, 'Openings', [e])).toMatchObject({ title: 'Openings', status: 'draft', body: expect.stringContaining('Customer: Two big ones') });
});

it('best calls lose the names in the transcript too, when no customer was chosen', async () => {
  const lines = await draftExample(await make({ contactId: undefined, contactName: undefined, names: ['Priya', 'Sam', 'Customer 1'] }), 0, 1);
  expect(lines[0].text).toMatch(/^Hi \[customer\], it’s \[customer\]\./);
  expect((await draftExample(await saveReview({ lines: [L('them', 'The customer 1 desk said so')], names: ['Customer 1'], source: 'transcript', employee: sam }), 0, 0))[0].text).toBe('The customer 1 desk said so');
});

it('shows the team’s progress, and what happened to customers after good calls', () => {
  const s = (id: string, day: string, score: number | null, more: Partial<CallScore> = {}): CallScore => ({ id, shared: 'score', employeeId: 2, employeeName: 'Sam', at: `${day}T10:00:00Z`, cardName: 'Sales', score, results: [{ id: 'b', label: 'Budget', result: score && score > 70 ? 'yes' : 'no' }], checked: false, updatedAt: '', share: 50, ...more });
  const rows = [s('a', '2026-12-20', 80), s('b', '2026-12-10', 40), s('c', '2026-12-11', 60), s('d', '2026-12-12', null), s('e', '2026-11-10', 50, { contactId: 1 }), s('f', '2026-11-12', 90, { contactId: 1 }), s('g', '2026-11-12', 20, { contactId: 2 })];
  const t = teamCalls(rows, { today: '2026-12-27', days: 30, contacts: [{ id: 1, syncId: 's1' }, { id: 2 }], invoices: [{ status: 'sent', contactSyncId: 's1', createdAt: '2026-11-20T00:00:00Z' }, { status: 'draft', contactId: 2, createdAt: '2026-11-20T00:00:00Z' }] as any, replies: [{ contactId: 1, at: '2026-11-25T00:00:00Z', score: 5 }] });
  expect(t.people).toEqual([{ employeeId: 2, name: 'Sam', calls: 4, scored: 3, checked: 0, score: 60, before: 53, share: 50, questions: null, weakest: { label: 'Budget', missed: 2, of: 3 } }]);
  expect(t.months.slice(-2)).toEqual([{ month: '2026-11', score: 53, calls: 3 }, { month: '2026-12', score: 60, calls: 4 }]);
  expect(t.outcomes).toEqual({ good: { customers: 1, bought: 1, replies: 1, happy: 5 }, rest: { customers: 1, bought: 0, replies: 0, happy: null } });
});

describe('writing a call down', () => {
  const made: any[] = [];
  let clock = 0;
  const fakeCtx = () => { const node = () => ({ connect() {}, disconnect() {}, gain: {}, onaudioprocess: null }); return { get currentTime() { return clock; }, sampleRate: 48000, destination: {}, createMediaStreamSource: node, createScriptProcessor: node, createGain: node, createMediaStreamDestination: () => ({ stream: stream('mix') }) } as any; };
  const stream = (id: string) => ({ getAudioTracks: () => [{ clone: () => ({ id, readyState: 'live', stop: vi.fn() }) }] }) as any;
  const speech = (local = true) => {
    made.length = 0; clock = 0;
    class S { continuous = false; lang = ''; start = vi.fn(); stop = vi.fn(() => (this as any).onend?.()); abort = vi.fn(); constructor() { made.push(this); } }
    let v = false; Object.defineProperty(S.prototype, 'processLocally', { get: () => local && v, set: (x) => { v = x; }, configurable: true });
    Object.assign(S, { available: async () => 'available', install: async () => true });
    vi.stubGlobal('SpeechRecognition', S);
  };
  const say = (rec: any, text: string, isFinal = true) => rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });

  it('listens to each side on its own, only on this computer', async () => {
    speech();
    let lines: Line[] = [];
    const t = await transcribe({ ctx: fakeCtx(), us: stream('mic'), them: stream('pc') }, { onLines: (l) => { lines = l; }, onStop: () => {} });
    expect(made.map((r) => [r.processLocally, r.start.mock.calls[0][0].id])).toEqual([[true, 'mic'], [true, 'pc']]);
    clock = 5; say(made[1], 'hello', false); clock = 8; say(made[0], 'morning'); say(made[1], 'hello there');
    expect(lines.map((l) => [l.who, l.text, l.at])).toEqual([['them', 'hello there', 4.5], ['us', 'morning', 7.5]]);
    const track = made[0].start.mock.calls[0][0], end = await t.stop();
    expect([end.lines.length, track.stop.mock.calls.length > 0, made[0].onresult]).toEqual([2, true, null]);
  });
  it('keeps the last thing said when the browser stops without finishing it', async () => {
    speech(); const t = await transcribe({ ctx: fakeCtx(), us: stream('mic'), them: stream('pc') }, { onLines: () => {}, onStop: () => {} });
    clock = 10; say(made[0], 'no problem I will', false); clock = 12; say(made[0], 'no problem I will send you a quote', false); clock = 40;
    expect((await t.stop()).lines).toEqual([{ who: 'us', text: 'no problem I will send you a quote', at: 9.5, end: 12 }]);
  });
  it('keeps it once, whether the browser finishes it, starts again, or gives up', async () => {
    speech(); const t = await transcribe({ ctx: fakeCtx(), us: stream('mic') }, { onLines: () => {}, onStop: () => {} });
    say(made[0], 'one', false); say(made[0], 'one two'); made[0].onend(); // finished properly
    say(made[0], 'three', false); made[0].onend(); // cut off, and listening again
    say(made[0], 'four', false); made[0].onerror({ error: 'audio-capture' }); // given up on
    expect((await t.stop()).lines.map((l) => l.text)).toEqual(['one two', 'three', 'four']);
  });
  it('gives up rather than send speech anywhere', async () => {
    speech(false);
    await expect(transcribe({ ctx: fakeCtx(), us: stream('mic') }, { onLines: () => {}, onStop: () => {} })).rejects.toThrow(/keep speech on this computer/);
    speech(); const why: string[] = [];
    await transcribe({ ctx: fakeCtx(), us: stream('mic') }, { onLines: () => {}, onStop: (w) => why.push(w) });
    made[0].onerror({ error: 'network' });
    expect(why[0]).toMatch(/internet/); expect(made[0].abort).toHaveBeenCalled();
    vi.stubGlobal('SpeechRecognition', undefined); vi.stubGlobal('webkitSpeechRecognition', undefined);
    await expect(transcribe({ ctx: fakeCtx(), us: stream('mic') }, { onLines: () => {}, onStop: () => {} })).rejects.toThrow(/can’t turn speech/);
  });
  it('mixes both sides together if the browser only listens to one at a time', async () => {
    speech(); vi.useFakeTimers();
    try {
      await transcribe({ ctx: fakeCtx(), us: stream('mic'), them: stream('pc') }, { onLines: () => {}, onStop: () => {} });
      made[0].onerror({ error: 'aborted' }); made[1].onerror({ error: 'aborted' });
      await vi.advanceTimersByTimeAsync(400);
      expect(made).toHaveLength(3);
      expect(made[2].start.mock.calls[0][0].id).toBe('mix');
      expect([made[0].onend, made[1].onend]).toEqual([null, null]);
    } finally { vi.useRealTimers(); }
  });
  it('tells a recording with a person on each side from ordinary stereo', () => {
    const a = Float32Array.from({ length: 7000 }, (_, i) => (i < 3500 ? Math.sin(i) : 0)), b = Float32Array.from({ length: 7000 }, (_, i) => (i < 3500 ? 0 : Math.sin(i)));
    expect([twoSides(a, b), twoSides(a, a.map((x) => x * 0.95)), twoSides(new Float32Array(10), new Float32Array(10))]).toEqual([true, false, false]);
  });
});
