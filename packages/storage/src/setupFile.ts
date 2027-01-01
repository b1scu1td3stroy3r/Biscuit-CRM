// packages/storage/src/setupFile.ts
//
// A set-up to reuse: one business's forms, pages, wording and settings in a
// file, without its customers, money or people, to start another business with
// (docs/set-ups.md). What's kept is named here, field by field. Saving one and
// opening one both go through cleanSetup, so nothing that isn't named can get
// into a file, or out of one that somebody's changed. No database here:
// setupStore.ts does that.

import { cleanBooking } from './booking';
import { type Automation, type Condition, MAX_STEPS, type Step, STOPS, TRIGGERS } from './automation';
import { type BusinessStructure, normaliseStructure } from './businessStructure';
import { clockHere, inUK } from './country';
import type { CustomerGroup, Rule } from './customerGroups';
import { ruleProblem } from './customerGroups';
import { cleanFunnel, type PublicFunnel } from './funnels';
import { cleanArticle, cleanSite, type PublicArticle, type PublicSite } from './helpArticles';
import { cleanCourse, filesIn, type CustomerLesson } from './memberCourse';
import { PORTAL_ID } from './portalKeys';
import { cleanAction, cleanList, type QuickAction, type QuickList } from './quickActions';
import { cleanSurvey, type PublicSurvey } from './surveys';
import { withoutPrices } from './formResult';
import { cleanForm, FORM_ID, line, long, type PublicForm } from './webForms';
import { type Block, BLOCKS, type Details, type Font, goodColour, type Legal, slugOf, type Style, type WebPage } from './website';
import { safePic } from './websitePages';

export type Part = 'settings' | 'groups' | 'templates' | 'actions' | 'automations' | 'forms' | 'funnels' | 'surveys' | 'help' | 'courses' | 'website';
export const PARTS: Record<Part, { label: string; what: string; /** It points at these, so they come too. */ needs?: Part[] }> = {
  settings: { label: 'How the business is set up', what: 'Your own fields, pipelines, sales steps, lead scoring, ticket targets and quote rules' },
  groups: { label: 'Customer groups', what: 'The rules, not who’s in them', needs: ['settings'] },
  templates: { label: 'Message templates', what: 'Wording for emails and calls' },
  actions: { label: 'Quick actions', what: 'The team’s, with their lists’ columns but not what’s in them' },
  automations: { label: 'Automations', what: 'They arrive switched off', needs: ['settings', 'groups'] },
  forms: { label: 'Website forms and booking pages', what: 'The questions and wording. Where you meet, and a calculator’s prices, are left blank', needs: ['settings'] },
  funnels: { label: 'Funnels', what: 'The pages. Links to pay or book elsewhere are left blank', needs: ['settings', 'forms'] },
  surveys: { label: 'Surveys', what: 'The questions and the email' },
  help: { label: 'Help articles', what: 'The articles and the page they’re on', needs: ['settings', 'forms'] },
  courses: { label: 'Courses for customers', what: 'Lessons, questions and files. Prices stay behind' },
  website: { label: 'Website', what: 'Its pages and look. Prices, opening hours, news and what customers said stay behind', needs: ['settings', 'forms'] },
};
export const ALL_PARTS = Object.keys(PARTS) as Part[];
/** What's ticked, and anything it can't do without. */
export const withNeeds = (picked: Part[]): Part[] => ALL_PARTS.filter((p) => picked.includes(p) || picked.some((x) => PARTS[x].needs?.includes(p)));

/** Shape and rules that suit any business of the kind. Staff, sites, areas, competitors, loyalty and rewards are that business's own. */
const SETTINGS = ['shape', 'quotes', 'orders', 'rules', 'leave', 'till', 'tickets', 'salesSteps', 'pipelines', 'ownFields', 'workedOut', 'leadScoring'] as const;
export type SetupSettings = Pick<BusinessStructure, (typeof SETTINGS)[number]>;

