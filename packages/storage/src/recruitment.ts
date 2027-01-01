// packages/storage/src/recruitment.ts
//
// Vacancies and the people who apply. Rules only; saving is in
// recruitmentStore.ts.
//
// Applications are some of the most personal records a business holds, so they
// stay on the computer the vacancy was made on, are never shared by team sync,
// and are deleted when their time is up.

import { inUK, country, here } from './country';
import { newRecordId } from './contract/ids';
import { ukDate } from './invoicing';
import { occurrence } from './recurring';
import { Answer, cleanForm, FormField, line, long, PublicForm } from './webForms';

export type Stage = 'new' | 'shortlist' | 'interview' | 'offer' | 'hired' | 'no' | 'withdrew';
export const STAGES: Record<Stage, string> = { new: 'New', shortlist: 'Shortlisted', interview: 'Interview', offer: 'Offered', hired: 'Hired', no: 'Not this time', withdrew: 'Withdrew' };
export const DECIDED: Stage[] = ['hired', 'no', 'withdrew'];

export interface Criterion { id: string; label: string }
export interface Vacancy {
  /** Also the ID of its page on the relay. */
  id: string;
  title: string;
  about: string;
  place: string;
  hours: string;
  pay: string;
  /** The last day to apply. */
  closes?: string;
  /** Extra questions for applicants. */
  questions: FormField[];
  /** What everybody is scored on, for the business only. */
  criteria: Criterion[];
  /** Months to keep an application after it's decided. */
  keepMonths: number;
  business: string;
  privacyUrl: string;
  status: 'open' | 'closed';
  closedAt?: string;
  url?: string;
  /** How many applications have been deleted. Nothing about who they were. */
  deleted?: number;
  createdAt: string;
  updatedAt: string;
}
export interface Interview { id: string; date: string; time: string; where: string; who: string }
export interface Applicant {
  id: string;
  vacancyId: string;
  name: string;
  email: string;
  phone: string;
  answers: Answer[];
  /** A CV: a picture or PDF as a data address. */
  file?: { name: string; data: string };
  receivedAt: string;
  stage: Stage;
  /** When it last changed stage. */
  stageAt: string;
  interviews: Interview[];
  /** Out of 3, by who scored it and then what for. */
  scores: Record<string, Record<string, number>>;
  notes: { by: string; at: string; text: string }[];
  /** They've agreed to be kept until this day, for other jobs. */
  keepUntil?: string;
  /** There's a claim or a complaint, so it mustn't be deleted yet. */
  hold?: boolean;
  employeeId?: number;
  updatedAt: string;
}

/**
 * Six months to bring a tribunal claim (since 1 October 2026), and up to 12 weeks
 * more of early conciliation through Acas. A starting point: each business decides.
 */
export const KEEP_MONTHS = 11;
/** An application nobody ever decided on doesn't stay for good. */
const FORGOTTEN_MONTHS = 24;

export const newVacancy = (business: string, now = new Date().toISOString()): Vacancy => ({ id: newRecordId(), title: '', about: '', place: '', hours: '', pay: '', questions: [], criteria: [], keepMonths: KEEP_MONTHS, business, privacyUrl: '', status: 'open', createdAt: now, updatedAt: now });

/** Every application answers this, which is how one is told from an ordinary enquiry. */
export const APPLICATION = 'application';
export const isApplication = (answers: unknown) => Array.isArray(answers) && answers.some((a: any) => a?.key === APPLICATION);

/** The page people apply on. */
export function advert(v: Vacancy): PublicForm {
  return {
    title: v.title.trim(),
    intro: `${v.about.trim()}\n\nWe keep applications for up to ${v.keepMonths} months after a decision, then delete them.`,
    points: [v.place && `Where: ${v.place}`, v.hours && `Hours: ${v.hours}`, v.pay && `Pay: ${v.pay}`, v.closes && `Apply by ${ukDate(v.closes)}`].filter(Boolean) as string[],
    fields: [
      { key: 'name', label: 'Your name', type: 'text', required: true }, { key: 'email', label: 'Email', type: 'email', required: true }, { key: 'phone', label: 'Phone', type: 'phone', required: false },
      { key: APPLICATION, label: 'Tell us about your experience, and why you’d like this job. You can paste your CV here.', type: 'long', required: true },
      ...v.questions,
    ],
    button: 'Send my application', thanks: 'Thank you for applying. We’ve got your application, and we’ll be in touch.', business: v.business.trim(), privacyUrl: v.privacyUrl.trim(), marketing: '', colour: '#1f2937',
  };
}

