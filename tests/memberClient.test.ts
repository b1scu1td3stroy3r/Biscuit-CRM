import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { changesIn, connectMembers, deleteCourse, disconnectMembers, endCourse, endOfDay, fromStaffCourse, giveCourse, keepMembers, bringPics, loadMembers, membersRun, newCourse, newLesson, type OwnCourse, publishCourse, putRight, readyCourse, removeCourseAccess, saveCourse, sendCourseLink, setUntil, takeDownCourse } from '../packages/storage/src/memberClient';
import { handleMembersRequest, runCommand, type MembersDesk } from '../packages/storage/src/members';
import { FileStore, MemberStore, ShelfStore } from '../packages/storage/src/membersStore';
import { newPortalId, newPortalSecret, secretCheck } from '../packages/storage/src/portalKeys';
import { InboxStore, type PortalStorage } from '../packages/storage/src/portalStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { addCourseFile, courseFile, tidyCourseFiles } from '../packages/storage/src/courseFiles';
import { toBase64 } from '../packages/storage/src/documents';
import { STARTER_COURSES } from '../packages/storage/src/starterCourses';
import { sqlite } from './portalObjects';

const HOST = 'https://members.test', TOKEN = 'publishing-token-for-tests-0123456789', NOW = Date.parse('2026-12-30T15:00:00Z'), DAY = 86_400_000;

