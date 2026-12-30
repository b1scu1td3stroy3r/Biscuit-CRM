// packages/storage/src/funnels.ts
//
// Funnels: a few pages in order, such as an offer, a form, then a page to pay
// or book. What one is, how it's checked and the pages people see. Used by the
// relay, which serves them (funnelRelay.ts), and by Biscuit for the preview,
// so it's kept free of the database.

import { esc, FORM_ID, line, long, shell, textOn } from './webForms';

export type FunnelStep =
  /** Words, then a button to the next page. */
  | { key: string; kind: 'page'; title: string; words: string; points: string[]; button: string }
  /** One of the business's own website forms. */
  | { key: string; kind: 'form'; formId: string }
  /** Words, then a button to somewhere else: a payment or booking page. Always last. */
  | { key: string; kind: 'link'; title: string; words: string; points: string[]; button: string; url: string };

/** What the relay holds, and anyone can see. */
export interface PublicFunnel { business: string; colour: string; steps: FunnelStep[] }
export interface Funnel extends PublicFunnel {
  id: string;
  /** For the business: never sent to the relay. */
  name: string;
  url?: string;
  publishedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export const MAX_STEPS = 8;
export const STEP_KEY = /^[a-z0-9]{1,16}$/;
/** What the relay counts when somebody presses the button on a last page that leaves. */
export const OUT = 'out';

/** An address fit to send a visitor to, or empty. */
export function safeLink(raw: unknown): string {
  try {
    const u = new URL(line(raw, 1000));
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.') ? u.href : '';
  } catch { return ''; }
}

/** A funnel fit to publish, or why it isn't. The relay runs this on whatever it's sent. */
export function cleanFunnel(raw: unknown): { funnel: PublicFunnel; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const problems: string[] = [];
  const all = Array.isArray(r.steps) ? r.steps : [];
  const steps = all.slice(0, MAX_STEPS).map((x: any): FunnelStep => {
    const key = line(x?.key, 16);
    if (x?.kind === 'form') return { key, kind: 'form', formId: line(x.formId, 36) };
    const words = { key, title: line(x?.title, 120), words: long(x?.words, 3000), points: (Array.isArray(x?.points) ? x.points : []).slice(0, 8).map((p: unknown) => line(p, 160)).filter(Boolean) as string[], button: line(x?.button, 40) };
    return x?.kind === 'link' ? { ...words, kind: 'link', url: safeLink(x.url) } : { ...words, kind: 'page' };
  });
  const funnel: PublicFunnel = { business: line(r.business, 120), colour: /^#[0-9a-f]{6}$/i.test(String(r.colour)) ? String(r.colour) : '#1f2937', steps };
  if (!funnel.business) problems.push('Add your business name, so people know whose pages they are.');
  if (all.length > MAX_STEPS) problems.push(`A funnel can have ${MAX_STEPS} pages.`);
  if (steps.length < 2) problems.push('Add at least two pages.');
  if (!steps.some((s) => s.kind !== 'page')) problems.push('Add a form, or a last page to pay or book, so there’s something for people to do.');
  if (new Set(steps.map((s) => s.key)).size !== steps.length || steps.some((s) => !STEP_KEY.test(s.key) || s.key === OUT)) problems.push('Two pages have been given the same code. Remove one and add it again.');
  const forms = steps.flatMap((s) => (s.kind === 'form' ? [s.formId] : []));
  if (new Set(forms).size !== forms.length) problems.push('The same form is in twice. Use a different one.');
  steps.forEach((s, i) => {
    const n = `Page ${i + 1}`, last = i === steps.length - 1;
    if (s.kind === 'form') { if (!FORM_ID.test(s.formId)) problems.push(`${n}: choose a form.`); return; }
    if (!s.title) problems.push(`${n} needs a heading.`);
    if (!s.button && (s.kind === 'link' || !last)) problems.push(`${n}: say what’s on the button.`);
    if (s.kind === 'link' && !s.url) problems.push(`${n}: add the link the button goes to. It starts with https://`);
    if (s.kind === 'link' && !last) problems.push(`${n} sends people somewhere else, so it has to be the last one.`);
  });
  return { funnel, problems };
}

export const stepPath = (id: string, key: string, from: string, sent = false) => `/go/${id}/${key}?${new URLSearchParams({ ...(from ? { w: from } : {}), ...(sent ? { sent: '1' } : {}) })}`.replace(/\?$/, '');

/** One page that isn't a form, without any script. `next` is where its button goes, or null for none. */
export function renderStep(f: PublicFunnel, step: Exclude<FunnelStep, { kind: 'form' }>, next: string | null, thanks = ''): string {
  const para = (s: string) => esc(s).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
  const css = `<style>.go{background:${f.colour};color:${textOn(f.colour)};display:inline-block;margin-top:1.25rem;padding:.85rem 1.75rem;border-radius:.5rem;font-weight:700;text-decoration:none}.ok{border:2px solid #047857;border-radius:.5rem;padding:.75rem 1rem;margin:0 0 1.25rem;background:#fff}.go:focus-visible{outline:3px solid #2563eb;outline-offset:2px}</style>`;
  const button = next && step.button ? `<a class="go" href="${esc(next)}" rel="noopener noreferrer">${esc(step.button)}</a>` : '';
  const body = `${css}${thanks ? `<p class="ok" role="status">${esc(thanks).replace(/\n/g, '<br>')}</p>` : ''}<h1>${esc(step.title)}</h1><div class="card">${step.words ? para(step.words) : ''}${step.points.length ? `<ul>${step.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}${button}<small>${esc(f.business)}</small></div>`;
  return shell(`${step.title} | ${f.business}`, f.colour, false, body);
}
