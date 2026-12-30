// packages/storage/src/portalPage.ts
//
// What a customer sees in the portal. Biscuit's preview and the Worker both use
// this, so what's checked before giving access is what the customer gets.
//
// `cleanCopy` runs on both sides. It keeps the fields named here and nothing
// else, so a new field on an invoice can't reach a customer by accident.

import { blocks, HIDDEN } from './contractWords';
import { cleanPlace, esc, hidden, inUk, row, sayer, type Place, type Say } from './portalHtml';
import { cleanOrders, cleanShop, shopHtml, type PortalOrder, type PortalShop } from './portalOrder';

export { esc, sayer };

export interface PortalLine { what: string; qty: number; each: number; off: number; net: number }
export interface PortalQuote { number: string; version: number; accepted: boolean; validUntil: string; lines: PortalLine[]; net: number; vat: number; total: number; deposit: number; notes: string; terms: string; /** Names what's shown (quoteRef), if it can be answered. */ ref: string }
export interface PortalInvoice { number: string; issued: string; due: string; currency: string; lines: PortalLine[]; net: number; vat: number; total: number; paid: number; owed: number; /** Where to pay by card. Only ever a Stripe payment page. */ pay: string }
export interface PortalVisit { date: string; time: string; title: string; status: 'booked' | 'started' | 'done' | 'cancelled' }
/** A contract to read and sign, or one signed in the last 30 days. */
export interface PortalContract {
  id: string; title: string; version: number; ours: string; party: string;
  /** Every word, exactly as it's sealed. */
  text: string; facts: [string, string][];
  /** Names what's agreed to: a fingerprint of the words and terms. */
  print: string;
  who: string; by: string; asked: string;
  /** Whether they'll be asked for a code. The code itself is never here. */
  code: boolean;
  oursSigned: { name: string; at: number } | null; signed: { name: string; at: number } | null;
  /** Names what's shown (contractRef), if it can be signed. */
  ref: string;
}
/** Something said between the business and this customer or supplier. */
export interface TalkFile { id: string; name: string; type: string; size: number; /** Opens it. Missing if it's too big for this page. */ key: string }
export interface TalkMessage { at: number; who: string; /** Said by the business. */ us: boolean; text: string; about: string[]; files: TalkFile[] }
/** A purchase order that's been sent to a supplier. */
export interface PortalPurchase { number: string; placed: string; what: string; notes: string; qty: number; each: number; total: number; status: 'sent' | 'part' | 'received' }
export interface PortalCopy {
  /** Whether they're a supplier, who has orders and no invoices or visits. */
  supplier: boolean;
  /** Their conversation, if there is one. */
  talk: TalkMessage[] | null;
  /** What the business has bought from them, for a supplier. */
  purchases: PortalPurchase[];
  business: { name: string; phone: string; email: string };
  /** Where the business is: its money, its clock, and how it writes dates. */
  place: Place;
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
  contracts: PortalContract[];
  /** What they can order, if ordering is switched on for them. */
  shop: PortalShop | null;
  /** Orders they've placed with the business. */
  orders: PortalOrder[];
}

export const MAX_TALK = 100, MAX_PURCHASES = 50;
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

const talkFile = (f: Record<string, any>): TalkFile => ({ id: matching(f.id, REF), name: text(f.name, 120), type: matching(f.type, /^[\w.+-]{1,60}\/[\w.+-]{1,80}$/), size: num(f.size), key: matching(f.key, /^[\w-]{43}$/) });
const talkMessage = (m: Record<string, any>): TalkMessage => ({ at: Math.abs(num(m.at)) < 8.64e15 ? num(m.at) : 0, who: text(m.who, 120), us: m.us === true, text: text(m.text, 4000), about: (Array.isArray(m.about) ? m.about : []).slice(0, 10).map((a) => text(a, 80)).filter(Boolean), files: list(m.files, 5, talkFile).filter((f) => f.id && f.name) });
const ORDER_STATUS = ['sent', 'part', 'received'] as const;
export const MAX_CONTRACT = 60_000, MAX_CONTRACTS = 10;
const PRINT = /^[0-9a-f]{64}$/, CONTRACT_REF = /^[\w-]{43}$/;
/**
 * A contract is shown whole or not at all. Everything else here shortens what's
 * too long, but somebody signs this, so anything that isn't exactly right makes
 * it null.
 */
