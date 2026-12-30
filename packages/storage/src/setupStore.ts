// packages/storage/src/setupStore.ts
//
// Makes a set-up file from the open company, and starts a company from one
// (setupFile.ts, docs/set-ups.md). Using one only ever adds: nothing that's
// already here is changed or taken away. Nothing goes on the web, no email's
// sent and no automation runs until somebody here switches it on.

import { STRUCTURE_KEY, saveStructure } from './approvals';
import { newAutomation } from './automation';
import { type BusinessStructure, normaliseStructure, validateStructure } from './businessStructure';
import { newRecordId } from './contract/ids';
import { addCourseFile, addCoursePic, courseFile } from './courseFiles';
import { db } from './db';
import { toBase64 } from './documents';
import { home } from './homeCurrency';
import { loadInvoiceSettings } from './invoiceSettings';
import { newPortalId } from './portalKeys';
import { fileId, filesIn, isJpeg, MAX_COURSE_FILE } from './memberCourse';
import { type Brand, cleanSetup, contents, detailsFor, MAX_SETUP, type Part, rebrand, type SetupFile, type SetupParts, toCheck, withNeeds, type Look } from './setupFile';
import { mayChangeSetup } from './sync/businessSetupSync';
import { line } from './webForms';
import { webLink } from '../../../lib/webLink';
import { goodColour } from './website';
import { detailsFromInvoices } from './websiteStore';

const NOT_YOU = 'Only the MD or a director can do this, because it includes how the business is set up.';
const allowed = async () => { if (!(await mayChangeSetup())) throw new Error(NOT_YOU); };

/** What's here that could go in one. Everything goes through cleanSetup, which decides what's kept. */
async function gather(picked: Part[], pictures: boolean): Promise<Record<string, unknown>> {
  const has = new Set(withNeeds(picked)), out: Record<string, unknown> = {};
  const courses = has.has('courses') ? await db.customerCourses.toArray() : [], pages = has.has('website') ? await db.webPages.toArray() : [];
  if (has.has('settings')) { const row = (await db.settings.get(STRUCTURE_KEY)) as any; if (row?.value) out.settings = row.value; }
  if (has.has('groups')) out.groups = await db.customerGroups.toArray();
  if (has.has('templates')) out.templates = await db.templates.toArray();
  if (has.has('actions')) { out.actions = await db.quickActions.toArray(); out.lists = await db.quickLists.toArray(); }
  if (has.has('automations')) out.automations = await db.automations.toArray();
  if (has.has('forms')) out.forms = await db.webForms.toArray();
  if (has.has('funnels')) out.funnels = await db.funnels.toArray();
  if (has.has('surveys')) out.surveys = await db.surveys.toArray();
  if (has.has('help')) { out.articles = await db.helpArticles.toArray(); out.helpSite = await db.helpSite.get('site'); }
  if (has.has('website')) { out.site = await db.website.get('site'); out.pages = pages; if (pictures) out.pics = await db.webPics.toArray(); }
  if (courses.length) {
    out.courses = courses;
    const files: { id: string; data: string }[] = [];
    for (const id of new Set(courses.flatMap((c) => filesIn(c)))) {
      const b = await courseFile(id);
      // A picture can have somebody in it, so it comes only with the others.
      if (b && (pictures || !isJpeg(b))) files.push({ id, data: toBase64(b) });
    }
    out.files = files;
  }
  return out;
}

const names = async () => new Set((await db.contacts.toArray()).map((c) => String(c.name ?? '').trim().toLowerCase()).filter(Boolean));

const companies = async () => new Set((await db.contacts.toArray()).map((c) => String(c.company ?? '').trim()).filter(Boolean));