// Asking about these before offering a job, or choosing by them, can be unlawful (Equality Act 2010). A nudge, not a full check.
const RISKY: [RegExp, string][] = [
  [/\b(health(?!\s*(and|&)\s*safety)|medical|illness|sick(ness)?( days| leave)?|disab\w*|medication)\b/i, 'health or disability'],
  [/\b(how old|your age|date of birth|d\.?o\.?b\.?|year of birth|(too|very|quite|rather|a bit) (old|young)|elderly|retire(d|s|ment)?|pensioners?|aged? \d{2}|\d{2}[- ]?(years?|yrs?)[- ]old|in (his|her|their) (early |mid[- ]|late )?(\d0s|twenties|thirties|forties|fifties|sixties|seventies))\b/i, 'age'],
  [/\b(married|marital|pregnan\w*|(have|having|got|any|your) (any )?(kids|children)|start a family)\b/i, 'family or pregnancy'],
  [/\b(religio\w*|faith|ethnic\w*|nationality|where are you from|sexual\w*|gender)\b/i, 'religion, race, nationality, sex or sexuality'],
];
export const riskyWords = (text: string) => RISKY.filter(([r]) => r.test(text)).map(([, what]) => what);

export function vacancyProblem(v: Vacancy, today?: string): string | null {
  if (!v.title.trim()) return 'Give the job a title.';
  if (!Number.isInteger(v.keepMonths) || v.keepMonths < 1 || v.keepMonths > 24) return 'Say how many months to keep applications, from 1 to 24.';
  if (v.about.length > 1200) return 'Shorten the description to 1,200 letters, or the page will cut it off.';
  if (v.closes && today && v.status === 'open' && v.closes < today) return 'The last day to apply has passed.';
  if (v.criteria.some((c) => !c.label.trim())) return 'One of the things you’re scoring is empty.';
  return null;
}
export function advertProblem(v: Vacancy, today: string): string | null {
  const wrong = vacancyProblem(v, today);
  if (wrong) return wrong;
  if (!v.about.trim()) return 'Describe the job first.';
  return cleanForm(advert(v)).problems[0] ?? null;
}

const addMonths = (iso: string, n: number) => occurrence({ start: iso.slice(0, 10), every: n, unit: 'month' }, 1);
/** The day it's deleted, or null while there's a hold. */
export function deleteOn(a: Applicant, v: Vacancy | undefined): string | null {
  if (a.hold) return null;
  const months = v?.keepMonths ?? KEEP_MONTHS;
  const later = (x: string, y?: string) => (y && y > x ? y : x);
  const day = DECIDED.includes(a.stage) ? addMonths(a.stageAt, months) : v?.status === 'closed' ? addMonths(later(a.receivedAt, v.closedAt), months) : addMonths(a.receivedAt, FORGOTTEN_MONTHS);
  return later(day, a.keepUntil);
}

export interface Score { got: number; outOf: number; by: number }
/** The average of everyone who scored it. Only counts what's still being scored. */
export function score(a: Applicant, v: Pick<Vacancy, 'criteria'>): Score | null {
  const each = Object.values(a.scores).map((s) => v.criteria.map((c) => s[c.id]).filter((n) => n != null)).filter((s) => s.length === v.criteria.length && s.length);
  if (!each.length) return null;
  return { got: Math.round((each.reduce((t, s) => t + s.reduce((x, n) => x + n, 0), 0) / each.length) * 10) / 10, outOf: v.criteria.length * 3, by: each.length };
}

const ORDER: Stage[] = ['offer', 'interview', 'shortlist', 'new', 'hired', 'withdrew', 'no'];
export const inOrder = (as: Applicant[], v: Pick<Vacancy, 'criteria'>) => [...as].sort((a, b) => ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage) || (score(b, v)?.got ?? -1) - (score(a, v)?.got ?? -1) || a.receivedAt.localeCompare(b.receivedAt));