export interface SetupParts {
  settings?: SetupSettings;
  groups: Pick<CustomerGroup, 'id' | 'name' | 'match' | 'rules'>[];
  templates: { category: string; title: string; subject: string; body: string }[];
  actions: QuickAction[];
  lists: QuickList[];
  automations: Pick<Automation, 'id' | 'name' | 'trigger' | 'steps' | 'stopWhen'>[];
  forms: (PublicForm & { id: string; name: string; source: string })[];
  funnels: (PublicFunnel & { id: string; name: string })[];
  surveys: (PublicSurvey & { id: string; subject: string; message: string })[];
  articles: PublicArticle[];
  helpSite?: PublicSite;
  courses: { title: string; about: string; inOrder: boolean; lessons: CustomerLesson[]; certificate?: true; blanks?: string[] }[];
  /** What lessons use, whole. */
  files: { id: string; data: string }[];
  site?: { tagline: string; style: Style; font: Font; colour: string };
  pages: WebPage[];
  pics: { id: string; data: string; alt: string }[];
}
export interface SetupFile {
  biscuitSetup: 1;
  id: string;
  name: string;
  about: string;
  madeAt: string;
  /** The business it came from, so its name can be swapped for the next one's. */
  from: string;
  /** What its amounts are in. */
  currency: string;
  parts: SetupParts;
}

export const MAX_SETUP = 60 * 1024 * 1024;
const MOST = { groups: 100, templates: 300, actions: 300, lists: 50, automations: 100, forms: 100, funnels: 50, surveys: 50, articles: 100, courses: 50, files: 300, pages: 60, pics: 200 };
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {});
const list = (v: unknown, most: number): Record<string, any>[] => (Array.isArray(v) ? v : []).filter((x) => x && typeof x === 'object').slice(0, most);
/** Records by their ID, once each. One that isn't an ID of Biscuit's is left out: IDs are swapped wherever they appear, so they can't be ordinary words. */
const byId = (v: unknown, most: number) => { const seen = new Set<string>(); return list(v, most).filter((x) => FORM_ID.test(String(x.id)) && !seen.has(x.id) && !!seen.add(x.id)); };
const whole = (v: unknown, min: number, max: number, or: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : or);
const EPOCH = '1970-01-01T00:00:00.000Z';

const STAGES = ['Prospect', 'Lead', 'Callback', 'Sales', 'Procurement', 'Logistics', 'Customer Service', 'Winback'];
const PLAIN = new Set(['quote_unanswered', 'invoice_unpaid', 'not_rung_back', 'quote_accepted', 'quote_declined', 'invoice_paid', 'bought', 'in_touch']);
function cleanCondition(raw: unknown): Condition | null {
  const c = obj(raw), kind = String(c.kind);
  if (kind === 'stage_is' || kind === 'stage_is_not') return STAGES.includes(c.stage) ? { kind, stage: c.stage } : null;
  if (kind === 'source_is') return { kind, source: line(c.source, 80) };
  if (kind === 'in_group' || kind === 'not_in_group') return { kind, groupId: FORM_ID.test(String(c.groupId)) ? c.groupId : '' };
  if (kind === 'value_at_least') return { kind, amount: Number.isFinite(c.amount) && c.amount >= 0 ? c.amount : 0 };
  return PLAIN.has(kind) ? ({ kind } as Condition) : null;
}
/** Steps this version knows, and nothing else. One it can't read spoils the whole automation: missing a step out could email people who shouldn't be. */
function cleanAutoSteps(raw: unknown, left: { n: number }, depth = 0): Step[] | null {
  if (!Array.isArray(raw) || depth > 3) return null;
  const out: Step[] = [];
  for (const x of raw) {
    const s = obj(x), id = FORM_ID.test(String(s.id)) ? (s.id as string) : '';
    if (!id || --left.n < 0) return null;
    const unit = s.unit === 'hours' ? 'hours' as const : 'days' as const;
    switch (s.kind) {
      case 'wait': out.push({ id, kind: 'wait', amount: whole(s.amount, 1, 365, 1), unit }); break;
      case 'only_if': { const condition = cleanCondition(s.condition); if (!condition) return null; out.push({ id, kind: 'only_if', condition }); break; }
      case 'email': out.push({ id, kind: 'email', subject: line(s.subject, 300), body: long(s.body, 20_000), service: s.service === true }); break;
      case 'task': out.push({ id, kind: 'task', title: line(s.title, 300), dueInDays: whole(s.dueInDays, 0, 365, 1) }); break;
      case 'move': if (!STAGES.includes(s.stage)) return null; out.push({ id, kind: 'move', stage: s.stage }); break;
      case 'fill': out.push({ id, kind: 'fill', field: line(s.field, 40), value: long(s.value, 2000) }); break;
      case 'split': {
        const condition = cleanCondition(s.condition), yes = cleanAutoSteps(s.yes, left, depth + 1), no = cleanAutoSteps(s.no, left, depth + 1), w = obj(s.within);
        if (!condition || !yes || !no) return null;
        out.push({ id, kind: 'split', condition, ...(s.within ? { within: { amount: whole(w.amount, 1, 365, 1), unit: w.unit === 'hours' ? 'hours' as const : 'days' as const } } : {}), yes, no });
        break;
      }
      case 'finish': out.push({ id, kind: 'finish' }); break;
      default: return null;
    }
  }
  return out;
}