export function cleanPortalContract(raw: unknown): PortalContract | null {
  const r = obj(raw), ok = (v: unknown, max: number, empty = false) => typeof v === 'string' && v.length <= max && (empty || !!v.trim()) && !HIDDEN.test(v);
  const when = (v: unknown) => { const w = obj(v); return ok(w.name, 200) && Number.isFinite(w.at) && Math.abs(w.at) < 8.64e15 ? { name: w.name as string, at: w.at as number } : null; };
  if (![r.id, r.title, r.ours, r.party, r.who].every((v) => ok(v, 300)) || !ok(r.text, MAX_CONTRACT) || !ok(r.asked, 40, true) || !PRINT.test(r.print) || !Number.isInteger(r.version) || typeof r.code !== 'boolean') return null;
  if (!Array.isArray(r.facts) || r.facts.length > 10 || !r.facts.every((f) => Array.isArray(f) && f.length === 2 && f.every((x) => ok(x, 200)))) return null;
  const oursSigned = r.oursSigned == null ? null : when(r.oursSigned), signed = r.signed == null ? null : when(r.signed);
  if ((r.oursSigned != null && !oursSigned) || (r.signed != null && !signed) || (!signed && !day(r.by))) return null;
  return {
    id: r.id, title: r.title, version: r.version, ours: r.ours, party: r.party, text: r.text, facts: r.facts.map(([a, b]: [string, string]) => [a, b]), print: r.print, ref: matching(r.ref, CONTRACT_REF),
    who: r.who, by: day(r.by), asked: r.asked, code: r.code, oursSigned, signed,
  };
}
/** Enough of the fingerprint to compare by eye. */
export const shortPrint = (p: string) => p.slice(0, 16).toUpperCase().match(/.{1,4}/g)?.join('-') ?? '';

export function cleanCopy(raw: unknown): PortalCopy {
  const r = obj(raw), b = obj(r.business), place = cleanPlace(r.place);
  return {
    business: { name: text(b.name), phone: text(b.phone), email: text(b.email) }, place, customer: text(r.customer),
    updated: Math.abs(num(r.updated)) < 8.64e15 ? num(r.updated) : 0, reply: matching(r.reply, KEY), trimmed: r.trimmed === true,
    quotes: list(r.quotes, MAX_QUOTES, (q) => ({ number: text(q.number, 40), version: num(q.version), accepted: q.accepted === true, validUntil: day(q.validUntil), lines: list(q.lines, MAX_LINES, line), net: num(q.net), vat: num(q.vat), total: num(q.total), deposit: num(q.deposit), notes: text(q.notes, 2000), terms: text(q.terms, 5000), ref: matching(q.ref, REF) })),
    invoices: list(r.invoices, MAX_INVOICES, (i) => ({ number: text(i.number, 40), issued: day(i.issued), due: day(i.due), currency: /^[A-Z]{3}$/.test(i.currency) ? i.currency : place.currency ?? 'GBP', lines: list(i.lines, MAX_LINES, line), net: num(i.net), vat: num(i.vat), total: num(i.total), paid: num(i.paid), owed: num(i.owed), pay: matching(i.pay, PAY_LINK) })),
    visits: list(r.visits, MAX_VISITS, (v) => ({ date: day(v.date), time: /^([01]\d|2[0-3]):[0-5]\d$/.test(v.time) ? v.time : '', title: text(v.title), status: STATUSES.includes(v.status) ? v.status : 'booked' })),
    supplier: r.supplier === true,
    talk: Array.isArray(r.talk) ? list(r.talk.slice(-MAX_TALK), MAX_TALK, talkMessage) : null,
    purchases: list(r.purchases, MAX_PURCHASES, (o) => ({ number: text(o.number, 40), placed: day(o.placed), what: text(o.what, 500), notes: text(o.notes, 2000), qty: num(o.qty), each: num(o.each), total: num(o.total), status: ORDER_STATUS.includes(o.status) ? o.status : 'sent' })),
    contracts: (Array.isArray(r.contracts) ? r.contracts : []).slice(0, MAX_CONTRACTS).flatMap((c) => cleanPortalContract(c) ?? []),
    shop: cleanShop(r.shop, inUk(place)), orders: cleanOrders(r.orders),
  };
}