export interface Made { file: SetupFile; text: string; look: Look[] }
/** Makes one, without saving it anywhere, with what's in it to look over first. */
export async function makeSetup(o: { name: string; about: string; picked: Part[]; pictures: boolean }): Promise<Made> {
  await allowed();
  if (!o.name.trim()) throw new Error('Give the set-up a name.');
  const from = (await loadInvoiceSettings()).company.name;
  const file = cleanSetup({ biscuitSetup: 1, id: newRecordId(), name: o.name, about: o.about, madeAt: new Date().toISOString(), from, currency: home(), parts: await gather(o.picked, o.pictures) });
  if (!contents(file.parts).length) throw new Error('There’s nothing here yet to put in one.');
  const text = JSON.stringify(file);
  if (text.length > MAX_SETUP) throw new Error('That’s too big for one set-up. Leave out the pictures or the courses.');
  return { file, text, look: toCheck(file.parts, await names(), [...await companies()].filter((c) => c.toLowerCase() !== from.trim().toLowerCase())) };
}
export const setupFileName = (s: Pick<SetupFile, 'name'>) => `${s.name.normalize('NFC').replace(/[^\p{L}\p{M}\d _-]/gu, ' ').replace(/\s+/g, ' ').trim() || 'Set-up'}.biscuit-setup.json`;

/** Reads one somebody's chosen. */
export function readSetup(text: string): SetupFile {
  if (text.length > MAX_SETUP) throw new Error('That file’s too big to be a set-up.');
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('That isn’t a set-up saved by Biscuit CRM.'); }
  const s = cleanSetup(raw);
  if (!contents(s.parts).length) throw new Error('There’s nothing in that set-up.');
  return s;
}

const USED = 'biscuit_setups_used';
interface Used { id: string; name: string; at: string; made: string }
const used = async (): Promise<Used[]> => { const v = (await db.settings.get(USED) as any)?.value; return Array.isArray(v) ? v : []; };
/** When this one was last used in this company, if it was. */
export const usedBefore = async (s: SetupFile): Promise<string | null> => (await used()).filter((u) => (s.id ? u.id === s.id : u.name === s.name && u.made === s.madeAt)).map((u) => u.at).sort().at(-1) ?? null;

/** Every ID swapped for a new one, wherever it's pointed at, so using a set-up twice can't write over the first. */
function fresh(p: SetupParts): SetupParts {
  const ids = [...p.groups, ...p.actions.filter((a) => !a.id.startsWith('starter-')), ...p.lists, ...p.automations, ...p.forms, ...p.funnels, ...p.surveys, ...p.pages, ...p.pics].map((x) => x.id);
  const to = new Map(ids.map((id) => [id, newRecordId()]));
  // Pictures are big and hold no IDs, so they aren't searched.
  const { pics, files, ...rest } = p;
  const text = JSON.stringify(rest).replace(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g, (id) => to.get(id) ?? id);
  return { ...(JSON.parse(text) as Omit<SetupParts, 'pics' | 'files'>), files, pics: pics.map((x) => ({ ...x, id: to.get(x.id)! })) };
}

/**
 * How the business is set up, with what's here kept. One of its own fields that's
 * here already by the same name is used instead, so what points at it still works.
 * Anything that wouldn't pass the checks in Business set-up is left out, and said.
 */
export function mergeSettings(now: BusinessStructure | null, add: NonNullable<SetupParts['settings']>): { next: BusinessStructure; same: Map<string, string>; left: string[] } {
  const left: string[] = [], same = new Map<string, string>(), low = (s: string) => s.trim().toLowerCase();
  let next = now ?? normaliseStructure({ ...add, sites: [], ownFields: undefined, workedOut: undefined, salesSteps: undefined, pipelines: undefined, leadScoring: undefined, tickets: undefined });
  if (now) left.push('Quote rules, kinds of order and who approves things');
  const wrong = (s: BusinessStructure) => validateStructure(s).length;
  const attempt = (what: string, patch: Partial<BusinessStructure>) => { const t = normaliseStructure({ ...next, ...patch }); if (wrong(t) > wrong(next)) { left.push(what); return false; } next = t; return true; };
  const fields = [...(next.ownFields ?? [])], sums = [...(next.workedOut ?? [])];
  for (const f of add.ownFields ?? []) {
    const twin = fields.find((x) => x.id === f.id || (x.on === f.on && low(x.label) === low(f.label)));
    if (!twin) fields.push(f);
    else if (twin.id !== f.id && twin.type === f.type && f.type !== 'choice') same.set(f.id, twin.id);
    else if (twin.id !== f.id) left.push(`Your own field “${f.label}”, because there’s a different one with that name here`);
  }
  attempt('Your own fields', { ownFields: fields });
  const point = <T,>(v: T): T => (same.size ? JSON.parse(JSON.stringify(v).replace(/\bo[a-z0-9]{10,20}\b/g, (id) => same.get(id) ?? id)) : v);
  for (const w of point(add.workedOut ?? [])) if (!sums.some((x) => x.id === w.id || (x.on === w.on && low(x.label) === low(w.label)))) sums.push(w);
  attempt('Fields that work themselves out', { workedOut: sums });
  const lines = next.pipelines ?? [];
  attempt('Pipelines', { pipelines: [...lines, ...(add.pipelines ?? []).filter((p) => !lines.some((x) => x.id === p.id || low(x.name) === low(p.name)))] });
  // One of each, so they're used only if there's nothing here.
  for (const [k, what] of [['salesSteps', 'Sales steps'], ['leadScoring', 'Lead scoring'], ['tickets', 'Ticket targets']] as const) if (add[k]) { if (next[k]) left.push(what); else attempt(what, { [k]: point(add[k]) }); }
  return { next, same, left };
}

