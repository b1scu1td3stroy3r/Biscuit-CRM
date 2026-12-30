// packages/storage/src/webForms.ts
//
// Website enquiry forms: what a form is, how answers are checked, and the page
// a visitor sees. Used by the relay, which serves the page to anyone, and by
// Biscuit for the preview. Kept free of the database so it runs in both.
//
// Everything a visitor types is untrusted. It's checked here on the relay, and
// again in Biscuit when it's collected (webFormStore.ts).

import { Booking, cleanBooking } from './booking';
import { cleanResult, FormResult, NUMBER, RESULT, Shown } from './formResult';

export type FieldType = 'text' | 'email' | 'phone' | 'long' | 'choice' | 'number';
export interface FormField { key: string; label: string; type: FieldType; required: boolean; options?: string[] }

/** What the relay holds and anyone can see. */
export interface PublicForm {
  title: string;
  intro: string;
  /** Short reasons to get in touch, shown on the full page. */
  points: string[];
  fields: FormField[];
  button: string;
  thanks: string;
  business: string;
  privacyUrl: string;
  /** Wording of the marketing tick box. Empty for no box. */
  marketing: string;
  colour: string;
  /** Offer live chat, with the form as what people get when nobody's here (chatRelay.ts). */
  chat?: boolean;
  /** Answer chats from the business's help articles first (chatAnswers.ts). */
  answers?: boolean;
  /** Offer times to book as well (bookingRelay.ts). */
  booking?: Booking;
  /** A second version to try against this one (abTest.ts). */
  test?: FormTest;
  /** A quiz or a calculator: what they're told once they've sent it (formResult.ts). */
  result?: FormResult;
}

/** What's different in version B. */
export interface FormTest {
  /** Made when it's published. Empty until then. */
  id: string;
  title: string;
  intro: string;
  points: string[];
  button: string;
  /** Questions version B leaves out. */
  hide: string[];
}

/** The form as people who get version B see it. */
export function versionB(form: PublicForm): PublicForm {
  const { test: t, ...rest } = form;
  return t ? { ...rest, title: t.title, intro: t.intro, points: t.points, button: t.button, fields: form.fields.filter((f) => !t.hide.includes(f.key)) } : rest;
}

export interface WebForm extends PublicForm {
  id: string;
  /** For the business: never sent to the relay. */
  name: string;
  /** Lead source for people who fill it in: Website, or a campaign's code. */
  source: string;
  campaignId?: string;
  /** Where it's live, and the version that is. */
  url?: string;
  publishedAt?: string;
  createdAt: string;
  updatedAt: string;
  /** Tests that have finished, newest first (abTest.ts). */
  pastTests?: { endedAt: string; kept: 'a' | 'b'; a: { opened: number; enquiries: number }; b: { opened: number; enquiries: number }; was: { a: string; b: string } }[];
}

export interface Answer { key: string; label: string; value: string }
/** One thing said in a chat: by the visitor, or by the business. */
export interface ChatLine { id: string; from: 'them' | 'us'; name: string; text: string; at: string; /** Not a person: an answer from the help articles, or passing them on to somebody. */ auto?: 'answer' | 'handover'; /** Help articles to read. */ links?: { id: string; title: string }[] }
/** Whether somebody's needed: an automatic reply that passes them on isn't an answer. */
export const needsPerson = (lines: ChatLine[]): boolean => { const l = lines[lines.length - 1]; return !!l && (l.from === 'them' || l.auto === 'handover'); };
/** What a line says, with the articles it offered. */
export const lineText = (l: ChatLine): string => [l.text, ...(l.links || []).map((x) => `• ${x.title}`)].join('\n');
export interface Submission { form: string; answers: Answer[]; marketing: string; chat?: ChatLine[]; /** They said an automatic reply answered it. */ solved?: boolean; booking?: { start: string; end: string; where: string; link: string }; /** Where they came from (visits.ts). */ from?: string; /** Which version of the page they had, during a test (abTest.ts). */ version?: string; /** The funnel it was a page of (funnels.ts). */ funnel?: string }

export const FORM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const MAX_FIELDS = 12;
const LONG = 4000, SHORT = 200;
const EMAIL = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/;

