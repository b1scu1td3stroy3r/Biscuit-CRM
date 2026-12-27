// packages/storage/src/callReview.ts
//
// What a call's transcript shows: who spoke how much, which parts of the
// scorecard were covered, signs a deal is at risk, and what to work on.
// Plain rules over the words, run on this computer. Every mark points at the
// words it came from, and it's a prompt for a person, not a verdict: words can
// be misheard, and something can be done well without any of these phrases.

export type Who = 'us' | 'them' | 'unknown';
export interface Line { who: Who; text: string; /** Seconds from the start. */ at?: number; end?: number }
export interface Span { who: Who; from: number; to: number }

export const RESULTS = { yes: 'Yes', partly: 'Partly', no: 'Not heard', na: 'Didn’t come up' } as const;
export type Result = keyof typeof RESULTS;

export interface Criterion {
  id: string;
  label: string;
  points: number;
  /** Who has to say it. */
  side: 'us' | 'either';
  /** Any one counts. `*` stands for up to four words. */
  phrases: string[];
  /** Something to try next time. */
  tip: string;
  /** Only counts if they raised an objection. */
  ifObjection?: boolean;
  /** Needs a day or time as well, or it's only partly done. */
  needsWhen?: boolean;
}
export interface Scorecard { id: string; type: 'card'; name: string; criteria: Criterion[]; updatedAt: string; by?: string }
export interface CallRules { id: string; type: 'rules'; /** Days to keep the words of a call. */ keepDays: number; competitors: string[]; updatedAt: string }

export const KEEP_DAYS = 90, KEEP_SCORES_DAYS = 365;
const START = '2026-12-27T00:00:00.000Z';
const c = (id: string, label: string, points: number, tip: string, phrases: string[], more: Partial<Criterion> = {}): Criterion => ({ id, label, points, side: 'us', tip, phrases, ...more });

export const SALES_CARD: Scorecard = {
  id: 'card-sales', type: 'card', name: 'Sales call', updatedAt: START, criteria: [
    c('needs', 'Asked what they need', 25, '“What’s made you look at this now?”', ['what are you looking for', 'what do you need', 'what are you using', 'how do you * at the moment', 'what * problem', 'what made you', 'whats made you', 'tell me about', 'tell me * more about', 'whats important', 'what matters', 'what would you like', 'what are you hoping', 'biggest challenge', 'how are you currently', 'what happens at the moment']),
    c('budget', 'Asked about budget', 15, '“Have you got a figure in mind for this?”', ['budget', 'figure in mind', 'how much are you * spending', 'how much are you * paying', 'what are you paying', 'looking to spend', 'price range']),
    c('decision', 'Found out who decides', 15, '“Besides you, who else needs to be happy with this?”', ['who else', 'who makes the', 'who decides', 'who signs', 'who * sign off', 'anyone else involved', 'anybody else involved', 'your decision', 'decision maker', 'who would need to', 'who needs to approve']),
    c('benefits', 'Explained how it helps them', 15, '“You said … so this would mean …”', ['which means', 'that means', 'so you can', 'so you wont', 'it will save you', 'itll save you', 'save you * time', 'save you * money', 'the benefit', 'help you', 'so that you']),
    c('objections', 'Dealt with their concerns', 15, '“I can see why. Is it the price itself, or whether it’s worth it?”', ['i understand', 'i can see why', 'thats fair', 'that makes sense', 'good question', 'a lot of * customers', 'the reason', 'what if we', 'would it help', 'let me explain', 'is it the'], { ifObjection: true }),
    c('next', 'Agreed a next step, with a date', 15, '“Shall I ring you on Thursday at ten, once you’ve read it?”', ['ill send', 'i will send', 'ill email', 'i will email', 'ill call', 'i will call', 'ill ring', 'i will ring', 'ill give you a * call', 'ill get * over to you', 'speak to you', 'speak again', 'book * in', 'shall we * meet', 'follow up', 'next step', 'ill get back to you', 'put * in the diary'], { side: 'either', needsWhen: true }),
  ],
};
export const SERVICE_CARD: Scorecard = {
  id: 'card-service', type: 'card', name: 'Customer service call', updatedAt: START, criteria: [
    c('greeting', 'Said who they are', 10, '“Hello, you’re through to Sam at …”', ['youre through to', 'you are through to', 'youre speaking to', 'youre speaking with', 'my name is', 'my names', 'this is * from', 'speaking how can i', 'its * from', 'its * calling']),
    c('understand', 'Checked they’d understood the problem', 25, '“So I’ve got this right: …”', ['so i understand', 'just to check', 'just to confirm', 'have i got that right', 'so * youre saying', 'what happened', 'when did', 'can you tell me', 'could you tell me', 'let me make sure', 'what seems to be']),
    c('care', 'Showed they cared', 15, '“I’m sorry, that’s not what we want for you.”', ['im sorry', 'i am sorry', 'sorry to hear', 'sorry about', 'i apologise', 'i understand', 'must be frustrating', 'appreciate your patience', 'thank you for * telling']),
    c('answer', 'Said what will be done', 25, '“Here’s what I’ll do now …”', ['ill get', 'i will get', 'ill sort', 'what ill do', 'what i can do', 'what we can do', 'well send', 'we will send', 'ill arrange', 'ive arranged', 'well replace', 'well refund', 'ill refund', 'ill send', 'thats now', 'ive done', 'ive sent', 'ive sorted']),
    c('check', 'Checked they were happy', 10, '“Does that sort it for you?”', ['anything else', 'does that help', 'are you happy', 'is that ok', 'is that okay', 'is that all right', 'is that alright', 'sort it for you', 'does that work', 'does that sound']),
    c('next', 'Said when it’ll happen', 15, '“You’ll have it by Thursday. If not, ring me.”', ['by', 'youll have', 'youll get', 'youll hear', 'ill call', 'ill ring', 'ill email', 'ill let you know', 'itll be', 'it will be', 'should be', 'with you'], { needsWhen: true }),
  ],
};
export const STARTER_CARDS = [SALES_CARD, SERVICE_CARD];

