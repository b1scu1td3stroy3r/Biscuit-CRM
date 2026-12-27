// packages/storage/src/portalPage.ts
//
// What a customer sees in the portal. Biscuit's preview and the Worker both use
// this, so what's checked before giving access is what the customer gets.
//
// `cleanCopy` runs on both sides. It keeps the fields named here and nothing
// else, so a new field on an invoice can't reach a customer by accident.

export interface PortalLine { what: string; qty: number; each: number; off: number; net: number }
export interface PortalQuote { number: string; version: number; accepted: boolean; validUntil: string; lines: PortalLine[]; net: number; vat: number; total: number; deposit: number; notes: string; terms: string; /** Names what's shown (quoteRef), if it can be answered. */ ref: string }
export interface PortalInvoice { number: string; issued: string; due: string; currency: string; lines: PortalLine[]; net: number; vat: number; total: number; paid: number; owed: number; /** Where to pay by card. Only ever a Stripe payment page. */ pay: string }
export interface PortalVisit { date: string; time: string; title: string; status: 'booked' | 'started' | 'done' | 'cancelled' }
export interface PortalCopy {
  business: { name: string; phone: string; email: string };
  customer: string;
  /** When Biscuit last refreshed it, in milliseconds. */
  updated: number;
  /** What replies are locked with. Without it, the page only shows things. */
  reply: string;
  /** Some older ones didn't fit. */
  trimmed: boolean;
  quotes: PortalQuote[];
  invoices: PortalInvoice[];
  visits: PortalVisit[];
}

export const MAX_QUOTES = 50, MAX_INVOICES = 200, MAX_VISITS = 100, MAX_LINES = 200;

const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {});
const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : '');
const list = <T>(v: unknown, max: number, f: (r: Record<string, any>) => T): T[] => (Array.isArray(v) ? v : []).slice(0, max).map((r) => f(obj(r)));
const line = (l: Record<string, any>): PortalLine => ({ what: text(l.what, 500), qty: num(l.qty), each: num(l.each), off: num(l.off), net: num(l.net) });
/** The only kind of link the page may have on it. */
export const PAY_LINK = /^https:\/\/buy\.stripe\.com\/[A-Za-z0-9_/-]{5,200}$/;
const KEY = /^[\w-]{87}$/, REF = /^[\w-]{22}$/;
const matching = (v: unknown, re: RegExp) => (typeof v === 'string' && re.test(v) ? v : '');
const STATUSES = ['booked', 'started', 'done', 'cancelled'] as const;