/** Only what each kind of rule has. Null if this version doesn't know it. */
function cleanRule(raw: unknown): Rule | null {
  const r = obj(raw), text = (v: unknown) => line(v, 120), days = r.days === null ? null : r.days, at = r.at === 'most' ? 'most' as const : 'least' as const, is = r.is !== false;
  const made = ((): Rule | null => {
    switch (r.kind) {
      case 'bought': return { kind: 'bought', is, days };
      case 'paid': return { kind: 'paid', at, amount: r.amount, days };
      case 'times': return { kind: 'times', at, count: r.count, days };
      case 'item': return { kind: 'item', is, text: text(r.text) };
      case 'owes': return ['anything', 'overdue', 'nothing'].includes(r.what) ? { kind: 'owes', what: r.what } : null;
      case 'quote': return { kind: 'quote', is };
      case 'stage': return { kind: 'stage', is, stage: text(r.stage) };
      case 'source': return { kind: 'source', is, source: text(r.source) };
      case 'score': return typeof r.band === 'string' ? { kind: 'score', band: text(r.band) as any } : null;
      case 'added': return { kind: 'added', is, days: r.days };
      case 'place': return { kind: 'place', is, text: text(r.text) };
      case 'survey': return r.said === 'happy' || r.said === 'unhappy' ? { kind: 'survey', said: r.said } : null;
      case 'own': return { kind: 'own', field: text(r.field), op: r.op, is, ...(typeof r.value === 'number' ? { value: r.value } : typeof r.value === 'string' ? { value: text(r.value) } : {}) };
      default: return null;
    }
  })();
  return made && !ruleProblem(made) ? made : null;
}