const STYLE = 'th[scope=row]{font-weight:400;text-align:left}.talk{list-style:none;padding:0;margin:0}.talk li{border:1px solid #d1d5db;border-radius:.75rem;padding:.6rem .8rem;margin:.5rem 0;overflow-wrap:anywhere}.talk li.them{background:#f0f9ff;margin-left:2rem}.talk p{margin:.2rem 0}.by{color:#4b5563;font-size:.875rem}h3{font-size:1rem;margin:1.25rem 0 .25rem}.tick{display:flex;gap:.6rem;align-items:flex-start;margin:0 0 1rem}.tick input{width:auto;margin:.3rem 0 0;flex:none}body{font-family:system-ui,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;color:#1f2937;line-height:1.5}h1{font-size:1.5rem;overflow-wrap:anywhere}h2{font-size:1.15rem;margin:2rem 0 .5rem}input,textarea{font:inherit;display:block;width:100%;box-sizing:border-box;margin:.25rem 0 1rem;padding:.6rem;border:1px solid #6b7280;border-radius:.5rem}button.no{background:#fff;color:#1f2937;border:1px solid #6b7280;margin-left:.5rem}.said{background:#ecfdf5;border-radius:.5rem;padding:.6rem .8rem}.wide+button{margin-top:1rem}input.many{width:5rem;margin:0 0 0 auto;text-align:right}button{font:inherit;padding:.7rem 1.2rem;border-radius:.5rem;border:0;background:#1f2937;color:#fff;cursor:pointer}details{border:1px solid #d1d5db;border-radius:.5rem;margin:.5rem 0;overflow-wrap:anywhere}summary{padding:.8rem 1rem;cursor:pointer}summary b{margin-right:.5rem}details>div{padding:0 1rem 1rem}.wide{overflow-x:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.4rem .5rem .4rem 0;border-bottom:1px solid #e5e7eb;vertical-align:top}.n{text-align:right;white-space:nowrap}.pre{white-space:pre-wrap}.late{color:#b91c1c;font-weight:600}ul{padding:0;list-style:none}li{padding:.5rem 0;border-bottom:1px solid #e5e7eb;overflow-wrap:anywhere}.words ul,.words ol{padding-left:1.4rem}.words ul{list-style:disc}.words li{border:0;padding:.15rem 0}.words img,img.pic{max-width:100%;height:auto;border-radius:.5rem}.cert{border:3px double #92400e;padding:3rem 1.5rem;text-align:center;font-family:Georgia,serif;overflow-wrap:anywhere}.cert .who{font-size:1.7rem;margin:.75rem 0}.cert .c{font-size:1.35rem;font-weight:700;margin:.75rem 0}.cert small{display:block;margin-top:2rem;font-family:system-ui,sans-serif;color:#4b5563}@media print{.noprint,main:has(.cert)>h1{display:none}body{margin:0;max-width:none}}label.tick{display:flex;gap:.7rem;align-items:flex-start;margin:1rem 0}fieldset{border:1px solid #d1d5db;border-radius:.5rem;margin:1.25rem 0;padding:.5rem 1rem}legend{font-weight:600;padding:0 .3rem}label.tick input{width:auto;margin:.35rem 0 0;flex:none}a.go{display:inline-block;padding:.8rem 1.4rem;border-radius:.5rem;background:#1f2937;color:#fff;font-weight:600;text-decoration:none}footer{margin-top:3rem;border-top:1px solid #d1d5db;padding-top:1rem;color:#4b5563}';

/** The whole page. `title` is escaped here; `body` is HTML, so anything put in it must be already. */
export const pageHtml = (title: string, body: string, nonce = '', lang = 'en-GB') =>
  `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>`;

const linesTable = (lines: PortalLine[], cur: string, { money }: Say) => (lines.length ? `<div class="wide" role="group" aria-label="Items" tabindex="0"><table><tr><th scope="col">Item</th><th scope="col" class="n">Qty</th><th scope="col" class="n">Each</th><th scope="col" class="n">Net</th></tr>${lines.map((l) => `<tr><td>${esc(l.what)}${l.off ? ` (${l.off}% off)` : ''}</td><td class="n">${l.qty}</td><td class="n">${money(l.each, cur)}</td><td class="n">${money(l.net, cur)}</td></tr>`).join('')}</table></div>` : '<p>For what it covers, see the one we emailed you.</p>');