// ------------------------------------------------------------------ matching

/** Lower case, no punctuation, no apostrophes: speech recognition writes “I’ll” and “Ill” alike. */
export const plain = (s: string) => s.toLowerCase().replace(/['’`]/g, '').replace(/[^\p{L}\p{N}£$%]+/gu, ' ').trim();
const patterns = new Map<string, RegExp | null>();
function pattern(phrase: string): RegExp | null {
  let p = patterns.get(phrase);
  if (p !== undefined) return p;
  const words = phrase.split('*').map(plain).filter(Boolean);
  p = words.length ? new RegExp(`(?:^| )${words.map((w) => w.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join(' (?:[^ ]+ ){0,4}')}(?= |$)`, 'u') : null;
  if (patterns.size > 2000) patterns.clear();
  patterns.set(phrase, p);
  return p;
}
const says = (text: string, phrases: string[]) => phrases.some((p) => pattern(p)?.test(text));
const WHEN = /(?:^| )(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow)s?|tonight|this (?:morning|afternoon|evening|week|month)|next (?:week|month|year)|end of (?:the |this )?(?:day|week|month)|in (?:an?|one|two|three|a few|a couple of|\d+) (?:minutes?|hours?|days?|weeks?)|within (?:an?|one|two|three|\d+) (?:minutes?|hours?|days?|weeks?)|january|february|march|april|june|july|august|september|october|november|december|(?:of|in|\d+(?:st|nd|rd|th)?) may|\d{1,2}(?:st|nd|rd|th)|(?:at|by) (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|noon|lunch(?:time)?))(?= |$)/;
export const words = (s: string) => { const p = plain(s); return p ? p.split(' ').length : 0; };

/** A name, however speech recognition splits it: “Fastprint” is often written down as “fast print”. Short ones have to match as they are. */
function namesIt(text: string, name: string): boolean {
  if (says(text, [name])) return true;
  const want = plain(name).replace(/ /g, ''), heard = text.split(' ');
  if (want.length < 6) return false;
  return heard.some((_, i) => { let run = ''; for (let n = i; n < heard.length && run.length < want.length; n++) run += heard[n]; return run === want; });
}

// ------------------------------------------------------------------- signals

export const SIGNALS = {
  competitor: { label: 'Mentioned a competitor', risk: 2 },
  price: { label: 'Worried about price', risk: 1 },
  objection: { label: 'Has doubts', risk: 2 },
  decider: { label: 'Someone else decides', risk: 1 },
  delay: { label: 'Not in a hurry', risk: 1 },
  buying: { label: 'Sounds ready to buy', risk: -2 },
} as const;
export type SignalKind = keyof typeof SIGNALS;
export interface Signal { kind: SignalKind; line: number; word?: string }

const THEY_SAY: Record<Exclude<SignalKind, 'competitor'>, string[]> = {
  price: ['too expensive', 'bit expensive', 'quite expensive', 'very expensive', 'more expensive', 'too much money', 'cheaper', 'over * budget', 'out of * budget', 'cant afford', 'cannot afford', 'any discount', 'a discount', 'better price', 'lower price', 'thats a lot', 'costs too much', 'price is * high', 'more than * expected', 'more than we wanted'],
  objection: ['not interested', 'not sure', 'not convinced', 'happy with who', 'happy with what', 'happy with our', 'already have a', 'already got a', 'already use', 'need to think', 'think about it', 'have a think', 'not for us', 'dont need', 'bad experience', 'let down before', 'worried about', 'concerned about', 'my concern'],
  decider: ['ask my', 'check with my', 'speak to my', 'talk to my', 'run it past', 'run it by', 'my boss', 'my manager', 'my director', 'my business partner', 'the board', 'the owner', 'head office', 'not my decision', 'isnt my decision', 'get approval', 'sign it off', 'sign off'],
  delay: ['next year', 'not right now', 'not at the moment', 'no rush', 'not in a rush', 'no hurry', 'in a few months', 'after christmas', 'after the summer', 'maybe later', 'call me back in', 'try me again', 'when things * quieter'],
  buying: ['when can you start', 'when could you start', 'how soon can you', 'how do i order', 'how do we order', 'place an order', 'send me the invoice', 'send the invoice', 'send me the contract', 'lets go ahead', 'lets do it', 'want to go ahead', 'happy to go ahead', 'like to go ahead', 'sign me up', 'how do i pay', 'where do i sign'],
};

/** What the customer said that matters to the deal. Each kind once per line. */
export function findSignals(lines: Line[], competitors: string[] = []): Signal[] {
  const out: Signal[] = [];
  lines.forEach((l, line) => {
    const t = plain(l.text);
    if (l.who !== 'us') for (const k of Object.keys(THEY_SAY) as (keyof typeof THEY_SAY)[]) if (says(t, THEY_SAY[k])) out.push({ kind: k, line });
    // Whoever brought them up. Asking “who else are you looking at?” gets a name back.
    const name = competitors.find((n) => n.trim() && namesIt(t, n.replace(/\*/g, '')));
    if (name) out.push({ kind: 'competitor', line, word: name });
  });
  return out;
}

export interface Risk { level: 'high' | 'some' | 'none'; reasons: string[]; codes: string[] }
/** Counts each kind once, however often it came up. */
export function dealRisk(signals: Signal[], nextStep?: Result): Risk {
  const kinds = [...new Set(signals.map((s) => s.kind))].filter((k) => Object.hasOwn(SIGNALS, k)), bad = kinds.filter((k) => SIGNALS[k].risk > 0);
  const none = nextStep === 'no', vague = nextStep === 'partly';
  const n = kinds.reduce((a, k) => a + SIGNALS[k].risk, 0) + (none ? 2 : vague ? 1 : 0);
  return {
    level: n >= 3 ? 'high' : n >= 1 && (bad.length || none) ? 'some' : 'none',
    reasons: [...bad.map((k) => SIGNALS[k].label), ...(none ? ['No next step agreed'] : vague ? ['Next step has no date'] : [])],
    codes: [...bad, ...(none ? ['nonext'] : [])],
  };
}
/** For lead scores and lists, which only keep the codes. */
export const RISK_LABEL: Record<string, string> = { ...Object.fromEntries(Object.entries(SIGNALS).filter(([, s]) => s.risk > 0).map(([k, s]) => [k, s.label])), nonext: 'No next step agreed' };

// ------------------------------------------------------------------- scoring

export interface Mark { id: string; result: Result; /** Where in the transcript. */ line?: number; by: 'words' | 'ai' | 'person'; note?: string }
/** Fewer words than this says nothing about how a call went. */
export const ENOUGH_WORDS = 60;
export const enough = (lines: Line[]) => lines.reduce((n, l) => n + words(l.text), 0) >= ENOUGH_WORDS;

export function markCall(lines: Line[], card: Pick<Scorecard, 'criteria'>, signals: Signal[]): Mark[] {
  const said = lines.map((l) => plain(l.text)), objected = signals.some((s) => s.kind === 'price' || s.kind === 'objection');
  const firstObjection = Math.min(...signals.filter((s) => s.kind === 'price' || s.kind === 'objection').map((s) => s.line));
  return card.criteria.map((k): Mark => {
    if (k.ifObjection && !objected) return { id: k.id, result: 'na', by: 'words' };
    let theirs: number | undefined, dateless: number | undefined;
    for (let i = k.ifObjection ? firstObjection : 0; i < lines.length; i++) {
      if (!says(said[i], k.phrases)) continue;
      if (k.side === 'us' && lines[i].who === 'them') { theirs ??= i; continue; }
      // A day in the line before or after counts: “Thursday?” “Great, I’ll ring you.”
      if (k.needsWhen && ![said[i - 1], said[i], said[i + 1]].some((t) => t && WHEN.test(t))) { dateless ??= i; continue; }
      return { id: k.id, result: 'yes', line: i, by: 'words' };
    }
    if (dateless !== undefined) return { id: k.id, result: 'partly', line: dateless, by: 'words', note: 'No day or time was heard' };
    if (theirs !== undefined) return { id: k.id, result: 'partly', line: theirs, by: 'words', note: 'They brought it up' };
    return { id: k.id, result: 'no', by: 'words' };
  });
}

const WORTH: Record<Result, number> = { yes: 1, partly: 0.5, no: 0, na: 0 };
/** Out of 100, leaving out anything that didn't come up. Null if nothing counts. */
export function scoreOf(marks: Pick<Mark, 'id' | 'result'>[], card: Pick<Scorecard, 'criteria'>): number | null {
  let got = 0, of = 0;
  for (const k of card.criteria) {
    const m = marks.find((x) => x.id === k.id);
    if (!m || m.result === 'na') continue;
    got += k.points * WORTH[m.result]; of += k.points;
  }
  return of ? Math.round((got / of) * 100) : null;
}

export function cardProblems(card: Pick<Scorecard, 'name' | 'criteria'>): string[] {
  return [
    ...(card.name.trim() ? [] : ['Give the scorecard a name.']),
    ...(card.criteria.length ? [] : ['Add at least one thing to look for.']),
    ...card.criteria.flatMap((k, i) => [
      ...(k.label.trim() ? [] : [`Say what number ${i + 1} is looking for.`]),
      ...(k.phrases.some((p) => plain(p.replace(/\*/g, ' '))) ? [] : [`Add some words to listen for under “${k.label.trim() || i + 1}”.`]),
      ...(Number.isInteger(k.points) && k.points >= 1 && k.points <= 100 ? [] : [`“${k.label.trim() || i + 1}” needs points from 1 to 100.`]),
    ]),
  ];
}

// ------------------------------------------------------------------- figures

export interface Figures {
  /** Our share of the talking, out of 100. */
  share?: number;
  /** Whether that's from time spoken or, without times, the number of words. */
  basis?: 'time' | 'words';
  seconds?: number;
  /** Longest we spoke without them saying anything, in seconds. */
  longest?: number;
  /** Times we started while they were talking, and they carried on. */
  interruptions?: number;
  interrupted?: number;
  /** Roughly how many questions we asked. */
  questions: number;
  wordsPerMinute?: number;
}

const ASKS = /(?:^| )(?:(?:who|what|when|where|why|how|which)(?: (?!is$)[^ ]+)? (?:are|is|do|does|did|would|will|can|could|should|have|has|made|else|happened)|(?:whats|whos|hows|wheres)|(?:do|did|are|can|could|would|will|have|were) you|(?:is|are|does|did|would) (?:there|it|that|this|they|he|she|everyone|anyone)|(?:can|could|may|shall|should) (?:i|we)|(?:what|how) about)(?= )/g;
const sentences = (s: string) => s.split(/(?<=[.?!])\s+/).map((x) => x.trim()).filter(Boolean);
/** Speech recognition often leaves out question marks, so without any punctuation it goes by how questions start. */
function questionsIn(s: string): number {
  if (/[.?!]$/.test(s)) return s.endsWith('?') ? 1 : 0;
  // “How many do you need” is one question, so starts close together count once.
  const t = plain(s);
  let n = 0, last = -99;
  for (const m of t.matchAll(ASKS)) { const at = t.slice(0, m.index).split(' ').length; if (at - last > 4) n++; last = at; }
  return n;
}

export function spansOf(lines: Line[]): Span[] {
  return lines.flatMap((l) => (l.at !== undefined && l.end !== undefined && l.end > l.at ? [{ who: l.who, from: l.at, to: l.end }] : []));
}
/** Joins one side's bits of speech separated by less than `gap` seconds. */
function joined(spans: Span[], who: Who, gap: number): Span[] {
  const out: Span[] = [];
  for (const s of spans.filter((x) => x.who === who).sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && s.from - last.to < gap) last.to = Math.max(last.to, s.to); else out.push({ ...s });
  }
  return out;
}
const cutsIn = (mine: Span[], other: Span[]) => mine.filter((m) => m.to - m.from >= 1 && other.some((o) => o.from < m.from - 0.3 && o.to > m.from + 0.6)).length;

