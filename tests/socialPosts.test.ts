import { beforeEach, describe, expect, it } from 'vitest';
import { briefing } from '../packages/storage/src/briefing';
import { db } from '../packages/storage/src/db';
import { check, cleanLink, hashtags, isDue, linkFor, monthDays, moveMonth, NETS, netOf, notReady, problem, results, SocialPost, stageOf, tagFor, textFor, xLength } from '../packages/storage/src/socialPosts';
import { addPic, deletePost, markPosted, newPost, picsOf, savePost, setReady, undoPosted, useAgain } from '../packages/storage/src/socialPostStore';
import { cleanFrom, tagOf } from '../packages/storage/src/visits';

const FORM = 'https://relay.example.workers.dev/f/0190aaaa-0000-7000-8000-000000000001', forms = [{ url: FORM }];
const P = (o: Partial<SocialPost> = {}): SocialPost => ({ ...newPost('Ann'), tag: 'post-abc123', ...o });
const JPG = 'data:image/jpeg;base64,/9j/4AAQ';

describe('fitting each network', () => {
  it('counts for X as X does: links are 23, emoji 2, other letters by script', () => {
    expect(xLength('Hello')).toBe(5);
    expect(xLength(`See https://example.com/${'a'.repeat(200)}`)).toBe(4 + 23);
    expect(xLength('👍')).toBe(2); expect(xLength('👨‍👩‍👧‍👦')).toBe(2); expect(xLength('🇬🇧')).toBe(2);
    expect(xLength('日本')).toBe(4); expect(xLength('café “quoted” – yes')).toBe(19); expect(xLength('…')).toBe(2);
    expect(xLength('e\u0301')).toBe(1);
  });
  it('stops a post that’s too long, and says by how much', () => {
    expect(check(P({ text: 'a'.repeat(280) }), 'x', [], forms).stop).toEqual([]);
    expect(check(P({ text: 'a'.repeat(283) }), 'x', [], forms).stop).toEqual(['3 too long for X.']);
    expect(check(P({ text: '👍'.repeat(300) }), 'bluesky', [], forms).stop).toEqual([]);
    expect(check(P({ text: 'a'.repeat(301) }), 'bluesky', [], forms).stop).toHaveLength(1);
    // The link counts too.
    expect(check(P({ text: 'a'.repeat(270), link: 'https://example.com' }), 'x', [], forms).stop).toEqual(['15 too long for X.']);
  });
  it('Instagram: five hashtags, a picture, and links that can’t be pressed', () => {
    const p = P({ text: 'Hi #a #b #c #d #e', link: 'https://example.com' });
    expect(check(p, 'instagram', [{ alt: 'x' }], forms)).toMatchObject({ stop: [], note: [expect.stringMatching(/can’t be pressed/)] });
    expect(check({ ...p, text: `${p.text} #f` }, 'instagram', [], forms).stop).toEqual(['Instagram allows 5 hashtags, and this has 6.', 'Instagram needs a picture or video.']);
    expect(textFor(p, 'instagram', forms)).toBe('Hi #a #b #c #d #e');
  });
  it('knows a hashtag from a number, a link’s # and a word', () => {
    expect(hashtags('#oak #Café, #2027 a#b https://x.com/#top #new_year')).toEqual(['#oak', '#Café', '#new_year']);
  });
  it('mentions pictures with nothing said about them, and too many', () => {
    expect(check(P({ text: 'Hi' }), 'google', [{ alt: '' }, { alt: 'Oak' }], forms).note).toEqual(['Google Business Profile takes 1 picture, so use the first.', 'Say what’s in each picture, for people who can’t see it.']);
  });
  it('opens each network’s own page over https, with the words safely in it', () => {
    for (const n of NETS) expect(new URL(n.open('a&b #c\n"d"')).protocol).toBe('https:');
    for (const id of ['x', 'threads', 'bluesky'] as const) expect(new URL(netOf(id).open('a&b #c\n"d"')).searchParams.get('text')).toBe('a&b #c\n"d"');
  });
});

