// packages/storage/src/recruitmentStore.ts
//
// Saving vacancies and applications, putting a vacancy's page on the business's
// own relay, and deleting applications when their time is up.
// Neither table is in team sync (teamSync.ts), on purpose.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { receiptKind } from './expenses';
import { startChecklist } from './peopleOpsStore';
import type { RelayEvent } from './edgeWorkerRelay';
import { loadRelaySettings } from './relayClient';
import { cleanForm } from './webForms';
import { askRelay, relayBase } from './webFormStore';
import { isSample } from './workspace';
import { advert, advertProblem, Applicant, DECIDED, deleteOn, Interview, readApplication, Stage, STAGES, Vacancy, vacancyProblem } from './recruitment';

const now = () => new Date().toISOString();
const localDay = () => new Date().toLocaleDateString('sv-SE');

export async function saveVacancy(v: Vacancy): Promise<Vacancy> {
  const problem = vacancyProblem(v);
  if (problem) throw new Error(problem);
  const row = { ...v, title: v.title.trim(), updatedAt: now() };
  await db.vacancies.put(row);
  return row;
}

/** Puts the page live, or updates it. */
export async function publishVacancy(id: string, today: string, fetchImpl: typeof fetch = fetch): Promise<Vacancy> {
  const v = await db.vacancies.get(id);
  if (!v) throw new Error('That vacancy no longer exists.');
  if (v.status !== 'open') throw new Error('It’s closed. Open it again first.');
  const problem = advertProblem(v, today);
  if (problem) throw new Error(problem);
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect your relay first, under Marketing → Website forms.');
  if (isSample()) throw new Error('This is the sample business, so nothing goes live from here.');
  await askRelay(s, `/forms/${v.id}`, { method: 'PUT', body: JSON.stringify(cleanForm(advert(v)).form) }, fetchImpl);
  const live = { ...v, url: `${relayBase(s)}/f/${v.id}`, updatedAt: now() };
  await db.vacancies.put(live);
  return live;
}

async function offTheWeb(v: Vacancy, fetchImpl: typeof fetch) {
  if (!v.url) return;
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect the relay its page is on first, so it can be taken down.');
  await askRelay(s, `/forms/${v.id}`, { method: 'DELETE' }, fetchImpl);
}
/** Takes the page down and stops taking applications. The ones already here are kept until their time is up. */
export async function closeVacancy(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const v = await db.vacancies.get(id);
  if (!v || v.status === 'closed') return;
  await offTheWeb(v, fetchImpl);
  await db.vacancies.update(id, { status: 'closed', closedAt: now(), url: undefined, updatedAt: now() });
}
export async function reopenVacancy(id: string): Promise<void> {
  await db.vacancies.update(id, { status: 'open', closedAt: undefined, closes: undefined, updatedAt: now() });
}
/** Only once nobody's application is left. */
export async function deleteVacancy(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const v = await db.vacancies.get(id);
  if (!v) return;
  if (await db.applicants.where('vacancyId').equals(id).count()) throw new Error('It still has applications. Delete those first, or let them go when their time is up.');
  await offTheWeb(v, fetchImpl);
  await db.vacancies.delete(id);
}

/**
 * Saves an application collected from the relay. False if its vacancy isn't on this
 * computer, so it's left there for the computer that has it.
 */
export async function receiveApplication(event: Pick<RelayEvent, 'id' | 'body' | 'receivedAt'>): Promise<boolean> {
  let raw: any;
  try { raw = JSON.parse(event.body); } catch { return true; }
  if (!(await db.vacancies.get(String(raw?.form)))) return false;
  const read = readApplication(raw);
  if (!read) return true;
  const at = Number.isNaN(Date.parse(event.receivedAt)) ? now() : new Date(event.receivedAt).toISOString();
  await db.transaction('rw', db.applicants, async () => {
    if (await db.applicants.get(event.id)) return;
    await db.applicants.add({ id: event.id, vacancyId: raw.form, ...read, receivedAt: at, stage: 'new', stageAt: at, interviews: [], scores: {}, notes: [], updatedAt: now() });
  });
  return true;
}

/** Someone who applied another way: by email, by post or in person. */
export async function addApplicant(vacancyId: string, p: { name: string; email: string; phone: string; about: string; file?: Applicant['file'] }): Promise<Applicant> {
  if (!p.name.trim()) throw new Error('Add their name.');
  if (p.file && !receiptKind(p.file.data)) throw new Error('Choose a photo, or a PDF under 1.5 MB.');
  const at = now();
  const a: Applicant = { id: newRecordId(), vacancyId, name: p.name.trim(), email: p.email.trim(), phone: p.phone.trim(), answers: p.about.trim() ? [{ key: 'application', label: 'Application', value: p.about.trim() }] : [], ...(p.file ? { file: p.file } : {}), receivedAt: at, stage: 'new', stageAt: at, interviews: [], scores: {}, notes: [], updatedAt: at };
  await db.applicants.add(a);
  return a;
}

const change = (id: string, make: (a: Applicant) => Partial<Applicant>) => db.transaction('rw', db.applicants, async () => {
  const a = await db.applicants.get(id);
  if (!a) throw new Error('That application has been deleted.');
  await db.applicants.put({ ...a, ...make(a), updatedAt: now() });
});
const note = (a: Applicant, by: string, text: string) => [...a.notes, { by: by || 'Someone', at: now(), text }];