/** `spans` are when each side was speaking, from the sound itself if we have it. */
export function figuresOf(lines: Line[], spans: Span[] = spansOf(lines), seconds?: number): Figures {
  const ours = lines.filter((l) => l.who === 'us'), theirs = lines.filter((l) => l.who === 'them');
  const questions = ours.flatMap((l) => sentences(l.text)).reduce((a, x) => a + questionsIn(x), 0);
  const n = (ls: Line[]) => ls.reduce((a, l) => a + words(l.text), 0), usWords = n(ours), themWords = n(theirs);
  if (!usWords || !themWords) return { questions, seconds };
  const us = joined(spans, 'us', 0.7), them = joined(spans, 'them', 0.7), total = (s: Span[]) => s.reduce((a, x) => a + x.to - x.from, 0), usT = total(us), themT = total(them);
  if (!usT || !themT) return { questions, seconds, share: Math.round((usWords / (usWords + themWords)) * 100), basis: 'words' };
  let longest = 0, run: Span | null = null;
  for (const s of [...us, ...them.filter((x) => x.to - x.from >= 1)].sort((a, b) => a.from - b.from)) {
    if (s.who === 'them') { run = null; continue; }
    run = run ? { ...run, to: Math.max(run.to, s.to) } : { ...s };
    longest = Math.max(longest, run.to - run.from);
  }
  return {
    questions, seconds: seconds ?? Math.max(...spans.map((s) => s.to)), share: Math.round((usT / (usT + themT)) * 100), basis: 'time', longest: Math.round(longest),
    interruptions: cutsIn(us, them), interrupted: cutsIn(them, us), ...(usT >= 30 ? { wordsPerMinute: Math.round(usWords / (usT / 60)) } : {}),
  };
}