export interface Done { added: { part: Part; n: number }[]; /** What wasn't added, because there was something here already or it didn't fit. */ left: string[]; swapped: number; look: Look[] }

export function brandProblems(b: Brand): string[] {
  const out: string[] = [];
  if (!b.name.trim()) out.push('Say what this business is called.');
  if (!goodColour(b.colour)) out.push('Choose a colour.');
  if (b.privacyUrl.trim() && (!webLink(b.privacyUrl) || !b.privacyUrl.trim().startsWith('https://'))) out.push('The privacy notice link must start with https://');
  return out;
}

/** Adds what's in a set-up to the open company, in its name. All of it, or none. */
export async function applySetup(s: SetupFile, raw: Brand): Promise<Done> {
  await allowed();
  const b: Brand = { ...raw, name: line(raw.name, 120), privacyUrl: raw.privacyUrl.trim() }, wrong = brandProblems(b);
  if (wrong.length) throw new Error(wrong[0]);
  // Again, whoever's asking: what's added is only ever what cleanSetup lets through.
  const { parts: branded, swapped } = rebrand(cleanSetup(s), b), details = await detailsFromInvoices(), left: string[] = [];
  let p = fresh(branded);

  // Files are named by what's in them. One that isn't what it says never gets in, and the lesson loses it.
  const good = new Set<string>(), files: { id: string; bytes: Uint8Array<ArrayBuffer>; name: string }[] = [];
  const called = new Map(p.courses.flatMap((c) => c.lessons.flatMap((l) => (l.files ?? []).map((f) => [f.id, f.name] as const))));
  for (const f of p.files) {
    let bytes: Uint8Array<ArrayBuffer>;
    try { bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)); } catch { continue; }
    if (bytes.length > MAX_COURSE_FILE || (await fileId(bytes)) !== f.id) continue;
    good.add(f.id); files.push({ id: f.id, bytes, name: called.get(f.id) ?? '' });
  }
  for (const f of files) {
    try { if (f.name) await addCourseFile(f.bytes, f.name); else if (isJpeg(f.bytes)) await addCoursePic(`data:image/jpeg;base64,${toBase64(f.bytes)}`); else good.delete(f.id); } catch { good.delete(f.id); }
  }
  const lost = p.files.filter((f) => !good.has(f.id)).length;
  if (lost) { left.push(`${lost} ${lost === 1 ? 'file' : 'files'} in a course, because ${lost === 1 ? 'it isn’t' : 'they aren’t'} what ${lost === 1 ? 'it says it is' : 'they say they are'}`); p = { ...p, courses: p.courses.map((c) => ({ ...c, lessons: c.lessons.map(({ pic, files: has, ...l }) => { const ok = has?.filter((f) => good.has(f.id)); return { ...l, ...(pic && good.has(pic.id) ? { pic } : {}), ...(ok?.length ? { files: ok } : {}) }; }) })) }; }

  const at = new Date().toISOString(), stamps = { createdAt: at, updatedAt: at };
  const added = await db.transaction('rw', [db.settings, db.customerGroups, db.templates, db.quickActions, db.quickLists, db.automations, db.webForms, db.funnels, db.surveys, db.helpArticles, db.helpSite, db.customerCourses, db.website, db.webPages, db.webPics], async () => {
    if (p.settings) {
      const row = (await db.settings.get(STRUCTURE_KEY)) as any, m = mergeSettings(row?.value ? normaliseStructure(row.value) : null, p.settings);
      left.push(...m.left);
      await saveStructure(m.next);
      if (m.same.size) { const { pics, files: _, ...rest } = p; p = { ...(JSON.parse(JSON.stringify(rest).replace(/\bo[a-z0-9]{10,20}\b/g, (id) => m.same.get(id) ?? id)) as Omit<SetupParts, 'pics' | 'files'>), pics, files: [] }; }
    }
    await db.customerGroups.bulkAdd(p.groups.map((g) => ({ ...g, ...stamps })));
    const had = await db.templates.toArray(), said = (t: { title: string; subject: string; body: string }) => JSON.stringify([t.title, t.subject, t.body]), known = new Set(had.map(said));
    const templates = p.templates.filter((t) => !known.has(said(t)));
    await db.templates.bulkAdd(templates);
    // Two with one shortcut would hide each other.
    const taken = new Set((await db.quickActions.toArray()).filter((a) => !a.removed && a.scope === 'team').map((a) => a.shortcut)), here = new Set((await db.quickActions.toArray()).map((a) => a.id));
    const actions = p.actions.filter((a) => !taken.has(a.shortcut) && !here.has(a.id));
    if (actions.length < p.actions.length) left.push(`${p.actions.length - actions.length} quick ${p.actions.length - actions.length === 1 ? 'action' : 'actions'}, because you have one with the same shortcut`);
    const using = new Set(actions.flatMap((a) => a.questions.map((q) => q.listId)));
    await db.quickLists.bulkAdd(p.lists.filter((l) => using.has(l.id)).map((l) => ({ ...l, updatedAt: at })));
    await db.quickActions.bulkAdd(actions.map((a) => ({ ...a, ...stamps })));
    // Off, asking before each email, and with a key of its own for its unsubscribe links.
    await db.automations.bulkAdd(p.automations.map((a) => ({ ...newAutomation(at), ...a, enabled: false, review: true })));
    await db.webForms.bulkAdd(p.forms.map((f) => ({ ...f, ...stamps })));
    await db.funnels.bulkAdd(p.funnels.map((f) => ({ ...f, ...stamps })));
    await db.surveys.bulkAdd(p.surveys.map((x) => ({ ...x, ...stamps })));
    const room = Math.max(0, 100 - (await db.helpArticles.count())), articles = p.articles.slice(0, room);
    if (articles.length < p.articles.length) left.push(`${p.articles.length - articles.length} help articles, because 100 is the most you can have`);
    await db.helpArticles.bulkAdd(articles.map((a) => ({ ...a, id: newRecordId(), ...stamps })));
    if (p.helpSite) { if (await db.helpSite.get('site')) left.push('The look of the help page'); else await db.helpSite.add({ ...p.helpSite, id: 'site', updatedAt: at }); }
    await db.customerCourses.bulkAdd(p.courses.map((c) => ({ ...c, id: newPortalId(), ...stamps })));
    let pages = 0;
    if (p.site) {
      if (await db.website.get('site') || await db.webPages.count()) left.push('The website, because there’s one here already');
      else {
        pages = p.pages.length;
        await db.website.add({ id: 'site', name: b.name, ...p.site, url: '', details: detailsFor(details, b), publishers: [], updatedAt: at });
        await db.webPages.bulkAdd(p.pages.map((x) => ({ ...x, updatedAt: at })));
        await db.webPics.bulkAdd(p.pics.map((x) => ({ ...x, at })));
      }
    }
    await db.settings.put({ key: USED, value: [...(await used()), { id: s.id, name: s.name, at, made: s.madeAt }].slice(-50), updatedAt: at } as any);
    const n = contents({ ...p, templates, actions, articles, ...(pages ? {} : { site: undefined, pages: [] }) });
    return n;
  });
  const kept = new Set(added.map((a) => a.part));
  return { added, left, swapped, look: toCheck(p).filter((l) => kept.has(l.part)) };
}