export function cleanCopy(raw: unknown): PortalCopy {
  const r = obj(raw), b = obj(r.business);
  return {
    business: { name: text(b.name), phone: text(b.phone), email: text(b.email) }, customer: text(r.customer),
    updated: Math.abs(num(r.updated)) < 8.64e15 ? num(r.updated) : 0, reply: matching(r.reply, KEY), trimmed: r.trimmed === true,
    quotes: list(r.quotes, MAX_QUOTES, (q) => ({ number: text(q.number, 40), version: num(q.version), accepted: q.accepted === true, validUntil: day(q.validUntil), lines: list(q.lines, MAX_LINES, line), net: num(q.net), vat: num(q.vat), total: num(q.total), deposit: num(q.deposit), notes: text(q.notes, 2000), terms: text(q.terms, 5000), ref: matching(q.ref, REF) })),
    invoices: list(r.invoices, MAX_INVOICES, (i) => ({ number: text(i.number, 40), issued: day(i.issued), due: day(i.due), currency: /^[A-Z]{3}$/.test(i.currency) ? i.currency : 'GBP', lines: list(i.lines, MAX_LINES, line), net: num(i.net), vat: num(i.vat), total: num(i.total), paid: num(i.paid), owed: num(i.owed), pay: matching(i.pay, PAY_LINK) })),
    visits: list(r.visits, MAX_VISITS, (v) => ({ date: day(v.date), time: /^([01]\d|2[0-3]):[0-5]\d$/.test(v.time) ? v.time : '', title: text(v.title), status: STATUSES.includes(v.status) ? v.status : 'booked' })),
  };
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const STYLE = 'body{font-family:system-ui,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;color:#1f2937;line-height:1.5}h1{font-size:1.5rem;overflow-wrap:anywhere}h2{font-size:1.15rem;margin:2rem 0 .5rem}input,textarea{font:inherit;display:block;width:100%;box-sizing:border-box;margin:.25rem 0 1rem;padding:.6rem;border:1px solid #6b7280;border-radius:.5rem}button.no{background:#fff;color:#1f2937;border:1px solid #6b7280;margin-left:.5rem}.said{background:#ecfdf5;border-radius:.5rem;padding:.6rem .8rem}button{font:inherit;padding:.7rem 1.2rem;border-radius:.5rem;border:0;background:#1f2937;color:#fff;cursor:pointer}details{border:1px solid #d1d5db;border-radius:.5rem;margin:.5rem 0;overflow-wrap:anywhere}summary{padding:.8rem 1rem;cursor:pointer}summary b{margin-right:.5rem}details>div{padding:0 1rem 1rem}.wide{overflow-x:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.4rem .5rem .4rem 0;border-bottom:1px solid #e5e7eb;vertical-align:top}.n{text-align:right;white-space:nowrap}.pre{white-space:pre-wrap}.late{color:#b91c1c;font-weight:600}ul{padding:0;list-style:none}li{padding:.5rem 0;border-bottom:1px solid #e5e7eb;overflow-wrap:anywhere}footer{margin-top:3rem;border-top:1px solid #d1d5db;padding-top:1rem;color:#4b5563}';

/** The whole page. `title` is escaped here; `body` is HTML, so anything put in it must be already. */
export const pageHtml = (title: string, body: string, nonce = '') =>
  `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>`;

const money = (n: number, currency = 'GBP') => { try { return esc(n.toLocaleString('en-GB', { style: 'currency', currency })); } catch { return esc(`${currency} ${n.toFixed(2)}`); } };
const date = (iso: string) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
export const londonDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const row = (a: string, b: string) => `<tr><td>${a}</td><td class="n">${b}</td></tr>`;
const linesTable = (lines: PortalLine[], cur: string) => (lines.length ? `<div class="wide"><table><tr><th>Item</th><th class="n">Qty</th><th class="n">Each</th><th class="n">Net</th></tr>${lines.map((l) => `<tr><td>${esc(l.what)}${l.off ? ` (${l.off}% off)` : ''}</td><td class="n">${l.qty}</td><td class="n">${money(l.each, cur)}</td><td class="n">${money(l.net, cur)}</td></tr>`).join('')}</table></div>` : '<p>For what it covers, see the one we emailed you.</p>');

/** What the customer can do here, and what they've done already. */
export interface PortalActs { token: string; answers: Record<string, 'yes' | 'no'>; /** When they last sent a message. */ messaged?: number }
const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${esc(value)}">`;
const clock = (ms: number) => esc(new Date(ms).toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'long', timeStyle: 'short' }));
/** Whether a quote can still be answered. The portal checks this again when the answer comes. */
export const canAnswer = (q: PortalQuote, today: string) => !!q.ref && !q.accepted && !!q.lines.length && q.validUntil >= today;

function answerHtml(q: PortalQuote, acts: PortalActs | undefined, business: string): string {
  if (!acts) return '';
  const said = acts.answers[q.ref];
  if (said) return `<p class="said">You said ${said === 'yes' ? 'yes' : 'no'} to this. ${esc(business)} will ${said === 'yes' ? 'confirm it with you' : 'be told'}.</p>`;
  return `<form method="post" action="/answer">${hidden('token', acts.token)}${hidden('quote', q.ref)}<label>Your name<input name="name" required maxlength="80" autocomplete="name"></label><button name="say" value="yes">Yes, go ahead</button><button class="no" name="say" value="no" formnovalidate>No, thank you</button><p>Saying yes tells ${esc(business)} you’d like to go ahead with exactly what’s above. It’s agreed once they confirm.</p></form>`;
}