/** What the customer can do here, and what they've done already. */
export interface PortalActs { token: string; answers: Record<string, 'yes' | 'no'>; /** When they answered. */ answered?: Record<string, number>; /** When they last sent a message. */ messaged?: number; /** Orders sent from here. */ ordered?: { id: string; at: number }[] }
/** Whether a quote can still be answered. The portal checks this again when the answer comes. */
export const canAnswer = (q: PortalQuote, today: string) => !!q.ref && !q.accepted && !!q.lines.length && q.validUntil >= today;

function answerHtml(q: PortalQuote, acts: PortalActs | undefined, business: string): string {
  if (!acts) return '';
  const said = acts.answers[q.ref];
  if (said) return `<p class="said">You said ${said === 'yes' ? 'yes' : 'no'} to this. ${esc(business)} will ${said === 'yes' ? 'confirm it with you' : 'be told'}.</p>`;
  return `<form method="post" action="/answer">${hidden('token', acts.token)}${hidden('quote', q.ref)}<label>Your name<input name="name" required maxlength="80" autocomplete="name"></label><button name="say" value="yes">Yes, go ahead</button><button class="no" name="say" value="no" formnovalidate>No, thank you</button><p>Saying yes tells ${esc(business)} you’d like to go ahead with exactly what’s above. It’s agreed once they confirm.</p></form>`;
}

/** Whether a contract can still be signed. The portal checks this again when it's sent. */
export const canSign = (c: PortalContract, today: string) => !!c.ref && !c.signed && c.by >= today;
/** Letters the PDF can show. A typed name goes on it. */
export const plainName = (s: string) => !/[^\x20-\x7E\xA0-\xFF\u2018\u2019\u2013\u2014]/.test(s);

function signHtml(c: PortalContract, today: string, business: string, s: Say, acts?: PortalActs): string {
  if (!canSign(c, today) || !acts) return '';
  const said = acts.answers[c.ref], at = acts.answered?.[c.ref], on = at ? ` on ${s.clock(at)}` : '';
  if (said) return `<p class="said">${said === 'yes' ? `You signed this${on}. Keep this reference: <b>${shortPrint(c.print)}</b>. ${esc(business)} will check it and email you a signed copy.` : `You asked for something to be changed${on}. ${esc(business)} will be in touch.`}</p>`;
  return `<form method="post" action="/sign">${hidden('token', acts.token)}${hidden('contract', c.ref)}<h3>Sign it</h3><label class="tick"><input type="checkbox" name="agree" value="on" required> I’ve read this and I agree to it</label><label>Your full name<input name="name" required maxlength="80" autocomplete="name"></label>${c.code ? `<label>The 7-digit code ${esc(business)} gave you by phone or in person<input name="code" required inputmode="numeric" maxlength="12" autocomplete="off"></label><p>If they haven’t given you one, ring them on a number you already have. They’ll never email it.</p>` : ''}<p>Typing your name and pressing Sign is your signature. ${esc(business)} checks it, then emails you a signed copy.</p><button name="say" value="yes">Sign</button><details><summary>I’d like something changed</summary><div><label>What would you like changed?<textarea name="text" rows="4" maxlength="2000"></textarea></label><button class="no" name="say" value="no" formnovalidate>Ask for a change</button></div></details></form>`;
}
/** Everything that's sealed is here: see `agreed` in contracts.ts. */
export function contractHtml(c: PortalContract, today: string, business: string, s: Say, acts?: PortalActs): string {
  const { clock, date } = s;
  const said = acts?.answers[c.ref], state = c.signed ? `Signed on ${date(s.day(c.signed.at))}` : said ? (said === 'yes' ? 'Sent' : 'Change asked for') : c.by < today ? `Ran out on ${date(c.by)}` : `Please sign by ${date(c.by)}`;
  const words = blocks(c.text).map((b) => (b.heading ? `<h3>${esc(b.heading)}</h3>` : b.body!.trim() ? `<p class="pre">${esc(b.body!)}</p>` : '')).join('');
  return `<details><summary><b>${esc(c.title)}</b> · ${state}</summary><div><p>Version ${c.version}. Between ${esc(c.ours)} and ${esc(c.party)}. ${c.signed ? '' : `For ${esc(c.who)} to sign.`}</p>${c.facts.length ? `<table>${c.facts.map(([a, b]) => row(esc(a), esc(b))).join('')}</table>` : ''}${words}<p>Reference ${shortPrint(c.print)}</p>${c.oursSigned ? `<p>Signed for ${esc(c.ours)} by ${esc(c.oursSigned.name)} on ${clock(c.oursSigned.at)}.</p>` : ''}${c.signed ? `<p class="said">Signed for ${esc(c.party)} by ${esc(c.signed.name)} on ${clock(c.signed.at)}.</p>` : signHtml(c, today, business, s, acts)}</div></details>`;
}