const STYLES: Style[] = ['clean', 'bold', 'warm'], FONTS: Font[] = ['plain', 'classic', 'friendly'];
/** A button or menu link that stays inside what's in the file. Anything else is for the next business to say, or it would send their customers to somebody else. */
const inside = (to: unknown) => { const t = line(to, 300); return /^(page|form|book):[0-9a-f-]{36}$/.test(t) || t === 'help:' ? t : ''; };
/** Prices, opening hours and the address are facts about the business it came from, so they're blank. Biscuit won't publish hours or an address that's empty. */
function cleanBlock(raw: Record<string, any>, id: string): Block | null {
  const items = <T,>(f: (x: Record<string, any>) => T) => list(raw.items, 60).map(f), title = line(raw.title, 200);
  switch (raw.kind) {
    case 'words': return { id, kind: 'words', text: long(raw.text, 20_000) };
    case 'pics': return { id, kind: 'pics', pics: (Array.isArray(raw.pics) ? raw.pics : []).filter((p: unknown) => FORM_ID.test(String(p))).slice(0, 30) };
    case 'services': return { id, kind: 'services', title, vat: raw.vat === 'inc' || raw.vat === 'plus' ? raw.vat : '', items: items((x) => ({ name: line(x.name, 200), text: long(x.text, 2000), price: '' })) };
    case 'hours': return { id, kind: 'hours', title, items: items((x) => ({ day: line(x.day, 80), hours: '' })) };
    case 'questions': return { id, kind: 'questions', title, items: items((x) => ({ q: line(x.q, 300), a: long(x.a, 5000) })) };
    case 'button': return { id, kind: 'button', text: line(raw.text, 120), to: inside(raw.to) };
    case 'place': return { id, kind: 'place', title, address: '' };
    case 'news': return { id, kind: 'news', title, most: whole(raw.most, 0, 200, 3) };
    case 'jobs': case 'events': return { id, kind: raw.kind, title };
    // 'quotes' is left out on purpose: what one business's customers said can't go on another's website.
    default: return null;
  }
}
function cleanPages(raw: unknown): WebPage[] {
  const pages = byId(raw, MOST.pages + 300).filter((p) => p.kind !== 'news').slice(0, MOST.pages).map((p, i): WebPage => ({
    id: p.id, ...(p.kind === 'link' ? { kind: 'link' as const, to: inside(p.to) } : {}), slug: slugOf(line(p.slug, 60)), title: line(p.title, 200), heading: line(p.heading, 300), intro: long(p.intro, 3000), about: line(p.about, 300),
    ...(FORM_ID.test(String(p.hero)) ? { hero: p.hero } : {}), menu: p.menu === true, draft: p.draft === true, order: whole(p.order, 0, 100_000, i), ...(p.starter === true ? { starter: true } : {}), updatedAt: EPOCH,
    blocks: byId(p.blocks, 40).flatMap((b) => (Object.hasOwn(BLOCKS, String(b.kind)) ? cleanBlock(b, b.id) ?? [] : [])),
  }));
  return pages;
}

/** Takes away pictures and files that didn't come with it, so nothing shows a gap where one was. */
function settlePictures(p: SetupParts): SetupParts {
  const pics = new Set(p.pics.map((x) => x.id)), files = new Set(p.files.map((x) => x.id));
  const pages = p.pages.map(({ hero, ...x }) => ({ ...x, ...(hero && pics.has(hero) ? { hero } : {}), blocks: x.blocks.flatMap((b): Block[] => { if (b.kind !== 'pics') return [b]; const left = b.pics.filter((id) => pics.has(id)); return left.length ? [{ ...b, pics: left }] : []; }) }));
  const courses = p.courses.map((c) => ({ ...c, lessons: c.lessons.map(({ pic, files: has, ...l }) => { const left = has?.filter((f) => files.has(f.id)); return { ...l, ...(pic && files.has(pic.id) ? { pic } : {}), ...(left?.length ? { files: left } : {}) }; }) }));
  const usedPics = new Set(pages.flatMap((x) => [x.hero, ...x.blocks.flatMap((b) => (b.kind === 'pics' ? b.pics : []))])), usedFiles = new Set(courses.flatMap((c) => filesIn(c)));
  return { ...p, pages, courses, pics: p.pics.filter((x) => usedPics.has(x.id)), files: p.files.filter((x) => usedFiles.has(x.id)) };
}
/** Takes out what points at something that isn't in the file. */
function settleLinks(p: SetupParts): SetupParts {
  const forms = new Map(p.forms.map((f) => [f.id, f])), groups = new Set(p.groups.map((g) => g.id)), pages = new Set(p.pages.map((x) => x.id)), lists = new Set(p.lists.map((l) => l.id));
  const goes = (to: string) => { const [kind, id] = to.split(':'); return kind === 'page' ? pages.has(id) : kind === 'form' ? forms.has(id) : kind === 'book' ? !!forms.get(id)?.booking : to === 'help:'; };
  const has = (c: Condition) => !('groupId' in c) || groups.has(c.groupId), fine = (steps: readonly Step[]): boolean => steps.every((s) => (s.kind === 'only_if' ? has(s.condition) : s.kind === 'split' ? has(s.condition) && fine(s.yes) && fine(s.no) : true));
  return {
    ...p,
    automations: p.automations.filter((a) => (a.trigger.kind !== 'joins_group' || (!!a.trigger.groupId && groups.has(a.trigger.groupId))) && fine(a.steps)),
    funnels: p.funnels.map((f) => ({ ...f, steps: f.steps.filter((s) => s.kind !== 'form' || forms.has(s.formId)) })).filter((f) => f.steps.length),
    ...(p.helpSite ? { helpSite: { ...p.helpSite, form: forms.has(p.helpSite.form) ? p.helpSite.form : '' } } : {}),
    actions: p.actions.map((a) => ({ ...a, questions: a.questions.map((q) => (q.listId && !lists.has(q.listId) ? { ...q, listId: undefined } : q)) })),
    pages: p.pages.map((x) => ({ ...x, ...(x.kind === 'link' ? { to: x.to && goes(x.to) ? x.to : '' } : {}), blocks: x.blocks.map((b) => (b.kind === 'button' && b.to && !goes(b.to) ? { ...b, to: '' } : b)) })),
  };
}