describe('links', () => {
  it('only takes web links', () => {
    expect([cleanLink(' example.com/a '), cleanLink(''), cleanLink('http://a.co')]).toEqual(['https://example.com/a', '', 'http://a.co/']);
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'https://user:pw@example.com', 'nonsense', 'https://', 'file:///etc/passwd']) expect(cleanLink(bad), bad).toBeNull();
  });
  it('marks links to your own forms and booking pages for each network, and leaves others alone', () => {
    const p = P({ text: 'Book now', link: FORM });
    expect(linkFor(p, 'facebook', forms)).toBe(`${FORM}?from=post-abc123-facebook`);
    expect(linkFor({ ...p, link: FORM.replace('/f/', '/b/') }, 'x', forms)).toContain('?from=post-abc123-x');
    expect(linkFor({ ...p, link: 'https://example.com/' }, 'x', forms)).toBe('https://example.com/');
    expect(linkFor({ ...p, link: 'https://evil.example/f/0190aaaa-0000-7000-8000-000000000001' }, 'x', forms)).not.toContain('from=');
    expect(textFor(p, 'facebook', forms)).toBe(`Book now\n\n${FORM}?from=post-abc123-facebook`);
    expect(textFor({ ...p, text: `Book at ${FORM} today` }, 'facebook', forms)).toBe(`Book at ${FORM}?from=post-abc123-facebook today`);
    // What the relay will accept and count.
    for (const n of NETS) { const t = tagFor({ tag: 'x'.repeat(60) }, n.id); expect(cleanFrom(`link:${t}`)).toBe(`link:${t}`); expect(tagOf(t)).toBe(t); }
  });
  it('counts what each post brought in, and nobody else’s', () => {
    const p = P({ nets: ['facebook', 'x'], link: FORM });
    const visits = [{ form: 'f', day: '2027-01-04', from: { 'link:post-abc123-facebook': 5, 'link:post-abc123-x': 2, 'link:post-zzz-x': 9, direct: 4 } }, { form: 'f', day: '2027-01-05', from: { 'link:post-abc123-x': 1 } }];
    const e = [{ from: 'link:post-abc123-x', status: 'new' }, { from: 'link:post-abc123-x', status: 'spam' }, { from: 'direct', status: 'new' }, { status: 'new' }] as any;
    expect(results(p, visits, e)).toEqual({ opened: 8, enquiries: 1 });
    expect(results({ ...p, tag: '' }, visits, e)).toEqual({ opened: 0, enquiries: 0 });
  });
});

describe('when it’s due', () => {
  const now = '2027-01-04T09:30', s = (o: Partial<SocialPost>) => stageOf(P({ nets: ['x'], ...o }), now);
  it('goes by the day and the time, until it’s up everywhere', () => {
    expect([s({}), s({ day: '2027-01-05' }), s({ day: '2027-01-04' }), s({ day: '2027-01-04', time: '09:30' }), s({ day: '2027-01-04', time: '09:29' }), s({ day: '2027-01-03' })]).toEqual(['idea', 'coming', 'today', 'today', 'late', 'late']);
    const done = { x: { at: '', by: '', text: '' } };
    expect([s({ day: '2027-01-03', posted: done }), s({ day: '2027-01-03', nets: ['x', 'facebook'], posted: done })]).toEqual(['posted', 'late']);
    expect(isDue(P({ day: '2027-01-03', nets: [] }), now)).toBe(true);
  });
  it('shows in what needs attention', () => {
    const r = { quotes: [], invoices: [], contacts: [], orders: [], jobs: [], repeats: [], ledger: [], stock: [], tickets: [], boards: [], team: [], leave: [], work: [], pattern: { workDays: [1], bankHolidays: new Set(), hoursPerDay: 7 } } as any;
    const at = new Date('2027-01-04T09:30:00').getTime(), posts = [P({ nets: ['x'], text: 'Sale on', day: '2027-01-04', time: '09:00' }), P({ nets: ['x'], day: '2027-01-09' })];
    expect(briefing({ ...r, posts }, '2027-01-04', false, at).filter((x) => x.area === 'social').map((x) => [x.level, x.what])).toEqual([['now', 'A social post should have gone out']]);
    expect(briefing(r, '2027-01-04', false, at).filter((x) => x.area === 'social')).toEqual([]);
  });
  it('lays out a month from a Monday', () => {
    const d = monthDays('2027-02'); expect([d.length, d[0], d[41]]).toEqual([42, '2027-02-01', '2027-03-14']);
    expect(monthDays('2027-08')[0]).toBe('2027-07-26'); expect(monthDays('2027-03')).toContain('2027-03-28'); expect(new Set(monthDays('2027-10')).size).toBe(42);
    expect([moveMonth('2027-01', -1), moveMonth('2027-12', 1)]).toEqual(['2026-12', '2028-01']);
  });
});