function quoteHtml(q: PortalQuote, today: string, business: string, s: Say, acts?: PortalActs): string {
  const { money, date } = s;
  const over = !q.accepted && q.validUntil < today;
  const state = q.accepted ? 'Accepted' : over ? `Ran out on ${date(q.validUntil)}` : `Valid until ${date(q.validUntil)}`;
  return `<details><summary><b>${esc(q.number)}${q.version > 1 ? ` (version ${q.version})` : ''}</b> ${money(q.total)} · ${state}</summary><div>${linesTable(q.lines, s.home, s)}<table>${row('Net', money(q.net))}${row(s.Tax, money(q.vat))}${row('<b>Total</b>', `<b>${money(q.total)}</b>`)}${q.deposit ? row('Deposit to confirm', money(q.deposit)) : ''}</table>${q.notes ? `<p class="pre">${esc(q.notes)}</p>` : ''}${q.terms ? `<p class="pre">${esc(q.terms)}</p>` : ''}${canAnswer(q, today) ? answerHtml(q, acts, business) : ''}</div></details>`;
}
function invoiceHtml(i: PortalInvoice, today: string, s: Say): string {
  const { money, date } = s;
  const state = i.owed <= 0 ? 'Nothing to pay' : `${money(i.owed, i.currency)} to pay${!i.due ? '' : i.due < today ? `, <span class="late">due ${date(i.due)}</span>` : ` by ${date(i.due)}`}`;
  return `<details><summary><b>${esc(i.number)}</b> ${date(i.issued)} · ${state}</summary><div>${linesTable(i.lines, i.currency, s)}<table>${row('Net', money(i.net, i.currency))}${row(s.Tax, money(i.vat, i.currency))}${row('<b>Total</b>', `<b>${money(i.total, i.currency)}</b>`)}${row('Paid or credited', money(i.paid, i.currency))}${row('<b>Still to pay</b>', `<b>${money(i.owed, i.currency)}</b>`)}</table>${i.pay && i.owed > 0 ? `<p><a href="${esc(i.pay)}" rel="noreferrer">Pay ${money(i.owed, i.currency)} by card</a>, on Stripe’s website (buy.stripe.com).</p>` : ''}</div></details>`;
}
const VISIT = { booked: 'Booked', started: 'Under way', done: 'Finished', cancelled: 'Cancelled' };