/** A set-up fit to use, holding only what's named here. Throws, in plain words, if it isn't one. */
export function cleanSetup(raw: unknown): SetupFile {
  const r = obj(raw), p = obj(r.parts);
  if (typeof r.biscuitSetup !== 'number') throw new Error('That isn’t a set-up saved by Biscuit CRM.');
  if (r.biscuitSetup !== 1) throw new Error('That was saved by a newer Biscuit CRM. Reload this page to update, then try again.');
  const settings = p.settings && typeof p.settings === 'object' ? normaliseStructure(p.settings) : null;
  const kinds = new Set<string>(TRIGGERS.map((t) => t.kind)), stops = new Set<string>(STOPS.map((s) => s.kind));
  const parts: SetupParts = {
    // Several sites needs their names, and those stay behind.
    ...(settings ? { settings: { ...Object.fromEntries(SETTINGS.flatMap((k) => (settings[k] === undefined ? [] : [[k, settings[k]]]))), ...(settings.shape === 'multi_site' ? { shape: 'hierarchical' } : {}),
      quotes: { prefix: line(settings.quotes.prefix, 6) || 'Q', validityDays: whole(settings.quotes.validityDays, 1, 365, 30), depositPct: Number.isFinite(settings.quotes.depositPct) ? settings.quotes.depositPct : 0, terms: long(settings.quotes.terms, 10_000) },
      orders: { types: settings.orders.types, partShipments: settings.orders.partShipments !== false, ...(Number.isFinite(settings.orders.customerPoOver) ? { customerPoOver: settings.orders.customerPoOver } : {}) },
      rules: settings.rules.map(({ kind, threshold, rank }) => ({ kind, threshold, rank })) } as SetupSettings } : {}),
    groups: byId(p.groups, MOST.groups).flatMap((g) => { const rules = list(g.rules, 10).map(cleanRule); return rules.length && rules.every(Boolean) ? [{ id: g.id, name: line(g.name, 120) || 'Group', match: g.match === 'any' ? 'any' as const : 'all' as const, rules: rules as Rule[] }] : []; }),
    templates: list(p.templates, MOST.templates).map((t) => ({ category: line(t.category, 80), title: line(t.title, 200), subject: line(t.subject, 300), body: long(t.body, 20_000) })).filter((t) => t.title || t.body),
    actions: list(p.actions, MOST.actions).flatMap((x) => { const a = cleanAction(x); return a && !a.removed && !a.suggestedBy && a.scope === 'team' && (FORM_ID.test(a.id) || /^starter-[a-z0-9-]{1,30}$/.test(a.id)) ? [a] : []; }),
    lists: byId(p.lists, MOST.lists).flatMap((x) => { const l = cleanList(x); return l ? [{ ...l, rows: [] }] : []; }),
    automations: byId(p.automations, MOST.automations).flatMap((a) => {
      const t = obj(a.trigger), steps = cleanAutoSteps(a.steps, { n: MAX_STEPS }), stopWhen = (Array.isArray(a.stopWhen) ? a.stopWhen : []).filter((s: unknown) => stops.has(String(s)));
      if (!steps || !kinds.has(String(t.kind)) || (t.stage !== undefined && !STAGES.includes(t.stage))) return [];
      return [{ id: a.id, name: line(a.name, 120) || 'Automation', trigger: { kind: t.kind, ...(t.stage ? { stage: t.stage } : {}), ...(FORM_ID.test(String(t.groupId)) ? { groupId: t.groupId } : {}) }, steps, ...(stopWhen.length ? { stopWhen } : {}) }];
    }),
    // A test that was running, and what it came to, is about that business's visitors.
    forms: byId(p.forms, MOST.forms).map((f) => { const { test: _, booking, result, ...form } = cleanForm(f).form, b = booking && cleanBooking({ ...booking, zone: undefined, country: undefined, where: '', holidays: [], daysOff: [] }, line).booking; return { ...form, ...(b ? { booking: b } : {}), ...(result ? { result: withoutPrices(result) } : {}), privacyUrl: '', id: f.id, name: line(f.name, 120) || form.title || 'Form', source: line(f.source, 80) || 'Website' }; }),
    // The last page's link goes to that business's payment or booking page. Left in, the next one's customers could pay the wrong people.
    funnels: byId(p.funnels, MOST.funnels).map((f) => { const { funnel } = cleanFunnel(f); return { ...funnel, steps: funnel.steps.map((s) => (s.kind === 'link' ? { ...s, url: '' } : s)), id: f.id, name: line(f.name, 120) || 'Funnel' }; }),
    surveys: byId(p.surveys, MOST.surveys).map((s) => ({ ...cleanSurvey(s).survey, privacyUrl: '', id: s.id, subject: line(s.subject, 300), message: long(s.message, 5000) })),
    articles: list(p.articles, MOST.articles).map((a) => ({ ...cleanArticle(a).article, updated: '' })).filter((a) => a.title || a.body),
    ...(p.helpSite && typeof p.helpSite === 'object' ? { helpSite: cleanSite(p.helpSite).site } : {}),
    courses: list(p.courses, MOST.courses).map((c) => { const { title, about, inOrder, lessons, certificate } = cleanCourse({ ...c, sale: undefined }).course, blanks = (Array.isArray(c.blanks) ? c.blanks : []).filter((b: unknown) => typeof b === 'string').slice(0, 60).map((b: string) => line(b, 200)); return { title, about, inOrder, lessons: lessons.filter((l) => PORTAL_ID.test(l.id)), ...(certificate ? { certificate } : {}), ...(blanks.length ? { blanks } : {}) }; }).filter((c) => c.lessons.length),
    files: list(p.files, MOST.files).filter((f) => PORTAL_ID.test(String(f.id)) && typeof f.data === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(f.data)).map((f) => ({ id: f.id, data: f.data })),
    ...(p.site && typeof p.site === 'object' ? { site: { tagline: line(p.site.tagline, 200), style: STYLES.includes(p.site.style) ? p.site.style : 'clean', font: FONTS.includes(p.site.font) ? p.site.font : 'plain', colour: goodColour(p.site.colour) ? p.site.colour : '#1d4ed8' } } : {}),
    pages: p.site && typeof p.site === 'object' ? cleanPages(p.pages) : [],
    pics: byId(p.pics, MOST.pics).filter((x) => typeof x.data === 'string' && x.data.length <= 1_500_000 && safePic(x.data)).map((x) => ({ id: x.id, data: x.data, alt: line(x.alt, 300) })),
  };
  return {
    biscuitSetup: 1, id: FORM_ID.test(String(r.id)) ? r.id : '', name: line(r.name, 80) || 'Set-up', about: line(r.about, 300), madeAt: typeof r.madeAt === 'string' && !Number.isNaN(Date.parse(r.madeAt)) ? new Date(r.madeAt).toISOString() : EPOCH,
    from: line(r.from, 120), currency: /^[A-Z]{3}$/.test(String(r.currency)) ? r.currency : 'GBP', parts: settleLinks(settlePictures(parts)),
  };
}

