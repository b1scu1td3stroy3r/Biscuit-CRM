import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { changesIn, connectMembers, deleteCourse, disconnectMembers, endCourse, endOfDay, fromStaffCourse, giveCourse, keepMembers, leftBehind, loadMembers, membersRun, newCourse, newLesson, type OwnCourse, publishCourse, putRight, readyCourse, removeCourseAccess, saveCourse, sendCourseLink, setUntil, takeDownCourse } from '../packages/storage/src/memberClient';
import { handleMembersRequest, runCommand, type MembersDesk } from '../packages/storage/src/members';
import { MemberStore, ShelfStore } from '../packages/storage/src/membersStore';
import { newPortalId, newPortalSecret, secretCheck } from '../packages/storage/src/portalKeys';
import { InboxStore, type PortalStorage } from '../packages/storage/src/portalStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { STARTER_COURSES } from '../packages/storage/src/starterCourses';
import { sqlite } from './portalObjects';

const HOST = 'https://members.test', TOKEN = 'publishing-token-for-tests-0123456789', NOW = Date.parse('2026-12-30T15:00:00Z'), DAY = 86_400_000;

describe.skipIf(!sqlite)('Biscuit’s side of courses for customers', () => {
  let objects: Map<string, MembersDesk & { everything: () => string }>, down: boolean, asked: string[], sent: string;
  const store = new Map<string, string>();
  const of = (name: string) => {
    let o = objects.get(name);
    if (!o) {
      let d = new sqlite.DatabaseSync(':memory:'), alarm: number | null = null;
      const storage: PortalStorage = { sql: { exec: (q, ...v) => { const out = d.prepare(q).all(...v); return { toArray: () => out }; } }, getAlarm: async () => alarm, setAlarm: async (at) => { alarm = at; }, deleteAll: async () => { d = new sqlite.DatabaseSync(':memory:'); alarm = null; } };
      o = { member: new MemberStore(storage, Date.now), shelf: new ShelfStore(storage), inbox: new InboxStore(storage, Date.now), everything: () => JSON.stringify(d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t: any) => d.prepare(`SELECT * FROM ${t.name}`).all())) };
      objects.set(name, o);
    }
    return o;
  };
  const worker = (r: Request) => handleMembersRequest(r, { PUBLISH_TOKEN: TOKEN }, async (name, c) => JSON.parse(JSON.stringify((await runCommand(JSON.parse(JSON.stringify(c)), of(name))) ?? null)));
  const via = (async (u: string, i: any) => { asked.push(`${i.method} ${new URL(u).pathname}`); sent += `${u} ${i.body ?? ''}\n`; if (down) throw new TypeError('offline'); const { redirect: _, credentials: __, ...rest } = i; return worker(new Request(u, rest)); }) as unknown as typeof fetch;
  /** Somebody else with the token, or a colleague this computer hasn't heard from. */
  const behindBack = async (method: string, path: string, body?: unknown) => (await worker(new Request(`${HOST}/api/${path}`, { method, headers: { authorization: `Bearer ${TOKEN}` }, body: body === undefined ? undefined : JSON.stringify(body) }))).json();
  /** Uses the link in an email, and gives back a function that opens a page with that device. */
  async function signIn(text: string) {
    const r = await worker(new Request(HOST + new URL(text.match(/https:\/\/\S+/)![0]).pathname, { method: 'POST', headers: { origin: HOST } })), cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    const open = async (path = '/') => { const p = await worker(new Request(HOST + path, { headers: { cookie } })); return { status: p.status, html: await p.text() }; };
    const finish = async (path: string) => worker(new Request(HOST + path, { method: 'POST', headers: { cookie, origin: HOST }, body: new URLSearchParams({ token: /name="token" value="([^"]+)"/.exec((await open(path)).html)![1] }) }));
    return Object.assign(open, { finish });
  }
  const written = (over: Partial<OwnCourse> = {}): OwnCourse => ({ ...newCourse(), title: 'Looking after your boiler', about: 'For after we’ve fitted it.', lessons: [{ ...newLesson(), title: 'Pressure', body: 'Keep it **between** 1 and 1.5.' }, { ...newLesson(), title: 'Bleeding', body: 'Turn it off first.' }], ...over });
  const publish = (c = written()) => publishCourse(c, 'Jo', via);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    objects = new Map(); down = false; asked = []; sent = ''; store.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
    for (const t of db.tables) await t.clear();
    await db.contacts.bulkAdd([{ id: 1, syncId: 's1', name: 'Pat Marker', email: 'pat@example.com', stage: 'Sales' }, { id: 2, syncId: 's2', name: 'Sam Other', email: 'sam@example.com', stage: 'Sales' }, { id: 3, syncId: 's3', name: 'No Email', stage: 'Sales' }] as any);
    const s = await loadInvoiceSettings();
    await saveInvoiceSettings({ ...s, company: { ...s.company, name: 'Acme Plumbing' } });
    await connectMembers(`${HOST}/`, ` ${TOKEN} `, via);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('connects only to a members’ area, with the right token', async () => {
    expect(loadMembers()).toEqual({ url: HOST, token: TOKEN });
    await expect(connectMembers('http://members.test', TOKEN, via)).rejects.toThrow('https://');
    await expect(connectMembers(HOST, 'wrong', via)).rejects.toThrow('refused the token');
    await expect(connectMembers(HOST, TOKEN, (async () => new Response('{"access":[]}', { status: 200 })) as any)).rejects.toThrow('isn’t a Biscuit CRM members’ area');
  });

  it('takes a course from writing it to a customer finishing a lesson', async () => {
    const c = await publish(), m = await giveCourse(1, c.id, null, 'Jo', via);
    expect([m.to, m.subject, m.text.startsWith('Hello Pat,')]).toEqual(['pat@example.com', 'Looking after your boiler, from Acme Plumbing', true]);
    const pat = await signIn(m.text);
    expect((await pat()).html).toContain('Looking after your boiler');
    expect((await pat(`/c/${c.id}/${c.lessons[0].id}`)).html).toContain('<strong>between</strong>');
    expect((await pat(`/c/${c.id}/${c.lessons[1].id}`)).html).not.toContain('Turn it off');
    expect((await pat.finish(`/c/${c.id}/${c.lessons[0].id}`)).status).toBe(303);
    await keepMembers(true, via);
    const [g] = await db.courseGrants.toArray(), [a] = await db.courseAccess.toArray();
    expect([g.done, a.entered, membersRun()]).toEqual([[c.lessons[0].id], NOW, { at: new Date(NOW).toISOString(), error: null, strangers: [] }]);
  });

  it('keeps names and emails out of the members’ area', async () => {
    const c = await publish(); await giveCourse(1, c.id, null, 'Jo', via);
    // Neither kept there, nor sent and thrown away.
    const all = [...objects.values()].map((o) => o.everything()).join() + sent;
    expect(all).toContain('Looking after your boiler');
    for (const s of ['Pat', 'Marker', 'pat@example.com', 'Jo"']) expect(all, s).not.toContain(s);
  });

  it('never sends a draft', async () => {
    vi.stubGlobal('fetch', via);
    const c = await publish(), draft = await saveCourse({ ...c, lessons: [{ ...c.lessons[0], body: 'DRAFT-MARKER' }, c.lessons[1]] });
    await saveCourse(written({ title: 'OTHER-DRAFT' }));
    await giveCourse(1, c.id, null, 'Jo', via); await keepMembers(true, via);
    expect([...objects.values()].map((o) => o.everything()).join() + sent).not.toMatch(/DRAFT/);
    expect(changesIn((await readyCourse(draft)).course, draft.live!.course)).toEqual(['Changed: “Pressure”']);
    expect((await publish(draft)).live!.course.lessons[0].body).toBe('DRAFT-MARKER');
  });

  it('says what publishing would change', async () => {
    const c = await publish(), [one, two] = c.lessons, say = async (x: Partial<OwnCourse>) => changesIn((await readyCourse({ ...c, ...x })).course, c.live!.course);
    expect(await say({})).toEqual([]);
    expect(await say({ lessons: [two, one] })).toEqual(['The order of the lessons']);
    expect(await say({ title: 'New', inOrder: false, lessons: [two, { ...newLesson(), title: 'Third', body: 'x' }] })).toEqual(['Title: now “New”', 'Lessons can now be done in any order', 'New lesson: “Third”', 'Taken out: “Pressure”']);
    expect(await say({ lessons: [one, { ...two, link: 'https://example.com/' }] })).toEqual(['Changed: “Bleeding”']);
  });

  it('refuses a course that isn’t ready', async () => {
    await expect(publish(written({ title: ' ' }))).rejects.toThrow('Give the course a title');
    await expect(publish(written({ lessons: [] }))).rejects.toThrow('Add a lesson');
    expect(asked.filter((a) => a.startsWith('PUT'))).toEqual([]);
  });

  it('copies a staff course, without its answers, and stops blanks going out', async () => {
    const m = { title: 'Fire', summary: 'S', body: '', origin: { checked: '2026-12-01', sources: [] }, lessons: [{ id: 'a', title: 'Exits', body: 'Meet at [your meeting point].', picId: 'p', check: { q: 'ANSWER-MARKER?', options: ['a', 'b'], answer: 1 } }] } as any;
    const c = fromStaffCourse(m);
    expect([JSON.stringify(c).includes('ANSWER-MARKER'), JSON.stringify(c).includes('picId'), leftBehind(m)]).toEqual([false, false, { pictures: 1, questions: 1 }]);
    await expect(publish(c)).rejects.toThrow('[your meeting point]');
    expect((await publish({ ...c, lessons: [{ ...c.lessons[0], body: 'Meet at the gate [by the van].' }] })).live).toBeTruthy();
    // Every ready-made one that has blanks is caught.
    let some = 0;
    for (const s of STARTER_COURSES as any[]) { const x = fromStaffCourse({ ...s, body: '', origin: { id: s.id, checked: '2026-12-01', sources: [] } }); if (x.blanks) { some++; expect((await readyCourse(x)).problems.join(), s.title).toContain('blank'); } }
    expect(some).toBeGreaterThan(0);
  });

  it('needs an email address, a published course and a day that hasn’t passed', async () => {
    const c = await publish(), draft = await saveCourse(written());
    await expect(giveCourse(3, c.id, null, 'Jo', via)).rejects.toThrow('email address');
    await expect(giveCourse(1, draft.id, null, 'Jo', via)).rejects.toThrow('Publish');
    await expect(giveCourse(1, c.id, NOW - 1, 'Jo', via)).rejects.toThrow('hasn’t passed');
    await expect(sendCourseLink(1, 'Jo', via)).rejects.toThrow('Give them a course first');
    expect([await db.courseGrants.count(), await db.courseAccess.count()]).toEqual([0, 0]);
  });

  it('ends at the end of the day chosen, with nobody pressing anything', async () => {
    const c = await publish(), until = endOfDay('2026-12-31'), pat = await signIn((await giveCourse(1, c.id, until, 'Jo', via)).text);
    expect(new Date(until).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    vi.setSystemTime(until - 1); expect((await pat(`/c/${c.id}`)).status).toBe(200);
    vi.setSystemTime(until); expect((await pat(`/c/${c.id}`)).status).toBe(404);
    const [g] = await db.courseGrants.toArray();
    await setUntil(g.id, null, via); expect((await pat(`/c/${c.id}`)).status).toBe(200);
    await endCourse(g.id, via); expect((await pat(`/c/${c.id}`)).status).toBe(404);
  });

  it('gives a second course to someone who’s in without sending another link', async () => {
    const [a, b] = [await publish(), await publish(written({ title: 'Radiators' }))], pat = await signIn((await giveCourse(1, a.id, null, 'Jo', via)).text);
    await keepMembers(true, via);
    const m = await giveCourse(1, b.id, null, 'Jo', via);
    expect([m.text.includes('/in/'), await db.courseAccess.count(), (await pat(`/c/${b.id}`)).status]).toEqual([false, 1, 200]);
    await m.undo();
    expect([(await pat(`/c/${b.id}`)).status, (await pat(`/c/${a.id}`)).status]).toEqual([404, 200]);
  });

  it('takes everything back if the email doesn’t go', async () => {
    const c = await publish(), m = await giveCourse(1, c.id, null, 'Jo', via); await m.undo();
    expect([await db.courseGrants.count(), await db.courseAccess.count()]).toEqual([0, 0]);
    const r = await worker(new Request(HOST + new URL(m.text.match(/https:\/\/\S+/)![0]).pathname, { method: 'POST', headers: { origin: HOST } }));
    expect(r.headers.get('set-cookie') || '').toBe('');
  });

  it('changes nothing here when the members’ area can’t be reached', async () => {
    const c = await publish(); await giveCourse(1, c.id, null, 'Jo', via);
    const [g] = await db.courseGrants.toArray(), [a] = await db.courseAccess.toArray();
    down = true;
    for (const f of [() => endCourse(g.id, via), () => removeCourseAccess(a.id, via), () => setUntil(g.id, NOW + DAY, via), () => takeDownCourse(c.id, via), () => giveCourse(2, c.id, null, 'Jo', via)]) await expect(f()).rejects.toThrow('couldn’t reach');
    expect([await db.courseGrants.toArray(), await db.courseAccess.toArray(), !!(await db.customerCourses.get(c.id))!.live]).toEqual([[g], [a], true]);
  });

  it('signs everyone out when an email address changes, and keeps the course for them', async () => {
    const c = await publish(), pat = await signIn((await giveCourse(1, c.id, null, 'Jo', via)).text);
    await db.contacts.update(1, { email: 'thief@example.com' }); await keepMembers(false, via);
    expect((await pat()).status).toBe(403);
    expect((await db.courseAccess.toArray()).map((a) => [a.ended, a.cleared])).toEqual([['email', true]]);
    const m = await sendCourseLink(1, 'Jo', via); expect(m.to).toBe('thief@example.com');
    expect((await (await signIn(m.text))(`/c/${c.id}`)).status).toBe(200);
  });

  it('signs out a customer who’s been deleted', async () => {
    const c = await publish(), pat = await signIn((await giveCourse(1, c.id, null, 'Jo', via)).text);
    await db.contacts.update(1, { isDeleted: true } as any); await keepMembers(false, via);
    expect([(await pat()).status, (await db.courseAccess.toArray())[0].ended]).toEqual([403, 'gone']);
  });

  it('points out what somebody with the token did, and puts it right', async () => {
    const c = await publish(), d = await publish(written({ title: 'Dear one' })), m = await giveCourse(1, c.id, NOW + DAY, 'Jo', via), pat = await signIn(m.text), { memberId } = (await db.courseGrants.toArray())[0], rogue = newPortalId(), extra = newPortalId();
    await behindBack('PUT', `members/${memberId}/courses/${c.id}`, { until: null });
    await behindBack('PUT', `members/${memberId}/courses/${d.id}`, { until: null });
    await behindBack('PUT', `members/${memberId}/access/${rogue}`, { check: await secretCheck(newPortalSecret(), 'link') });
    await behindBack('PUT', `courses/${d.id}`, { ...d.live!.course, title: 'Pay this bank account' });
    await behindBack('PUT', `courses/${extra}`, d.live!.course);
    await keepMembers(true, via);
    expect(membersRun()!.strangers.map((x) => `${x.kind} ${x.id}`).sort()).toEqual([`access ${rogue}`, `changed ${d.id}`, `changed ${extra}`, `course ${c.id}`, `course ${d.id}`].sort());
    // Pointed out, never taken in as if it were ours.
    expect([await db.courseGrants.count(), await db.courseAccess.count(), await db.customerCourses.count()]).toEqual([1, 1, 2]);
    for (const x of [...membersRun()!.strangers]) await putRight(x, via);
    expect(membersRun()!.strangers).toEqual([]);
    await keepMembers(true, via); expect(membersRun()!.strangers).toEqual([]);
    expect((await pat(`/c/${d.id}`)).status).toBe(404);
    vi.setSystemTime(NOW + DAY); expect((await pat(`/c/${c.id}`)).status).toBe(404);
  });

  it('notices a course that’s been taken down behind its back', async () => {
    const c = await publish(); await behindBack('DELETE', `courses/${c.id}`); await keepMembers(true, via);
    expect(membersRun()!.strangers).toEqual([{ kind: 'changed', id: c.id }]);
    await putRight(membersRun()!.strangers[0], via); await keepMembers(true, via); expect(membersRun()!.strangers).toEqual([]);
  });

  it('collects a request for a link once, whoever typed it', async () => {
    const send = (email: string) => worker(new Request(`${HOST}/new-link`, { method: 'POST', headers: { origin: HOST, 'cf-connecting-ip': '192.0.2.1' }, body: new URLSearchParams({ email }) }));
    await send('pat@example.com'); await send('pat@example.com'); await send('nobody@example.com'); await keepMembers(false, via);
    expect((await db.courseAsks.toArray()).map((a) => a.email).sort()).toEqual(['nobody@example.com', 'pat@example.com']);
    expect((await behindBack('GET', 'inbox')).items).toEqual([]);
  });

  it('takes a course down, keeps who had it, and only deletes one that’s down', async () => {
    const c = await publish(), pat = await signIn((await giveCourse(1, c.id, null, 'Jo', via)).text);
    await expect(deleteCourse(c.id, via)).rejects.toThrow('Take it off the web first');
    await takeDownCourse(c.id, via); expect([(await pat(`/c/${c.id}`)).status, await db.courseGrants.count()]).toEqual([404, 1]);
    await publish((await db.customerCourses.get(c.id))!); expect((await pat(`/c/${c.id}`)).status).toBe(200);
    await takeDownCourse(c.id, via); await deleteCourse(c.id, via);
    expect([await db.customerCourses.count(), await db.courseGrants.count()]).toEqual([0, 0]);
  });

  it('shares who has what with the team, but not what this computer looked up, or the token', () => {
    const only = (t: string) => SYNCED_TABLES.find((s) => s.table === t)?.only ?? [];
    for (const k of ['entered', 'seen', 'cleared']) expect(only('courseAccess')).not.toContain(k);
    expect(only('courseGrants')).not.toContain('done');
    expect(only('courseGrants')).toContain('until');
    disconnectMembers(); expect(loadMembers()).toBeNull();
  });
});