/** The customer's page, apart from the heading. `extra` goes before the footer. */
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** What they can send in one go. The portal checks it again. */
const FILE_LIMIT = 'up to 5 MB';
function talkHtml(talk: TalkMessage[], business: string, { clock }: Say, acts?: PortalActs): string {
  const said = talk.map((m) => `<li class="${m.us ? 'us' : 'them'}"><p class="by"><b>${esc(m.us ? m.who : 'You')}</b>${m.us ? ` · ${esc(business)}` : ''} · ${clock(m.at)}</p>${m.text ? `<p class="pre">${esc(m.text)}</p>` : ''}${m.about.length ? `<p class="by">About ${m.about.map(esc).join(', ')}</p>` : ''}${m.files.map((f) => `<p>${f.key ? `<a href="/file/${esc(f.id)}" download>${esc(f.name)}</a>` : esc(f.name)} (${kb(f.size)}${f.key ? '' : ', too big for this page, so ask for it by email'})</p>`).join('')}</li>`).join('');
  return `<section><h2>Messages</h2>${said ? `<ol class="talk">${said}</ol>` : `<p>Nothing yet. Say hello, or ask ${esc(business)} something.</p>`}${acts ? `${acts.messaged ? `<p class="said">Your last message was sent on ${clock(acts.messaged)}. It shows above once ${esc(business)} has it.</p>` : ''}<p><a href="/">Check for new messages</a></p><form method="post" action="/talk" enctype="multipart/form-data">${hidden('token', acts.token)}<label>Your message<textarea name="text" rows="4" maxlength="2000"></textarea></label><label>Add a file (optional, ${FILE_LIMIT})<input type="file" name="file"></label><button>Send</button><p>Please don’t put card numbers or passwords in it.</p></form>` : ''}</section>`;
}
const purchaseHtml = (o: PortalPurchase, { money, date }: Say) => `<details><summary><b>${esc(o.number)}</b> ${date(o.placed)} · ${{ sent: 'Sent to you', part: 'Part received', received: 'Received' }[o.status]}</summary><div><p>${esc(o.what)}</p>${o.notes ? `<p class="pre">${esc(o.notes)}</p>` : ''}<table>${row('Quantity', String(o.qty))}${row('Each', money(o.each))}${row('<b>Total</b>', `<b>${money(o.total)}</b>`)}</table></div></details>`;

export function copyHtml(c: PortalCopy, now: number, extra = '', acts?: PortalActs): string {
  const s = sayer(c.place), { clock, date } = s, today = s.day(now), who = c.business.name || 'The business';
  const reach = [c.business.phone, c.business.email].filter(Boolean).map(esc).join(' or ');
  const part = (title: string, rows: string, none: string) => `<section><h2>${title}</h2>${rows || `<p>${none}</p>`}</section>`;
  const next = c.visits.filter((v) => v.date >= today).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)), past = c.visits.filter((v) => v.date < today).sort((a, b) => b.date.localeCompare(a.date));
  const visit = (v: PortalVisit) => `<li><b>${date(v.date)}${v.time ? `, ${s.time(v.time)}` : ''}</b><br>${esc(v.title)} · ${VISIT[v.status]}</li>`;
  return `<p>For ${esc(c.customer)}. Last updated ${clock(c.updated)}${c.supplier ? '' : ', so a payment made since then may not show yet'}.</p>${reach ? `<p>Questions? Contact ${reach}.</p>` : ''}${s.whose}`
    + (c.talk ? talkHtml(c.talk, who, s, acts) : '')
    + (c.supplier ? part('Orders', c.purchases.map((o) => purchaseHtml(o, s)).join(''), 'No orders.') : '')
    + (c.contracts.length ? part('Contracts', c.contracts.map((k) => contractHtml(k, today, who, s, acts)).join(''), '') : '')
    + (c.supplier ? '' : shopHtml(c.shop, c.orders, c.updated, now, who, reach, s, acts && { token: acts.token, ordered: acts.ordered ?? [] }))
    + (c.supplier ? '' : part('Invoices', c.invoices.map((i) => invoiceHtml(i, today, s)).join(''), 'No invoices.')
    + part('Quotes', c.quotes.map((q) => quoteHtml(q, today, who, s, acts)).join(''), 'No quotes.')
    + part('Visits', [...next, ...past].length ? `<ul>${[...next, ...past].map(visit).join('')}</ul>` : '', 'No visits booked.'))
    + (c.trimmed ? '<p>Some older ones aren’t shown.</p>' : '')
    + (acts && !c.talk && !c.supplier ? `<section><h2>Send a message</h2>${acts.messaged ? `<p class="said">Your message was sent on ${clock(acts.messaged)}.</p>` : ''}<form method="post" action="/message">${hidden('token', acts.token)}<label>Your message<textarea name="text" required rows="4" maxlength="2000"></textarea></label><button>Send</button><p>Please don’t put card numbers or passwords in it.</p></form></section>` : '')
    + `${extra}<footer>${c.supplier ? '' : '<p>The invoice we emailed you is the official one.</p>'}<p>We’ll never use this page, or an email about it, to tell you our bank details have changed.</p></footer>`;
}