/** How many of each there are, for the list people read before they save or use one. */
export function contents(p: SetupParts): { part: Part; n: number }[] {
  const n: Record<Part, number> = { settings: p.settings ? 1 : 0, groups: p.groups.length, templates: p.templates.length, actions: p.actions.length, automations: p.automations.length, forms: p.forms.length, funnels: p.funnels.length, surveys: p.surveys.length, help: p.articles.length, courses: p.courses.length, website: p.site ? p.pages.length : 0 };
  return ALL_PARTS.filter((k) => n[k]).map((part) => ({ part, n: n[part] }));
}

// ---------------------------------------------------------- the next business's

export interface Brand {
  name: string;
  colour: string;
  privacyUrl: string;
  /** For the foot of a website. */
  legal: Legal;
}
/** Never words anybody reads. */
const SKIP = new Set(['id', 'kind', 'key', 'colour', 'data', 'formId', 'groupId', 'listId', 'field', 'to', 'hero', 'pics', 'updatedAt', 'createdAt', 'style', 'font', 'shortcut', 'link', 'url', 'type', 'sum', 'on', 'slug', 'source', 'files', 'answer']);
/** Every piece of writing in it, changed or just looked at. */
function each<T>(v: T, f: (s: string) => string): T {
  if (typeof v === 'string') return f(v) as T;
  if (Array.isArray(v)) return v.map((x) => each(x, f)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SKIP.has(k) ? x : each(x, f)])) as T;
  return v;
}
const safe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Their name wherever it's a whole word, however it's in capitals. "Ace" isn't in "Palace". */
const named = (name: string) => (name.trim().length >= 2 ? new RegExp(`(?<![\\p{L}\\p{N}])${safe(name.trim())}(?![\\p{L}\\p{N}])`, 'giu') : null);