export type Letter = 'interview' | 'no' | 'offer' | 'keep';
export const LETTERS: Record<Letter, string> = { interview: 'Invite to an interview', no: 'Not this time', offer: 'Offer them the job', keep: 'Ask to keep their details' };
/** Something to start from. Nothing goes until a person has read it and pressed send. */
export function letter(kind: Letter, a: Applicant, v: Vacancy, by: string): { subject: string; text: string } {
  const i = a.interviews.at(-1), first = a.name.split(/\s+/)[0], end = ['', 'Kind regards,', by, v.business].filter((x, n) => !n || x).join('\n');
  const body: Record<Letter, string> = {
    interview: `Thank you for applying for the job of ${v.title}. We’d like to meet you.\n\n${i ? `When: ${ukDate(i.date)} at ${i.time}\nWhere: ${i.where || '…'}${i.who ? `\nYou’ll meet: ${i.who}` : ''}` : 'When: …\nWhere: …'}\n\nPlease reply to let us know if you can come. If you need anything changed so you can take part, such as the time, the place or how we do it, just say.`,
    no: `Thank you for applying for the job of ${v.title}, and for the time you put into it. We’ve decided not to take your application further this time.\n\nIf you’d like to know why, reply and we’ll tell you.`,
    offer: `We’d like to offer you the job of ${v.title}.\n\nWe’ll send the full terms for you to read before you decide. The offer depends on us seeing proof that you can work in ${inUK() ? 'the UK' : country() === 'XX' ? 'this country' : here().name} before you start.\n\nPlease reply to let us know what you think.`,
    keep: `Thank you for applying for the job of ${v.title}. We don’t have the right job for you now, but we’d like to keep your details for 12 months in case one comes up.\n\nIs that all right? If you don’t reply, or you say no, we’ll delete them as planned. You can change your mind at any time.`,
  };
  return { subject: `${v.title} at ${v.business}`, text: `Hello ${first},\n\n${body[kind]}\n${end}` };
}

/** Everything held about someone, to give them if they ask. */
export function everythingAbout(a: Applicant, v: Vacancy | undefined): string {
  return [
    `Application for ${v?.title ?? 'a job'}${v ? ` at ${v.business}` : ''}`, `Name: ${a.name}`, `Email: ${a.email}`, `Phone: ${a.phone}`, `Received: ${ukDate(a.receivedAt.slice(0, 10))}`, `Stage: ${STAGES[a.stage]}, since ${ukDate(a.stageAt.slice(0, 10))}`, '',
    ...a.answers.filter((x) => !['name', 'email', 'phone'].includes(x.key)).flatMap((x) => [x.label, x.value, '']),
    ...a.interviews.map((i) => `Interview: ${ukDate(i.date)} at ${i.time}, ${i.where}${i.who ? `, with ${i.who}` : ''}`),
    ...Object.entries(a.scores).map(([who, s]) => `Scores from ${who}: ${(v?.criteria ?? []).filter((c) => s[c.id] != null).map((c) => `${c.label} ${s[c.id]} of 3`).join('; ')}`),
    ...a.notes.map((n) => `Note, ${n.by}, ${ukDate(n.at.slice(0, 10))}: ${n.text}`),
    ...(a.file ? [`File held: ${a.file.name}`] : []),
  ].join('\n');
}

/** What came from the page, checked again here because the relay is outside Biscuit. Null if it can't be used. */
export function readApplication(raw: any): { answers: Answer[]; name: string; email: string; phone: string } | null {
  if (!isApplication(raw?.answers)) return null;
  const answers: Answer[] = raw.answers.slice(0, 20).filter((a: any) => a && typeof a === 'object' && /^[a-z0-9]{1,24}$/.test(String(a.key))).map((a: any) => ({ key: String(a.key), label: line(a.label, 200), value: long(a.value) })).filter((a: Answer) => a.value);
  const get = (k: string) => line(answers.find((a) => a.key === k)?.value ?? '');
  return get('name') ? { answers, name: get('name'), email: get('email'), phone: get('phone') } : null;
}
