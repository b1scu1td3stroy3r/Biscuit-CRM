// packages/storage/src/courseFiles.ts
//
// Pictures and files in lessons (docs/courses-for-customers.md), as Biscuit
// keeps them, and getting them to the members' area. Each one's name is the
// fingerprint of what's in it, so nobody can swap one without it showing. They're
// kept in pieces, because team sync carries records of about 2 MB at most.

import { db } from './db';
import { fileName, kindOf, KINDS, toBase64 } from './documents';
import { ask, MembersError, type MembersSettings } from './memberClient';
import { fileId, filesIn, isJpeg, MAX_COURSE_FILE, type CustomerCourse, type LessonFile } from './memberCourse';
import { PORTAL_ID } from './portalKeys';

/** One piece. `id` is `<file>.<piece>`. */
export interface CourseFilePart { id: string; file: string; part: number; parts: number; data: string; at: string }
const PIECE = 1_200_000;
const from64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function keep(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const id = await fileId(bytes), parts = Math.ceil(bytes.length / PIECE), at = new Date().toISOString();
  await db.transaction('rw', db.courseFiles, async () => { for (let i = 0; i < parts; i++) await db.courseFiles.put({ id: `${id}.${i}`, file: id, part: i, parts, data: toBase64(bytes.subarray(i * PIECE, (i + 1) * PIECE)), at }); });
  return id;
}
/** A file for customers to download. What's in it has to be what its name says. */
export async function addCourseFile(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<LessonFile> {
  if (!bytes.length) throw new Error('That file’s empty.');
  if (bytes.length > MAX_COURSE_FILE) throw new Error('A file can be up to 5 MB. For something bigger, such as a video, put it somewhere else and add a link.');
  const kind = kindOf(bytes, name);
  if (!kind) throw new Error(`That kind of file can’t go in a lesson, or it isn’t what its name says. You can use ${[...new Set(Object.values(KINDS).map((k) => k.ext.toUpperCase()))].join(', ')}.`);
  return { id: await keep(bytes), name: `${fileName(name) || 'file'}.${KINDS[kind].ext}`, size: bytes.length };
}
/** A picture that's been drawn again as a JPEG, so where and when it was taken aren't in it. */
export async function addCoursePic(data: string): Promise<string> {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(data), bytes = m && from64(m[1]);
  if (!bytes || !isJpeg(bytes) || bytes.length > MAX_COURSE_FILE) throw new Error('That picture couldn’t be used. Try another.');
  return keep(bytes);
}
/** One that's here, whole. Null if it hasn't all come through team sync yet, or has been changed on the way. */
export async function courseFile(id: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const rows = (await db.courseFiles.where('file').equals(id).toArray()).sort((a, b) => a.part - b.part);
  if (!rows.length || rows.length !== rows[0].parts) return null;
  try {
    const parts = rows.map((r) => from64(r.data)), out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return (await fileId(out)) === id ? out : null;
  } catch { return null; }
}
export const picData = async (id: string): Promise<string | null> => { const b = await courseFile(id); return b && isJpeg(b) ? `data:image/jpeg;base64,${toBase64(b)}` : null; };
/** Ones no course uses. A day old at least: a colleague's can arrive before the course it's for. */
export async function tidyCourseFiles(now = Date.now()): Promise<void> {
  const used = new Set((await db.customerCourses.toArray()).flatMap((c) => [...filesIn(c), ...(c.live ? filesIn(c.live.course) : [])])), old = new Date(now - 86_400_000).toISOString();
  await db.courseFiles.bulkDelete((await db.courseFiles.filter((f) => !used.has(f.file) && f.at < old).primaryKeys()) as string[]);
}

const there = async (s: MembersSettings, course: string, fetchImpl: typeof fetch): Promise<string[]> => {
  try { const { files } = await ask(s, 'GET', `courses/${course}/files`, undefined, fetchImpl); return Array.isArray(files) ? files.filter((f: unknown) => PORTAL_ID.test(String(f))) : []; }
  catch (e) { throw e instanceof MembersError && e.gone ? new Error('Your members’ area is an older version without pictures and files. Deploy it again, then publish.') : e; }
};
/** Puts what a course needs where its pages can reach it. The course goes up after this, so nobody sees one with bits missing. */
export async function sendCourseFiles(s: MembersSettings, id: string, course: CustomerCourse, fetchImpl: typeof fetch): Promise<void> {
  const need = filesIn(course);
  if (!need.length) return;
  const have = await there(s, id, fetchImpl);
  for (const f of need) {
    if (have.includes(f)) continue;
    const bytes = await courseFile(f);
    if (!bytes) throw new Error('One of its pictures or files hasn’t reached this computer yet. Wait for team sync, then publish.');
    await ask(s, 'PUT', `courses/${id}/files/${f}`, bytes, fetchImpl);
  }
}
/** Takes away what the published course no longer uses. */
export async function dropCourseFiles(s: MembersSettings, id: string, course: CustomerCourse, fetchImpl: typeof fetch): Promise<void> {
  const need = filesIn(course);
  for (const f of await there(s, id, fetchImpl)) if (!need.includes(f)) await ask(s, 'DELETE', `courses/${id}/files/${f}`, undefined, fetchImpl);
}
export const missingFiles = async (s: MembersSettings, id: string, course: CustomerCourse, fetchImpl: typeof fetch): Promise<boolean> => { const need = filesIn(course); if (!need.length) return false; const have = await there(s, id, fetchImpl); return need.some((f) => !have.includes(f)); };
