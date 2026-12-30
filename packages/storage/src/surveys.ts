// packages/storage/src/surveys.ts
//
// Customer surveys: a score out of five and a few questions, asked by a link
// that belongs to one customer. What a survey is, how answers are checked and
// the page people see. Used by the relay, which serves the page, and by Biscuit
// for the preview, so it's kept free of the database.

import { hmacHex, timingSafeEqualStr } from './edgeWorkerRelay';
import { esc, FORM_ID, line, long, shell } from './webForms';

export interface SurveyQuestion { key: string; label: string; type: 'long' | 'choice'; options?: string[] }
/** What the relay holds, and anyone with a link can see. */
export interface PublicSurvey {
  title: string;
  intro: string;
  /** Asked with a score from 1 to 5. */
  question: string;
  low: string;
  high: string;
  questions: SurveyQuestion[];
  thanks: string;
  business: string;
  privacyUrl: string;
  colour: string;
  /** Asked of staff: one link for everybody, and nothing kept about who answered or when. */
  staff?: true;
}
export interface Survey extends PublicSurvey {
  id: string;
  /** The email that goes with the link. */
  subject: string;
  message: string;
  publishedAt?: string;
  createdAt: string;
  updatedAt: string;
}
export interface SurveyAnswer { key: string; label: string; value: string }
/** What the relay passes back to Biscuit. */
export interface SurveyReply { survey: string; invite: string; score: number; answers: SurveyAnswer[] }

/** The same for staff. The ID is made up for each answer, and points at nobody. */
export interface StaffReply { staff: string; id: string; score: number; answers: SurveyAnswer[] }

export const MAX_QUESTIONS = 6;
/** How long a link works. */
export const LINK_DAYS = 60;
const DAY_MS = 86_400_000;

/** A survey fit to publish, or why it isn't. The relay runs this on whatever it's sent. */
export function cleanSurvey(raw: unknown): { survey: PublicSurvey; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const questions = (Array.isArray(r.questions) ? r.questions : []).slice(0, MAX_QUESTIONS).map((q: any): SurveyQuestion => {
    const choice = q?.type === 'choice';
    return { key: line(q?.key, 24), label: line(q?.label, 160), type: choice ? 'choice' : 'long', ...(choice ? { options: [...new Set((Array.isArray(q?.options) ? q.options : []).slice(0, 12).map((o: unknown) => line(o, 80)).filter(Boolean))] as string[] } : {}) };
  });
  const survey: PublicSurvey = {
    title: line(r.title, 120), intro: long(r.intro, 800), question: line(r.question, 160), low: line(r.low, 40), high: line(r.high, 40), questions,
    thanks: long(r.thanks, 500) || 'Thanks for telling us.', business: line(r.business, 120), privacyUrl: line(r.privacyUrl, 300), colour: /^#[0-9a-f]{6}$/i.test(String(r.colour)) ? String(r.colour) : '#1f2937',
    ...(r.staff === true ? { staff: true as const } : {}),
  };
  const problems: string[] = [];
  if (!survey.title) problems.push('Give the survey a heading.');
  if (!survey.question) problems.push('Write the question they give a score to.');
  if (!survey.business) problems.push('Add your business name, so people know who’s asking.');
  if (survey.privacyUrl) {
    let ok = false;
    try { const u = new URL(survey.privacyUrl); ok = u.protocol === 'https:' && !u.username; } catch {}
    if (!ok) problems.push('The privacy notice link must start with https://');
  }
  if (new Set(questions.map((q) => q.key)).size !== questions.length || questions.some((q) => !/^[a-z0-9]{1,24}$/.test(q.key))) problems.push('Two questions have been given the same code. Remove one and add it again.');
  questions.forEach((q, i) => {
    if (!q.label) problems.push(`Question ${i + 2} is empty.`);
    if (q.type === 'choice' && (q.options?.length || 0) < 2) problems.push(`“${q.label || `Question ${i + 2}`}” needs at least two choices.`);
  });
  return { survey, problems };
}