function quoteHtml(q: PortalQuote, today: string, business: string, acts?: PortalActs): string {
  const over = !q.accepted && q.validUntil < today;
  const state = q.accepted ? 'Accepted' : over ? `Ran out on ${date(q.validUntil)}` : `Valid until ${date(q.validUntil)}`;
  return `<details><summary><b>${esc(q.number)}${q.version > 1 ? ` (version ${q.version})` : ''}</b> ${money(q.total)} · ${state}</summary><div>${linesTable(q.lines, 'GBP')}<table>${row('Net', money(q.net))}${row('VAT', money(q.vat))}${row('<b>Total</b>', `<b>${money(q.total)}</b>`)}${q.deposit ? row('Deposit to confirm', money(q.deposit)) : ''}</table>${q.notes ? `<p class="pre">${esc(q.notes)}</p>` : ''}${q.terms ? `<p class="pre">${esc(q.terms)}</p>` : ''}${canAnswer(q, today) ? answerHtml(q, acts, business) : ''}</div></details>`;
}
function invoiceHtml(i: PortalInvoice, today: string): string {
  const state = i.owed <= 0 ? 'Nothing to pay' : `${money(i.owed, i.currency)} to pay${!i.due ? '' : i.due < today ? `, <span class="late">due ${date(i.due)}</span>` : ` by ${date(i.due)}`}`;
  return `<details><summary><b>${esc(i.number)}</b> ${date(i.issued)} · ${state}</summary><div>${linesTable(i.lines, i.currency)}<table>${row('Net', money(i.net, i.currency))}${row('VAT', money(i.vat, i.currency))}${row('<b>Total</b>', `<b>${money(i.total, i.currency)}</b>`)}${row('Paid or credited', money(i.paid, i.currency))}${row('<b>Still to pay</b>', `<b>${money(i.owed, i.currency)}</b>`)}</table>${i.pay && i.owed > 0 ? `<p><a href="${esc(i.pay)}" rel="noreferrer">Pay ${money(i.owed, i.currency)} by card</a>, on Stripe’s website (buy.stripe.com).</p>` : ''}</div></details>`;
}
const VISIT = { booked: 'Booked', started: 'Under way', done: 'Finished', cancelled: 'Cancelled' };

/** The customer's page, apart from the heading. `extra` goes before the footer. */
export function copyHtml(c: PortalCopy, now: number, extra = '', acts?: PortalActs): string {
  const today = londonDay(now), who = c.business.name || 'The business';
  const reach = [c.business.phone, c.business.email].filter(Boolean).map(esc).join(' or ');
  const part = (title: string, rows: string, none: string) => `<section><h2>${title}</h2>${rows || `<p>${none}</p>`}</section>`;
  const next = c.visits.filter((v) => v.date >= today).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)), past = c.visits.filter((v) => v.date < today).sort((a, b) => b.date.localeCompare(a.date));
  const visit = (v: PortalVisit) => `<li><b>${date(v.date)}${v.time ? `, ${v.time}` : ''}</b><br>${esc(v.title)} · ${VISIT[v.status]}</li>`;
  return `<p>For ${esc(c.customer)}. Last updated ${clock(c.updated)}, so a payment made since then may not show yet.</p>${reach ? `<p>Questions? Contact ${reach}.</p>` : ''}`
    + part('Invoices', c.invoices.map((i) => invoiceHtml(i, today)).join(''), 'No invoices.')
    + part('Quotes', c.quotes.map((q) => quoteHtml(q, today, who, acts)).join(''), 'No quotes.')
    + part('Visits', [...next, ...past].length ? `<ul>${[...next, ...past].map(visit).join('')}</ul>` : '', 'No visits booked.')
    + (c.trimmed ? '<p>Some older ones aren’t shown.</p>' : '')
    + (acts ? `<section><h2>Send a message</h2>${acts.messaged ? `<p class="said">Your message was sent on ${clock(acts.messaged)}.</p>` : ''}<form method="post" action="/message">${hidden('token', acts.token)}<label>Your message<textarea name="text" required rows="4" maxlength="2000"></textarea></label><button>Send</button><p>Please don’t put card numbers or passwords in it.</p></form></section>` : '')
    + `${extra}<footer><p>The invoice we emailed you is the official one.</p><p>We’ll never use this page, or an email about it, to tell you our bank details have changed.</p></footer>`;
}