/** Takes out control characters and the marks that make text run backwards, which can disguise what it says. */
const plain = (v: unknown) => (typeof v === 'string' ? v : '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '');
export const line = (v: unknown, max = SHORT) => plain(v).replace(/\s+/g, ' ').trim().slice(0, max);
export const long = (v: unknown, max = LONG) => plain(v).trim().slice(0, max);

export const STANDARD_FIELDS: FormField[] = [
  { key: 'name', label: 'Your name', type: 'text', required: true },
  { key: 'email', label: 'Email', type: 'email', required: true },
  { key: 'phone', label: 'Phone', type: 'phone', required: false },
  { key: 'company', label: 'Business name', type: 'text', required: false },
  { key: 'message', label: 'How can we help?', type: 'long', required: true },
];

/** Offered when adding a question. Territories (territories.ts) send the lead to whoever covers it. */
export const POSTCODE_FIELD: FormField = { key: 'postcode', label: 'Your postcode', type: 'text', required: false };

/** A form fit to publish, or why it isn't. The relay runs this on whatever it's sent. */
export function cleanForm(raw: unknown): { form: PublicForm; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const types: FieldType[] = ['text', 'email', 'phone', 'long', 'choice', 'number'];
  const fields = list(r.fields).slice(0, MAX_FIELDS).map((x: any): FormField => {
    const type = types.includes(x?.type) ? x.type : 'text';
    return { key: line(x?.key, 24), label: line(x?.label, 120), type, required: x?.required === true, ...(type === 'choice' ? { options: [...new Set(list(x?.options).slice(0, 20).map((o) => line(o, 80)).filter(Boolean))] } : {}) };
  });
  const form: PublicForm = {
    title: line(r.title, 120), intro: long(r.intro, 1500), points: list(r.points).slice(0, 6).map((p) => line(p, 160)).filter(Boolean), fields,
    button: line(r.button, 40) || 'Send', thanks: long(r.thanks, 500) || 'Thanks. We’ll be in touch soon.', business: line(r.business, 120),
    privacyUrl: line(r.privacyUrl, 300), marketing: line(r.marketing, 300), colour: /^#[0-9a-f]{6}$/i.test(String(r.colour)) ? String(r.colour) : '#1f2937',
    ...(r.chat === true ? { chat: true, ...(r.answers === true ? { answers: true } : {}) } : {}),
  };
  const problems: string[] = [];
  const meet = cleanBooking(r.booking, line);
  if (meet.booking) form.booking = meet.booking;
  problems.push(...meet.problems);
  if (!form.title) problems.push('Give the form a heading.');
  if (!form.business) problems.push('Add your business name, so people know who they’re writing to.');
  if (form.privacyUrl) {
    let ok = false;
    try { const u = new URL(form.privacyUrl); ok = u.protocol === 'https:' && !u.username; } catch {}
    if (!ok) problems.push('The privacy notice link must start with https://');
  }
  const byKey = (k: string, type: FieldType) => fields.some((f) => f.key === k && f.type === type);
  if (!fields.some((f) => f.key === 'name' && f.required)) problems.push('Ask for a name.');
  if (!byKey('email', 'email') && !byKey('phone', 'phone')) problems.push('Ask for an email address or a phone number, so you can reply.');
  if (new Set(fields.map((f) => f.key)).size !== fields.length || fields.some((f) => !/^[a-z0-9]{1,24}$/.test(f.key))) problems.push('Two questions have been given the same code. Remove one and add it again.');
  if (fields.some((f) => f.key === RESULT)) problems.push('Two questions have been given the same code. Remove one and add it again.');
  if (r.result) {
    const { result, problems: bad } = cleanResult(r.result, fields, line, long);
    if (result) form.result = result;
    problems.push(...bad);
    if (form.chat || form.booking || r.test) problems.push('A quiz or calculator can’t have live chat, bookings or a second version as well. Use another form for those.');
  }
  fields.forEach((f, i) => {
    if (!f.label) problems.push(`Question ${i + 1} is empty.`);
    if (f.type === 'choice' && (f.options?.length || 0) < 2) problems.push(`“${f.label || `Question ${i + 1}`}” needs at least two choices.`);
  });
  if (r.test && typeof r.test === 'object') {
    const t = r.test as Record<string, unknown>;
    form.test = {
      id: /^[0-9a-f]{8}$/.test(String(t.id)) ? String(t.id) : '', title: line(t.title, 120), intro: long(t.intro, 1500), points: list(t.points).slice(0, 6).map((p) => line(p, 160)).filter(Boolean), button: line(t.button, 40) || 'Send',
      hide: list(t.hide).map(String).filter((k) => fields.some((f) => f.key === k)),
    };
    const b = versionB(form), { test: _, ...a } = form;
    if (JSON.stringify([a.title, a.intro, a.points, a.button, a.fields]) === JSON.stringify([b.title, b.intro, b.points, b.button, b.fields])) problems.push('Version B is the same as version A. Change something, or untick it.');
    else problems.push(...cleanForm(b).problems.filter((p) => !problems.includes(p)).map((p) => `Version B: ${p}`));
  }
  return { form, problems };
}

/** Checks a visitor's answers. `get` reads what they sent for a question. */
export function checkAnswers(form: Pick<PublicForm, 'fields'>, get: (key: string) => string | null): { answers: Answer[]; errors: Record<string, string> } {
  const answers: Answer[] = [], errors: Record<string, string> = {};
  for (const f of form.fields) {
    const raw = get(f.key) || '';
    const value = f.type === 'long' ? long(raw) : line(raw);
    if (!value) { if (f.required) errors[f.key] = f.type === 'choice' ? 'Choose one.' : 'Fill this in.'; continue; }
    if (f.type === 'email' && (!EMAIL.test(value) || value.length > 254)) errors[f.key] = 'That isn’t a complete email address.';
    const digits = value.replace(/(?:ext\.?|x)\s*\d+$/i, '').replace(/\D/g, '').length;
    if (f.type === 'phone' && (!/^\+?[\d\s().\-/]+((ext\.?|x)\s*\d+)?$/i.test(value) || digits < 6 || digits > 15)) errors[f.key] = 'That isn’t a phone number.';
    if (f.type === 'number' && !NUMBER.test(value)) errors[f.key] = 'Type a number, such as 12 or 12.5.';
    if (f.type === 'choice' && !f.options?.includes(value)) errors[f.key] = 'Choose one from the list.';
    answers.push({ key: f.key, label: f.label, value });
  }
  const reply = ['email', 'phone'].filter((k) => form.fields.some((f) => f.key === k));
  if (!answers.some((a) => reply.includes(a.key)) && !reply.some((k) => errors[k])) errors[reply[0]] = 'Add an email address or a phone number, so we can reply.';
  return { answers, errors };
}

// ---------------------------------------------------------------- the page

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const paras = (s: string) => esc(s).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');

/** Black or white, whichever can be read on the chosen colour. */
export function textOn(colour: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(colour.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#ffffff' : '#000000';
}

export interface PageOptions {
  /** Inside another website: just the form, without the heading and reasons. */
  embed?: boolean;
  /** Proves the page was opened first (formRelay.ts). */
  token?: string;
  /** Where they came from, to go with what they send. */
  from?: string;
  /** Which version this is, during a test (abTest.ts). */
  version?: string;
  values?: Record<string, string>;
  marketing?: boolean;
  errors?: Record<string, string>;
  notice?: string;
  /** They came for a chat and nobody's here. */
  away?: boolean;
  /** Show the heading even inside another website. */
  heading?: boolean;
  /** Ready-made HTML to go under the form. Never anything a visitor typed. */
  after?: string;
}

export const shell = (title: string, colour: string, embed: boolean, body: string) => `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${embed ? '<meta name="robots" content="noindex">' : ''}<title>${esc(title)}</title><style>
*{box-sizing:border-box}body{margin:0;font:1rem/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1f2937;background:${embed ? 'transparent' : '#f3f4f6'};overflow-wrap:anywhere}
main{max-width:36rem;margin:0 auto;padding:${embed ? '.25rem' : '2.5rem 1.25rem'}}${embed ? '' : '.card{background:#fff;border-radius:.75rem;padding:1.5rem;box-shadow:0 1px 3px rgba(0,0,0,.12)}'}
h1{font-size:1.75rem;line-height:1.2;margin:0 0 .75rem}ul{padding-left:1.25rem}label,.l{display:block;font-weight:600;margin:1rem 0 .25rem}.o{font-weight:400;color:#4b5563}
input,textarea,select{width:100%;font:inherit;padding:.6rem .7rem;border:1px solid #6b7280;border-radius:.5rem;background:#fff;color:#111827}[aria-invalid=true]{border:2px solid #b91c1c}
.e{color:#b91c1c;font-size:.9rem;margin:.25rem 0 0}.n{border:2px solid #b91c1c;border-radius:.5rem;padding:.75rem 1rem;margin:0 0 1rem}
.t{display:flex;gap:.6rem;font-weight:400;align-items:flex-start}.t input{width:1.15rem;height:1.15rem;margin-top:.2rem;flex:none}
button{font:inherit;font-weight:700;margin-top:1.25rem;padding:.75rem 1.5rem;border:0;border-radius:.5rem;background:${colour};color:${textOn(colour)};cursor:pointer}
:focus-visible{outline:3px solid #2563eb;outline-offset:2px}.q{background:none;color:#b91c1c;border:1px solid #b91c1c}details{border-top:1px solid #d1d5db;padding:.6rem 0}summary{font-weight:600;cursor:pointer}.ts{display:flex;flex-wrap:wrap;gap:.5rem}.ti{padding:.5rem .9rem;border:1px solid ${colour};border-radius:.5rem;color:#111827;text-decoration:none}
small{display:block;margin-top:1rem;color:#4b5563}.x{position:absolute;left:-9999px}
</style></head><body><main>${body}</main></body></html>`;

/** The whole page, without any script. */
export function renderForm(form: PublicForm, o: PageOptions = {}): string {
  const errors = o.errors || {}, values = o.values || {};
  const auto: Record<string, string> = { name: 'name', email: 'email', phone: 'tel', company: 'organization' };
  const fields = form.fields.map((f) => {
    const id = `q_${f.key}`, bad = errors[f.key], v = values[f.key] || '';
    const attrs = `id="${id}" name="${id}"${f.required ? ' required' : ''}${bad ? ` aria-invalid="true" aria-describedby="${id}_e"` : ''}${auto[f.key] ? ` autocomplete="${auto[f.key]}"` : ''}`;
    const box = f.type === 'long' ? `<textarea ${attrs} rows="5" maxlength="${LONG}">${esc(v)}</textarea>`
      : f.type === 'choice' ? `<select ${attrs}><option value="">Choose…</option>${(f.options || []).map((x) => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`
      : `<input ${attrs} type="${f.type === 'phone' ? 'tel' : f.type === 'number' ? 'text" inputmode="decimal' : f.type}" maxlength="${SHORT}" value="${esc(v)}">`;
    return `<label for="${id}">${esc(f.label)}${f.required ? '' : ' <span class="o">(optional)</span>'}</label>${box}${bad ? `<p class="e" id="${id}_e">${esc(bad)}</p>` : ''}`;
  }).join('');
  const notice = o.notice || (Object.keys(errors).length ? 'Some answers need another look.' : '');
  const privacy = `${esc(form.business)} will use your details to reply to you.${form.privacyUrl ? ` <a href="${esc(form.privacyUrl)}" target="_blank" rel="noopener noreferrer">Privacy notice</a>` : ''}`;
  const body = `${o.embed && !o.heading ? '' : `<h1>${esc(form.title)}</h1>${form.intro ? paras(form.intro) : ''}${form.points.length ? `<ul>${form.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}`}<div class="card">${o.away ? '<p>Nobody’s here to chat right now. Send us a message and we’ll get back to you.</p>' : ''}${notice ? `<p class="n" role="alert">${esc(notice)}</p>` : ''}<form method="post">${fields}<div class="x" aria-hidden="true"><label for="website">Leave this empty</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div>${form.marketing ? `<label class="t"><input type="checkbox" name="marketing" value="yes"${o.marketing ? ' checked' : ''}><span>${esc(form.marketing)}</span></label>` : ''}<input type="hidden" name="token" value="${esc(o.token || '')}"><input type="hidden" name="from" value="${esc(o.from || '')}">${o.version ? `<input type="hidden" name="version" value="${esc(o.version)}">` : ''}<button type="submit">${esc(form.button)}</button><small>${privacy}</small></form>${o.after || ''}</div>`;
  return shell(`${form.title} | ${form.business}`, form.colour, !!o.embed, body);
}

export const renderMessage = (title: string, text: string, colour = '#1f2937', embed = false, more = '') => shell(title, colour, embed, `<div class="card" role="status"><h1>${esc(title)}</h1>${paras(text)}${more}</div>`);

/** What a quiz or calculator says, with the usual thanks under it. */
export const renderResult = (form: Pick<PublicForm, 'colour' | 'thanks' | 'business'>, r: Shown, embed = false, next = '') =>
  shell(`${r.title} | ${form.business}`, form.colour, embed, `<div class="card" role="status"><h1>${esc(r.title)}</h1>${paras(r.text)}<p class="o">${esc(form.thanks)}</p>${next ? `<p><a href="${esc(next)}">Carry on</a></p>` : ''}</div>`);