describe('from draft to posted', () => {
  beforeEach(async () => { for (const t of db.tables) await t.clear(); });
  const get = async (id: string) => (await db.socialPosts.get(id))!;
  it('can’t be ready until it fits, and changing the words means checking again', async () => {
    const p = await savePost(P({ nets: ['x', 'instagram'], text: 'Hello', link: 'example.com' }));
    expect(p.link).toBe('https://example.com/');
    await expect(setReady(p.id, true, 'Bob')).rejects.toThrow(/Instagram needs a picture/);
    await addPic(p.id, JPG); await setReady(p.id, true, 'Bob');
    expect(await get(p.id)).toMatchObject({ ready: true, readyBy: 'Bob' });
    await savePost({ ...(await get(p.id)), day: '2027-01-09' }); expect((await get(p.id)).ready).toBe(true);
    await savePost({ ...(await get(p.id)), text: 'Hello!' }); expect(await get(p.id)).toMatchObject({ ready: false }); expect((await get(p.id)).readyBy).toBeUndefined();
    // An old copy of the screen can't mark it ready either.
    await savePost({ ...p, ready: true }); expect((await get(p.id)).ready).toBe(false);
    expect(notReady(P(), [], [])).toEqual(['Choose where it’s going.']);
  });
  it('keeps what was said where it’s been posted, whatever happens to the words after', async () => {
    const p = await savePost(P({ nets: ['x', 'facebook'], text: 'First' }));
    await markPosted(p.id, 'x', 'Ann', 'x.com/oak/status/1'); await markPosted(p.id, 'x', 'Bob');
    await expect(markPosted(p.id, 'tiktok', 'Ann')).rejects.toThrow(/isn’t going on TikTok/);
    await expect(markPosted(p.id, 'facebook', 'Ann', 'javascript:alert(1)')).rejects.toThrow(/address/);
    await savePost({ ...p, text: 'Second', nets: ['facebook'], posted: {} });
    const now = await get(p.id);
    expect(now.posted.x).toMatchObject({ by: 'Ann', text: 'First', url: 'https://x.com/oak/status/1' }); expect([...now.nets].sort()).toEqual(['facebook', 'x']);
    await undoPosted(p.id, 'x'); expect((await get(p.id)).posted).toEqual({});
  });
  it('four pictures at most, and only pictures', async () => {
    const p = await savePost(P());
    for (let i = 0; i < 4; i++) await addPic(p.id, JPG);
    await expect(addPic(p.id, JPG)).rejects.toThrow(/4 pictures/);
    for (const bad of ['data:text/html;base64,AAAA', 'data:image/svg+xml;base64,AAAA', 'https://x.com/a.jpg', `data:image/jpeg;base64,AA"onload=`]) await expect(addPic('other', bad)).rejects.toThrow(/couldn’t be used/);
  });
  it('using it again is a new post with its own pictures and its own name in links', async () => {
    const p = await savePost(P({ nets: ['x'], text: 'Hi', own: { x: 'Hi X' }, day: '2027-01-04', tag: 'post-old' })); await addPic(p.id, JPG); await markPosted(p.id, 'x', 'Ann');
    const c = await useAgain(p.id, 'Bob');
    expect(c).toMatchObject({ text: 'Hi', own: { x: 'Hi X' }, day: '', posted: {}, ready: false, by: 'Bob' }); expect(c.tag).not.toBe('post-old');
    await deletePost(p.id); expect([(await picsOf(p.id)).length, (await picsOf(c.id)).length]).toEqual([0, 1]);
  });
  it('checks what’s saved', () => {
    expect(problem(P({ link: 'javascript:1' }))).toMatch(/link/); expect(problem(P({ time: '09:00' }))).toMatch(/day/); expect(problem(P({ text: 'a'.repeat(5001) }))).toMatch(/too long/); expect(problem(P())).toBeNull();
  });
});
