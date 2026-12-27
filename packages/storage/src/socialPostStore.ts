// packages/storage/src/socialPostStore.ts
// Saves social posts and their pictures. The rules are in socialPosts.ts.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { tagOf } from './visits';
import { cleanLink, MAX_PICS, NetId, netOf, notReady, problem, SocialPost, textFor } from './socialPosts';

const now = () => new Date().toISOString();
/** Short and different each time. Anyone can see it in a link, so it says nothing. */
const newTag = () => tagOf(`post-${newRecordId().replace(/-/g, '').slice(-6)}`);
export const newPost = (by: string, day = ''): SocialPost => ({ id: newRecordId(), text: '', nets: [], own: {}, link: '', tag: newTag(), day, time: '', ready: false, posted: {}, note: '', by, createdAt: now(), updatedAt: now() });
export const picsOf = async (id: string) => (await db.socialPics.where('postId').equals(id).toArray()).sort((a, b) => a.at - b.at);
const forms = async () => (await db.webForms.toArray()).map((f) => ({ url: f.url }));
const words = (p: SocialPost) => JSON.stringify([p.text, p.own, p.link, [...p.nets].sort()]);

export async function savePost(p: SocialPost): Promise<SocialPost> {
  const bad = problem(p);
  if (bad) throw new Error(bad);
  return db.transaction('rw', db.socialPosts, async () => {
    const was = await db.socialPosts.get(p.id);
    // Words that have gone out stay as they were, and so does where they went.
    const nets = [...new Set([...p.nets, ...(Object.keys(was?.posted ?? {}) as NetId[])])];
    const next: SocialPost = { ...p, nets, link: cleanLink(p.link)!, posted: was?.posted ?? {}, ready: was?.ready ?? false, readyBy: was?.readyBy, updatedAt: now() };
    // Someone said yes to the old words, not these.
    if (was?.ready && words(was) !== words(next)) { next.ready = false; delete next.readyBy; }
    await db.socialPosts.put(next);
    return next;
  });
}

export async function setReady(id: string, ready: boolean, by: string): Promise<void> {
  const p = await db.socialPosts.get(id);
  if (!p) throw new Error('That post isn’t here any more.');
  const stop = ready ? notReady(p, await picsOf(id), await forms()) : [];
  if (stop.length) throw new Error(stop.join(' '));
  await db.socialPosts.update(id, { ready, readyBy: ready ? by : undefined, updatedAt: now() });
}

/** Says it's gone out, and keeps what was said. */
export async function markPosted(id: string, net: NetId, by: string, url = ''): Promise<void> {
  const link = cleanLink(url), all = await forms();
  if (link === null) throw new Error('Check the post’s address, or leave it empty.');
  await db.transaction('rw', db.socialPosts, async () => {
    const p = await db.socialPosts.get(id);
    if (!p?.nets.includes(net)) throw new Error(`This post isn’t going on ${netOf(net).name}.`);
    if (p.posted[net]) return;
    await db.socialPosts.update(id, { posted: { ...p.posted, [net]: { at: now(), by, text: textFor(p, net, all), ...(link ? { url: link } : {}) } }, updatedAt: now() });
  });
}
export const undoPosted = (id: string, net: NetId) => db.transaction('rw', db.socialPosts, async () => {
  const p = await db.socialPosts.get(id);
  if (!p?.posted[net]) return;
  const { [net]: _gone, ...posted } = p.posted;
  await db.socialPosts.update(id, { posted, updatedAt: now() });
});

export async function addPic(postId: string, data: string): Promise<void> {
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 3_000_000) throw new Error('That picture couldn’t be used. Try another.');
  await db.transaction('rw', db.socialPics, async () => {
    const had = await db.socialPics.where('postId').equals(postId).toArray();
    if (had.length >= MAX_PICS) throw new Error(`A post can have ${MAX_PICS} pictures here.`);
    await db.socialPics.add({ id: newRecordId(), postId, at: Math.max(0, ...had.map((x) => x.at)) + 1, data, alt: '' });
  });
}
export const describePic = (id: string, alt: string) => db.socialPics.update(id, { alt: alt.slice(0, 1000) });
export const removePic = (id: string) => db.socialPics.delete(id);

export const deletePost = (id: string) => db.transaction('rw', db.socialPosts, db.socialPics, async () => { await db.socialPics.where('postId').equals(id).delete(); await db.socialPosts.delete(id); });

/** A fresh copy to use another day, with its pictures and a name of its own for its links. */
export async function useAgain(id: string, by: string): Promise<SocialPost> {
  return db.transaction('rw', db.socialPosts, db.socialPics, async () => {
    const p = await db.socialPosts.get(id);
    if (!p) throw new Error('That post isn’t here any more.');
    const next: SocialPost = { ...newPost(by), text: p.text, nets: p.nets, own: p.own, link: p.link, note: p.note };
    await db.socialPosts.add(next);
    for (const x of await db.socialPics.where('postId').equals(id).toArray()) await db.socialPics.add({ ...x, id: newRecordId(), postId: next.id });
    return next;
  });
}