/**
 * Turns loudness into when someone was speaking. The room's own noise is
 * learned as it goes, so a fan or a hiss doesn't count as talking.
 */
export class SpeechMeter {
  readonly spans: { from: number; to: number }[] = [];
  private floor = 0.01;
  push(level: number, t: number, length: number) {
    this.floor = level < this.floor ? level : this.floor + (level - this.floor) * 0.0005;
    if (level <= Math.max(0.008, this.floor * 3)) return;
    const last = this.spans.at(-1);
    if (last && t - last.to < 0.4) last.to = t + length; else this.spans.push({ from: t, to: t + length });
  }
  /** Seconds of speech between two times. */
  between(from: number, to: number) { return this.spans.reduce((a, s) => a + Math.max(0, Math.min(to, s.to) - Math.max(from, s.from)), 0); }
}

/** Without headphones the microphone hears the other person too, so their words come back as ours. */
export function dropEchoes(lines: Line[]): Line[] {
  const theirs = lines.filter((l) => l.who === 'them').map((l) => ({ at: l.at ?? 0, w: new Set(plain(l.text).split(' ')) }));
  return lines.filter((l) => {
    if (l.who !== 'us' || l.at === undefined) return true;
    const w = plain(l.text).split(' ');
    return w.length < 4 || !theirs.some((t) => Math.abs(t.at - l.at!) < 5 && w.filter((x) => t.w.has(x)).length / w.length >= 0.8);
  });
}