/** The same set-up, saying it's from the next business. */
export function rebrand(s: SetupFile, b: Brand): { parts: SetupParts; swapped: number } {
  let swapped = 0;
  const old = named(s.from), same = s.from.trim().toLowerCase() === b.name.trim().toLowerCase();
  const swap = (t: string) => (old && !same ? t.replace(old, () => { swapped++; return b.name; }) : t);
  const oldSlug = slugOf(s.from), newSlug = slugOf(b.name);
  // The business's name has a box of its own on each page. Those aren't counted: they're always filled in.
  const own = <T extends { business: string }>(x: T): T => { const { business: _, ...rest } = x; return { ...each(rest, swap), business: b.name } as unknown as T; };
  const { forms, funnels, surveys, helpSite, pages, site, ...rest } = s.parts;
  const parts: SetupParts = {
    ...each(rest, swap),
    forms: forms.map((f) => ({ ...own(f), colour: b.colour, privacyUrl: b.privacyUrl, ...(f.booking ? { booking: { ...f.booking, ...clockHere() } } : {}) })),
    funnels: funnels.map((f) => ({ ...own(f), colour: b.colour })),
    surveys: surveys.map((x) => ({ ...own(x), colour: b.colour, privacyUrl: b.privacyUrl })),
    ...(helpSite ? { helpSite: { ...own(helpSite), colour: b.colour } } : {}),
    ...(site ? { site: { ...each(site, swap), colour: b.colour } } : {}),
    pages: pages.map((p) => ({ ...each(p, swap), slug: oldSlug && newSlug && !same ? `-${p.slug}-`.replace(`-${oldSlug}-`, `-${newSlug}-`).slice(1, -1).slice(0, 60).replace(/-+$/, '') : p.slug })),
  };
  return { parts, swapped };
}

/** The details at the foot of the website. Only what this business has already said about itself. */
export const detailsFor = (d: Pick<Details, 'name' | 'address' | 'email' | 'phone' | 'vat' | 'companyNumber'>, b: Brand): Details =>
  ({ ...d, name: d.name || b.name, legal: b.legal, owner: '', place: b.legal === 'company' && inUK() ? 'England and Wales' : '', office: b.legal === 'company' ? d.address : '', charity: '', addressOk: false });

// ------------------------------------------------------------ things to look at