export const setStage = (id: string, stage: Stage, by: string, why = '') => change(id, (a) => {
  if (a.stage === stage) return {};
  if (a.stage === 'hired') throw new Error('They’ve been hired. Their record is with your team now.');
  if (stage === 'hired') throw new Error('Use Hire, so they’re added to your team.');
  if (stage === 'no' && !why.trim()) throw new Error('Say why, for your own records. They can ask, and so can a tribunal.');
  return { stage, stageAt: now(), notes: note(a, by, `${STAGES[stage]}${why.trim() ? `: ${why.trim()}` : ''}`) };
});
export const addNote = (id: string, by: string, text: string) => change(id, (a) => { if (!text.trim()) throw new Error('Write something first.'); return { notes: note(a, by, text.trim()) }; });
export const saveScores = (id: string, by: string, scores: Record<string, number>) => change(id, (a) => {
  if (Object.values(scores).some((n) => !Number.isInteger(n) || n < 0 || n > 3)) throw new Error('Scores go from 0 to 3.');
  return { scores: { ...a.scores, [by || 'Someone']: scores } };
});
export const addInterview = (id: string, i: Omit<Interview, 'id'>, by: string) => change(id, (a) => {
  if (DECIDED.includes(a.stage)) throw new Error('This application has been decided.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.date) || !/^\d{2}:\d{2}$/.test(i.time)) throw new Error('Choose a day and a time.');
  const early = a.stage === 'new' || a.stage === 'shortlist';
  return { interviews: [...a.interviews, { ...i, id: newRecordId(), where: i.where.trim(), who: i.who.trim() }], ...(early ? { stage: 'interview' as const, stageAt: now(), notes: note(a, by, STAGES.interview) } : {}) };
});
export const removeInterview = (id: string, interviewId: string) => change(id, (a) => ({ interviews: a.interviews.filter((i) => i.id !== interviewId) }));
export const setHold = (id: string, hold: boolean, by: string) => change(id, (a) => ({ hold: hold || undefined, notes: note(a, by, hold ? 'Kept: there’s a claim or a complaint' : 'No longer being kept for a claim or a complaint') }));
export const setKeepUntil = (id: string, day: string | undefined, by: string) => change(id, (a) => ({ keepUntil: day, notes: note(a, by, day ? 'They agreed to be kept for other jobs' : 'They no longer want to be kept for other jobs') }));
export const deleteApplicant = async (id: string) => {
  await db.transaction('rw', db.applicants, db.vacancies, async () => {
    const a = await db.applicants.get(id);
    if (!a) return;
    if (a.hold) throw new Error('It’s being kept for a claim or a complaint. Take that off first.');
    const v = await db.vacancies.get(a.vacancyId);
    if (v) await db.vacancies.update(v.id, { deleted: (v.deleted ?? 0) + 1 });
    await db.applicants.delete(id);
  });
};

/** Adds them to the team and starts their new-starter checklist. Once, however often it's pressed. */
export async function hire(id: string, p: { role: string; department: string; start: string }, by: string): Promise<void> {
  if (!p.role.trim() || !p.department) throw new Error('Add their job title and department.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.start)) throw new Error('Choose the day they start.');
  await db.transaction('rw', db.applicants, db.employees, db.peopleChecklists, async () => {
    const a = await db.applicants.get(id);
    if (!a) throw new Error('That application has been deleted.');
    if (a.stage === 'hired') throw new Error('They’ve already been hired.');
    const email = a.email.toLowerCase();
    if (email && (await db.employees.toArray()).some((e) => e.status !== 'Dormant' && (e.email || '').toLowerCase() === email)) throw new Error('Someone on your team already has that email address.');
    // Their application stays private; only what a colleague needs goes on the team list, which is shared.
    const employeeId = (await db.employees.add({ name: a.name, email: a.email, role: p.role.trim(), department: p.department, tier: 'Staff', clearanceLevel: 1, status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, matrixManagerIds: [] } as any)) as number;
    await startChecklist('onboarding', (await db.employees.get(employeeId))!, p.start);
    await db.applicants.put({ ...a, stage: 'hired', stageAt: now(), employeeId, notes: note(a, by, STAGES.hired), updatedAt: now() });
  });
}

/** Deletes applications whose time is up, and takes down pages past their last day. Runs while Biscuit is open. */
export async function tidyRecruitment(today = localDay(), fetchImpl: typeof fetch = fetch): Promise<number> {
  const vacancies = await db.vacancies.toArray();
  if (!vacancies.length && !(await db.applicants.count())) return 0;
  let gone = 0;
  for (const a of await db.applicants.toArray()) {
    const day = deleteOn(a, vacancies.find((v) => v.id === a.vacancyId));
    if (day && day <= today) { await deleteApplicant(a.id); gone++; }
  }
  // If the relay can't be reached, it's tried again next time.
  for (const v of vacancies) if (v.status === 'open' && v.closes && v.closes < today) await closeVacancy(v.id, fetchImpl).catch(() => {});
  return gone;
}