// ----------------------------------------------------- what to do about it all

export interface Action { text: string; by: 'us' | 'them'; line?: number; /** The task made from it. */ taskId?: string }
const PROMISE = /(?:^| )(?:ill|i will|well|we will|im going to|were going to|let me)(?: [^ ]+){0,3}? (?:send|email|call|ring|phone|book|check|find|get|arrange|quote|speak|sort|look|chase|confirm|drop|pop|put|order|refund|replace|ask|let you know)(?= |$)/;
const REQUEST = /(?:^| )(?:can|could|would|will) you(?: [^ ]+){0,2}? (?:send|email|call|ring|phone|book|check|find|get|arrange|quote|chase|confirm)(?= |$)/;
const same = (a: string, b: string) => { const x = new Set(plain(a).split(' ')), y = plain(b).split(' '); return y.filter((w) => x.has(w)).length / Math.max(x.size, y.length) >= 0.7; };

/** What each side said they'd do. */
export function findActions(lines: Line[]): Action[] {
  const out: Action[] = [];
  lines.forEach((l, line) => {
    if (l.who === 'unknown') return;
    for (const s of sentences(l.text)) {
      const t = plain(s), by = PROMISE.test(t) ? l.who : REQUEST.test(t) ? (l.who === 'us' ? 'them' : 'us') : null;
      if (by && words(s) >= 4 && !out.some((a) => a.by === by && same(a.text, s))) out.push({ text: s.length > 200 ? `${s.slice(0, 199)}…` : s, by, line });
    }
  });
  return out.slice(0, 12);
}