export interface Look { kind: 'email' | 'phone' | 'link' | 'person'; text: string; part: Part; where: string }
const EMAIL = /[^\s@<>"'(),;:{}[\]]+@[^\s@<>"'(),;:{}[\]]+\.[a-z]{2,}/gi, PHONE = /(?<![\w£$€.])(?:\+|00|0)\d(?:[\s()-]?\d){8,13}(?!\w)/g, LINK = /(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi, NAME = /\p{L}[\p{L}'’-]+/gu;
const plainWords = (s: string) => ` ${s.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
/** A company's name as people write it: without Ltd or its like on the end. */
const shortName = (s: string) => { const w = plainWords(s).replace(/( (ltd|limited|llp|plc|inc|llc|cic|co))+ $/, ' '); return w.trim() ? w : plainWords(s); };
/** Written with a capital, so it's more likely to be the company than the word. */
const asName = (s: string, word: string) => (s.replace(/[’']/g, '').match(/[\p{L}\p{N}]+/gu) ?? []).some((w) => w.toLowerCase() === word && w[0] !== w[0].toLowerCase());
/** Email addresses, phone numbers, web links and customers' names left in the writing. `people` are the customers' names, in small letters, and `companies` their companies'. */
export function toCheck(p: SetupParts, people: Set<string> = new Set(), companies: Iterable<string> = []): Look[] {
  // One short word is too likely to be an ordinary one.
  const firms = new Map([...companies].map((c) => [shortName(c), c.trim()] as const).filter(([k]) => k.trim().includes(' ') || k.trim().length > 3));
  const out: Look[] = [], seen = new Set<string>(), firstTwo = new Set([...people].map((n) => (n.match(NAME) ?? []).slice(0, 2).join(' ')).filter((n) => n.includes(' ')));
  const add = (l: Look) => { const k = `${l.kind}|${l.text.toLowerCase()}|${l.part}|${l.where}`; if (!seen.has(k)) { seen.add(k); out.push(l); } };
  const look = (part: Part, where: string, v: unknown) => each(v, (s) => {
    for (const m of s.matchAll(LINK)) add({ kind: 'link', text: m[0].replace(/[.,!?]+$/, ''), part, where });
    const rest = s.replace(LINK, ' ');
    for (const m of rest.matchAll(EMAIL)) add({ kind: 'email', text: m[0], part, where });
    for (const m of rest.matchAll(PHONE)) add({ kind: 'phone', text: m[0].trim(), part, where });
    if (firstTwo.size) { const w = rest.match(NAME) ?? []; for (let i = 0; i + 1 < w.length; i++) if (firstTwo.has(`${w[i]} ${w[i + 1]}`.toLowerCase())) add({ kind: 'person', text: `${w[i]} ${w[i + 1]}`, part, where }); }
    if (firms.size) { const w = plainWords(rest); for (const [k, name] of firms) if (w.includes(k) && (k.trim().includes(' ') || asName(rest, k.trim()))) add({ kind: 'person', text: name, part, where }); }
    return s;
  });
  if (p.settings) look('settings', 'Business set-up', p.settings);
  for (const x of p.groups) look('groups', x.name, x);
  for (const x of p.templates) look('templates', x.title, x);
  for (const x of p.actions) look('actions', x.name, x);
  for (const x of p.lists) look('actions', x.name, x);
  for (const x of p.automations) look('automations', x.name, x);
  for (const x of p.forms) look('forms', x.name, x);
  for (const x of p.funnels) look('funnels', x.name, x);
  for (const x of p.surveys) look('surveys', x.title, x);
  for (const x of p.articles) look('help', x.title, x);
  if (p.helpSite) look('help', 'The help page', p.helpSite);
  for (const c of p.courses) for (const l of c.lessons) { look('courses', `${c.title}: ${l.title}`, l); if (l.link) add({ kind: 'link', text: l.link, part: 'courses', where: `${c.title}: ${l.title}` }); }
  if (p.site) look('website', 'The website', p.site);
  for (const x of p.pages) look('website', x.title, x);
  return out;
}