/** Through JSON, as it is between a Worker and its storage. A file goes as it is. */
const wire = (r: unknown) => (r instanceof Uint8Array ? r : JSON.parse(JSON.stringify(r ?? null)));
describe.skipIf(!sqlite)('Biscuit’s side of courses for customers', () => {
  let objects: Map<string, MembersDesk & { everything: () => string }>, down: boolean, asked: string[], sent: string;
  const store = new Map<string, string>();
  const of = (name: string) => {
    let o = objects.get(name);
    if (!o) {
      let d = new sqlite.DatabaseSync(':memory:'), alarm: number | null = null;
      const storage: PortalStorage = { sql: { exec: (q, ...v) => { const out = d.prepare(q).all(...v); return { toArray: () => out }; } }, getAlarm: async () => alarm, setAlarm: async (at) => { alarm = at; }, deleteAll: async () => { d = new sqlite.DatabaseSync(':memory:'); alarm = null; } };
      o = { member: new MemberStore(storage, Date.now), shelf: new ShelfStore(storage), files: new FileStore(storage), inbox: new InboxStore(storage, Date.now), everything: () => JSON.stringify(d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t: any) => d.prepare(`SELECT * FROM ${t.name}`).all())) };
      objects.set(name, o);
    }
    return o;
  };
  const worker = (r: Request) => handleMembersRequest(r, { PUBLISH_TOKEN: TOKEN }, async (name, c, bytes) => wire(await runCommand(JSON.parse(JSON.stringify(c)), of(name), bytes)));
  const via = (async (u: string, i: any) => { asked.push(`${i.method} ${new URL(u).pathname}`); sent += `${u} ${i.body ?? ''}\n`; if (down) throw new TypeError('offline'); const { redirect: _, credentials: __, ...rest } = i; return worker(new Request(u, rest)); }) as unknown as typeof fetch;
  /** Somebody else with the token, or a colleague this computer hasn't heard from. */
  const behindBack = async (method: string, path: string, body?: unknown) => (await worker(new Request(`${HOST}/api/${path}`, { method, headers: { authorization: `Bearer ${TOKEN}` }, body: body === undefined ? undefined : JSON.stringify(body) }))).json();
  /** Uses the link in an email, and gives back a function that opens a page with that device. */
  async function signIn(text: string) {
    const r = await worker(new Request(HOST + new URL(text.match(/https:\/\/\S+/)![0]).pathname, { method: 'POST', headers: { origin: HOST } })), cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    const open = async (path = '/') => { const p = await worker(new Request(HOST + path, { headers: { cookie } })); return { status: p.status, html: await p.text() }; };
    const finish = async (path: string) => worker(new Request(HOST + path, { method: 'POST', headers: { cookie, origin: HOST }, body: new URLSearchParams({ token: /name="token" value="([^"]+)"/.exec((await open(path)).html)![1] }) }));
    const post = (path: string, body: Record<string, string>) => worker(new Request(HOST + path, { method: 'POST', headers: { cookie, origin: HOST }, body: new URLSearchParams(body) }));
    return Object.assign(open, { finish, post });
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
    expect([...objects.values()].map((o) => o.everything()).join() + sent).not.toMatch(/DRAFT-MARKER|OTHER-DRAFT/);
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

  it('copies a staff course with its questions and pictures, and stops blanks going out', async () => {
    const m = { title: 'Fire', summary: 'S', body: '', origin: { checked: '2026-12-01', sources: [] }, lessons: [{ id: 'a', title: 'Exits', body: 'Meet at [your meeting point].', picId: 'p', check: { q: 'ANSWER-MARKER?', options: ['a', 'b'], answer: 1 } }] } as any;
    const c = fromStaffCourse(m);
    expect([c.lessons[0].check, JSON.stringify(c).includes('picId')]).toEqual([{ q: 'ANSWER-MARKER?', options: ['a', 'b'], answer: 1, why: '' }, false]);
    expect((await bringPics(c, m)).missing).toBe(1);
    await db.trainingPics.add({ id: 'p', moduleId: 'm', data: `data:image/jpeg;base64,${toBase64(JPEG)}`, alt: 'The door' });
    const { course, missing } = await bringPics(c, m); expect([missing, course.lessons[0].pic!.alt, await courseFile(course.lessons[0].pic!.id)]).toEqual([0, 'The door', JPEG]);
    await expect(publish(c)).rejects.toThrow('[your meeting point]');
    expect((await publish({ ...c, lessons: [{ ...c.lessons[0], body: 'Meet at the gate [by the van].' }] })).live).toBeTruthy();
    // Every ready-made one that has blanks is caught.
    let some = 0;
    for (const s of STARTER_COURSES as any[]) { const x = fromStaffCourse({ ...s, body: '', origin: { id: s.id, checked: '2026-12-01', sources: [] } }); if (x.blanks) { some++; expect((await readyCourse(x)).problems.join(), s.title).toContain('blank'); } }
    expect(some).toBeGreaterThan(0);
  });

  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), PDF = (s: string) => new TextEncoder().encode(`%PDF-1.7\n${s}\n%%EOF`);
  it('publishes files with a course, sends each once, and clears up after', async () => {
    const one = await addCourseFile(PDF('one'), 'Care guide.pdf'), two = await addCourseFile(PDF('two'), 'b.pdf'), c = await publish(written({ inOrder: false, lessons: [{ ...newLesson(), title: 'A', body: 'x', files: [one, two] }] }));
    const pat = await signIn((await giveCourse(1, c.id, null, 'Jo', via)).text), at = (f: string) => pat(`/c/${c.id}/${c.lessons[0].id}/f/${f}`);
    expect([one.name, (await at(one.id)).html]).toEqual(['Care guide.pdf', '%PDF-1.7\none\n%%EOF']);
    asked = []; const d = await publish({ ...c, about: 'New words', lessons: [{ ...c.lessons[0], files: [two] }] });
    expect(asked.filter((a) => a.includes('/files/'))).toEqual([`DELETE /api/courses/${c.id}/files/${one.id}`]);
    expect([(await at(one.id)).status, (await at(two.id)).status]).toEqual([404, 200]);
    expect(changesIn((await readyCourse({ ...d, lessons: [{ ...d.lessons[0], files: [one] }] })).course, d.live!.course)).toEqual(['Changed: “A”']);
    // Kept here while a course uses it, or for a day.
    await tidyCourseFiles(); expect(await courseFile(one.id)).not.toBeNull();
    await tidyCourseFiles(NOW + 2 * DAY); expect([await courseFile(one.id), !!(await courseFile(two.id))]).toEqual([null, true]);
  });
  it('notices a file that’s gone from the members’ area, and puts it back', async () => {
    const f = await addCourseFile(PDF('one'), 'a.pdf'), c = await publish(written({ lessons: [{ ...newLesson(), title: 'A', body: 'x', files: [f] }] }));
    await behindBack('DELETE', `courses/${c.id}/files/${f.id}`); await keepMembers(true, via); expect(membersRun()!.strangers).toEqual([{ kind: 'changed', id: c.id }]);
    await putRight(membersRun()!.strangers[0], via); await keepMembers(true, via); expect(membersRun()!.strangers).toEqual([]);
  });
  it('takes files in pieces, and refuses ones that aren’t what they say, too big, or changed on the way', async () => {
    const big = new Uint8Array(3_000_000).fill(65); big.set(PDF('big')); const f = await addCourseFile(big, 'big.pdf');
    expect([await db.courseFiles.count(), (await courseFile(f.id))!.length]).toEqual([3, 3_000_000]);
    await expect(addCourseFile(new TextEncoder().encode('<script>'), 'x.pdf')).rejects.toThrow('isn’t what its name says'); await expect(addCourseFile(new Uint8Array([77, 90, 0, 1]), 'x.exe')).rejects.toThrow(); expect((await addCourseFile(PDF('x'), 'x.exe')).name).toBe('x.pdf'); await expect(addCourseFile(new Uint8Array(5 * 1024 * 1024 + 1), 'x.pdf')).rejects.toThrow('5 MB');
    const c = written({ lessons: [{ ...newLesson(), title: 'A', body: 'x', files: [f] }] });
    await db.courseFiles.update(`${f.id}.1`, { data: toBase64(new Uint8Array(1_200_000)) }); expect(await courseFile(f.id)).toBeNull(); await expect(publish(c)).rejects.toThrow('hasn’t reached this computer');
    await db.courseFiles.delete(`${f.id}.1`); await expect(publish(c)).rejects.toThrow('hasn’t reached this computer'); expect((await behindBack('GET', 'courses')).courses).toEqual([]);
  });
  it('says so if the members’ area is too old for files', async () => {
    const f = await addCourseFile(PDF('one'), 'a.pdf'), old = (async (u: string, i: any) => (u.includes('/files') ? new Response('{"error":"Not found."}', { status: 404 }) : via(u, i))) as typeof fetch;
    await expect(publishCourse(written({ lessons: [{ ...newLesson(), title: 'A', body: 'x', files: [f] }] }), 'Jo', old)).rejects.toThrow('Deploy it again');
    expect((await publishCourse(written(), 'Jo', old)).live).toBeTruthy();
  });
  it('turns a question into one support ticket for the right customer', async () => {
    const c = await publish(), pat = await signIn((await giveCourse(1, c.id, null, 'Jo', via)).text), path = `/c/${c.id}/${c.lessons[0].id}`, token = /action="\/ask[^]*?value="([^"]+)"/.exec((await pat(path)).html)![1];
    const r = await pat.post(`/ask/${c.id}/${c.lessons[0].id}`, { token, text: 'Is it <b>safe</b>?' }); expect(r.status).toBe(200);
    // It's written down, then the connection drops before the members' area can be told.
    const drops = (async (u: string, i: any) => { if (i.method === 'DELETE') throw new TypeError('offline'); return via(u, i); }) as typeof fetch;
    await expect(keepMembers(true, drops)).rejects.toThrow('couldn’t reach'); await keepMembers(true, via); await keepMembers(true, via);
    const tickets = await db.customerTickets.toArray(); expect(tickets.map((t) => [t.contactId, t.customerName, t.description])).toEqual([[1, 'Pat Marker', 'Question about “Pressure”, in the course “Looking after your boiler”:\n\nIs it <b>safe</b>?']]);
    expect((await behindBack('GET', 'questions')).items).toEqual([]);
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