export interface Coaching { good: { text: string; line?: number }[]; improve: { text: string; tip?: string; line?: number }[]; moments: { line: number; why: string }[] }
const minutes = (s: number) => (s >= 90 ? `${Math.round(s / 60)} minutes` : `${s} seconds`);

export function coach(lines: Line[], card: Pick<Scorecard, 'criteria'>, marks: Mark[], f: Figures, signals: Signal[]): Coaching {
  const of = (r: Result) => card.criteria.flatMap((k) => { const m = marks.find((x) => x.id === k.id); return m?.result === r ? [{ k, m }] : []; }).sort((a, b) => b.k.points - a.k.points);
  const good: Coaching['good'] = of('yes').map(({ k, m }) => ({ text: k.label, line: m.line }));
  const improve: Coaching['improve'] = [...of('no').map(({ k, m }) => ({ text: `${k.label}: not heard`, tip: k.tip, line: m.line })), ...of('partly').map(({ k, m }) => ({ text: `${k.label}: partly${m.note ? `. ${m.note}` : ''}`, tip: k.tip, line: m.line }))];
  if (enough(lines)) {
    if (f.share !== undefined && f.share > 65) improve.push({ text: `Did ${f.share}% of the talking`, tip: 'Ask something open, then wait. Leave a gap longer than feels comfortable.' });
    else if (f.share !== undefined && f.share >= 35 && f.share <= 55) good.push({ text: `Left them room to talk (${100 - f.share}% was theirs)` });
    if ((f.longest ?? 0) > 120) improve.push({ text: `Spoke for ${minutes(f.longest!)} without a break`, tip: 'Stop after each point: “How does that sound for you?”' });
    if ((f.interruptions ?? 0) >= 3) improve.push({ text: `Started talking over them ${f.interruptions} times`, tip: 'Count to two after they finish before you answer.' });
    if (f.share !== undefined && f.questions < 3) improve.push({ text: f.questions ? `Asked ${f.questions === 1 ? 'one question' : 'two questions'}` : 'Asked no questions that were heard', tip: 'Have three open questions ready before you dial.' });
    else if (f.questions >= 8) good.push({ text: `Asked plenty of questions (about ${f.questions})` });
  }
  const seen = new Set<string>(), moments = signals.filter((s) => !seen.has(s.kind) && !!seen.add(s.kind)).map((s) => ({ line: s.line, why: s.word ? `${SIGNALS[s.kind].label}: ${s.word}` : SIGNALS[s.kind].label }));
  return { good, improve, moments: moments.sort((a, b) => a.line - b.line) };
}