/** Checks what someone sent. Only the score is needed. */
export function checkReply(s: Pick<PublicSurvey, 'questions'>, get: (key: string) => string | null): { score: number; answers: SurveyAnswer[] } | null {
  const score = Number(get('score'));
  if (![1, 2, 3, 4, 5].includes(score)) return null;
  const answers: SurveyAnswer[] = [];
  for (const q of s.questions) {
    const raw = get(`q_${q.key}`) || '', value = q.type === 'long' ? long(raw, 2000) : line(raw);
    if (value && (q.type === 'long' || q.options?.includes(value))) answers.push({ key: q.key, label: q.label, value });
  }
  return { score, answers };
}

// ---------------------------------------------------------------- links

const seal = (key: string, survey: string, invite: string) => hmacHex(key, `survey|${survey}|${invite}`);
/** The last part of a customer's link. It names no one: only Biscuit knows whose it is. */
export const inviteRef = async (key: string, survey: string, invite: string) => `${invite}.${await seal(key, survey, invite)}`;
/** The invitation a link is for, if Biscuit made it and it's still in time. The ID says when it was made. */
export async function openRef(key: string, survey: string, ref: string, now: number): Promise<string | null> {
  const m = ref.match(/^([0-9a-f-]{36})\.([0-9a-f]{64})$/);
  if (!m || !FORM_ID.test(survey) || !FORM_ID.test(m[1]) || !timingSafeEqualStr(m[2], await seal(key, survey, m[1]))) return null;
  return now - parseInt(m[1].replace('-', '').slice(0, 12), 16) <= LINK_DAYS * DAY_MS ? m[1] : null;
}

// ---------------------------------------------------------------- the page

/** The whole page, without any script. */
export function renderSurvey(s: PublicSurvey, o: { error?: boolean; values?: Record<string, string> } = {}): string {
  const v = o.values || {};
  const scores = [1, 2, 3, 4, 5].map((n) => `<label class="s"><input type="radio" name="score" value="${n}" required${v.score === String(n) ? ' checked' : ''}><span>${n}${n === 1 && s.low ? `<small>${esc(s.low)}</small>` : n === 5 && s.high ? `<small>${esc(s.high)}</small>` : ''}</span></label>`).join('');
  const rest = s.questions.map((q) => {
    const id = `q_${q.key}`, was = v[id] || '';
    return `<label for="${id}">${esc(q.label)} <span class="o">(optional)</span></label>${q.type === 'long' ? `<textarea id="${id}" name="${id}" rows="4" maxlength="2000">${esc(was)}</textarea>` : `<select id="${id}" name="${id}"><option value="">Choose…</option>${(q.options || []).map((x) => `<option${x === was ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`}`;
  }).join('');
  const css = '<style>fieldset{border:0;padding:0;margin:1rem 0 0}legend{font-weight:600;padding:0}.r{display:flex;gap:.5rem;margin-top:.5rem}.s{flex:1;margin:0;text-align:center;font-weight:700}.s input{width:1.35rem;height:1.35rem;margin:0 auto .2rem;display:block}.s small{margin:0;font-weight:400;line-height:1.2}</style>';
  const nobody = s.staff ? '<p class="n">This doesn’t ask who you are, or keep a record of who answered. People may still know you by what you write, so leave out names and anything only you would say.</p>' : '';
  const intro = s.intro ? `<p>${esc(s.intro).replace(/\n/g, '<br>')}</p>` : '';
  return shell(`${s.title} | ${s.business}`, s.colour, false, `${css}<h1>${esc(s.title)}</h1>${intro}${nobody}<div class="card">${o.error ? '<p class="n" role="alert">Choose a score from 1 to 5.</p>' : ''}<form method="post"><fieldset><legend>${esc(s.question)}</legend><div class="r">${scores}</div></fieldset>${rest}<button type="submit">Send</button><small>${s.staff ? `${esc(s.business)} won’t be told who sent this.` : `${esc(s.business)} will see that these answers are yours.`}${s.privacyUrl ? ` <a href="${esc(s.privacyUrl)}" target="_blank" rel="noopener noreferrer">Privacy notice</a>` : ''}</small></form></div>`).replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="robots" content="noindex">');
}