/** Made from what was found, for when there's no AI to write one. */
export function plainSummary(f: Figures, signals: Signal[], actions: Action[], next?: Result): string {
  const kinds = [...new Set(signals.map((s) => s.kind))], names = [...new Set(signals.flatMap((s) => s.word ?? []))];
  const ours = actions.filter((a) => a.by === 'us').length, theirs = actions.length - ours;
  return [
    f.seconds ? `${f.seconds < 90 ? `${Math.round(f.seconds)}-second` : `${Math.round(f.seconds / 60)}-minute`} call.` : '',
    kinds.length ? `Came up: ${kinds.map((k) => (k === 'competitor' && names.length ? `${SIGNALS[k].label.toLowerCase()} (${names.join(', ')})` : SIGNALS[k].label.toLowerCase())).join('; ')}.` : '',
    actions.length ? `${[ours ? `${ours} thing${ours > 1 ? 's' : ''} for you to do` : '', theirs ? `${theirs} for them` : ''].filter(Boolean).join(', ')}.` : 'Nobody was heard promising anything.',
    next === 'yes' ? 'A next step was agreed.' : next === 'partly' ? 'The next step has no date yet.' : next === 'no' ? 'No next step was heard.' : '',
  ].filter(Boolean).join(' ');
}

/** During the call: at most two things worth saying next. */
export function livePrompts(lines: Line[], card: Pick<Scorecard, 'criteria'>, seconds: number, competitors: string[] = [], f?: Figures): { id: string; text: string; tip?: string }[] {
  const out: { id: string; text: string; tip?: string }[] = [], signals = findSignals(lines, competitors), marks = markCall(lines, card, signals);
  const fresh = signals.filter((s) => s.kind !== 'buying' && seconds - (lines[s.line].end ?? lines[s.line].at ?? 0) < 30).at(-1);
  if (fresh) out.push({ id: `heard-${fresh.kind}`, text: fresh.word ? `They mentioned ${fresh.word}` : SIGNALS[fresh.kind].label, tip: { competitor: 'Ask what they like about them.', price: 'Ask what they’re comparing it with.', objection: 'Ask what’s behind it before you answer.', decider: 'Offer to talk to both of them.', delay: 'Ask what would need to change.' }[fresh.kind as 'price'] });
  if (seconds > 120 && f?.share !== undefined && f.share > 70) out.push({ id: 'share', text: `You’ve done ${f.share}% of the talking`, tip: 'Ask something open, then wait.' });
  if (seconds > 45) for (const k of card.criteria) {
    const m = marks.find((x) => x.id === k.id);
    if ((m?.result === 'no' || m?.result === 'partly') && (!k.needsWhen || seconds > 150)) out.push({ id: k.id, text: m.result === 'partly' && m.note ? `${k.label}. ${m.note}` : k.label, tip: k.tip });
  }
  return out.slice(0, 2);
}

// --------------------------------------------------- transcripts from elsewhere

export const MAX_TRANSCRIPT = 2 * 1024 * 1024, MAX_LINES = 5000;
export interface Imported { lines: { name: string; text: string; at?: number; end?: number }[]; names: string[] }
const clock = (s: string) => { const p = s.replace(',', '.').split(':').map(Number); return p.some(Number.isNaN) ? undefined : p.reduce((a, x) => a * 60 + x, 0); };
const entities = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&#39;|&apos;/g, '’').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
/** Takes tags out until there are none left, so taking one out can't make another. */
const untag = (s: string) => { let was; do { was = s; s = s.replace(/<[^<>]*>/g, ''); } while (s !== was); return s; };
const T = '(?:\\d{1,2}:)?\\d{1,2}:\\d{2}(?:[.,]\\d{1,3})?';
const CUE = new RegExp(`^(${T})\\s*-->\\s*(${T})`);
const STAMPED = new RegExp(`^[[(]?(${T})[\\])]?\\s*[-–]?\\s*(.*)$`);
const NAMED = /^([\p{L}][\p{L}\p{M}\p{N} .'’()_&-]{0,59}?)\s*:\s+(.+)$/u;

/**
 * Reads a transcript from Teams, Zoom, Meet or a phone system: WebVTT, SRT, or
 * text with a name before each line. Nothing in it is trusted to be anything but words.
 */
export function readTranscript(raw: string): Imported {
  if (raw.length > MAX_TRANSCRIPT) throw new Error('That’s too long to be one call’s transcript.');
  const out: Imported['lines'] = [], rows = raw.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  let cue: { at?: number; end?: number } | null = null, name = '', stamp: number | undefined;
  const cues = rows.some((r) => CUE.test(r.trim()));
  const add = (who: string, text: string, t: { at?: number; end?: number }) => {
    const clean = entities(untag(text.slice(0, 20000))).replace(/\s+/g, ' ').trim().slice(0, 2000), n = entities(who).replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!clean) return;
    const last = out.at(-1);
    // One person's sentence often comes in pieces.
    if (last && last.name === n && n && (t.at === undefined || last.end === undefined || t.at - last.end < 1.5) && last.text.length + clean.length < 400 && !/[.?!]$/.test(last.text)) { last.text += ` ${clean}`; last.end = t.end ?? last.end; return; }
    if (out.length < MAX_LINES) out.push({ name: n, text: clean, ...t });
  };
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i].trim();
    if (cues) {
      const m = CUE.exec(r);
      if (m) { cue = { at: clock(m[1]), end: clock(m[2]) }; name = ''; continue; }
      if (!r) { cue = null; continue; }
      if (!cue) continue; // WEBVTT, NOTE, cue numbers
      const voice = /^<v(?:\.[^\s>]*)?\s+([^>]+)>(.*)$/.exec(r), said = voice ?? NAMED.exec(r);
      if (said) name = said[1];
      add(name, said ? said[2] : r, cue);
      continue;
    }
    if (!r || r === 'WEBVTT') continue;
    const s = STAMPED.exec(r), rest = s ? s[2].trim() : r;
    if (s) { stamp = clock(s[1]); if (!rest) continue; }
    const named = NAMED.exec(rest);
    if (named) { name = named[1]; add(name, named[2], { at: stamp }); }
    // “Sam Lee   0:12” or a name on its own line, with what they said underneath.
    else {
      const head = new RegExp(`^([\\p{L}][\\p{L}\\p{M} .'’-]{0,59}?)\\s+[[(]?(${T})[\\])]?$`, 'u').exec(rest);
      if (head) { name = head[1]; stamp = clock(head[2]); continue; }
      add(name, rest, { at: stamp });
    }
    stamp = undefined;
  }
  if (!out.length) throw new Error('There’s nothing said in that. Use the transcript file from your meeting or phone system, or paste the text.');
  return { lines: out, names: [...new Set(out.map((l) => l.name).filter(Boolean))].slice(0, 30) };
}

/** `ours` are the names on our side. Lines with no name stay unknown. */
export const toLines = (i: Imported, ours: string[]): Line[] => i.lines.map(({ name, ...l }) => ({ ...l, who: !name || !ours.length ? 'unknown' : ours.includes(name) ? 'us' : 'them' }));

// ------------------------------------------------------------------- examples

/** Takes out what would say who the customer is. A person still reads it before it's shared. */
export function hideDetails(text: string, names: (string | undefined)[]): string {
  let t = text.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]').replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[link]').replace(/\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b/gi, '[postcode]').replace(/\+?\d(?:[\s().-]?\d){5,}/g, '[number]');
  const list = [...new Set(names.flatMap((n) => { const x = (n || '').trim(); return x ? [x, ...x.split(/\s+/)] : []; }))].filter((x) => x.length > 2 && !/^(?:the|and|ltd|limited|plc|llp|group|company|services|for|mrs|miss)$/i.test(x)).sort((a, b) => b.length - a.length);
  for (const n of list) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'), '[customer]');
  return t.replace(/\[customer\](?: \[customer\])+/g, '[customer]');
}

export const showTime = (s?: number) => (s === undefined ? '' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
