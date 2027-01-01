// packages/storage/src/scamWords.ts
//
// What scammers ask for, in emails, texts and calls. The rules look at what is
// being asked, not how well it's written. Every pattern has a limit on how far
// it looks, so a hostile message can't make one run for minutes.
//
// These find warning signs. A message with none of them can still be a scam.

export type Level = 'danger' | 'warning' | 'info';
export interface Sign { id: string; level: Level; title: string; why: string; quote?: string }

interface Rule { id: string; level: Level; title: string; why: string; any: RegExp[]; /** Skipped where the sentence says they never do this. */ unlessDenied?: boolean; /** Only counts in a message that also talks about this. */ with?: RegExp }

const MONEY = /\b(pay|paid|payment|transfer|invoice|bank|account|refund|fine|owe|money)\b/;

const RULES: Rule[] = [
  {
    id: 'bank-change', level: 'danger', unlessDenied: true,
    title: 'Talks about new or changed bank details',
    why: 'This is how invoice fraud works. It can come from a real supplier’s real mailbox if a scammer has got into it. Ring them on a number you already had before paying.',
    any: [
      /\b(new|change[ds]?|changing|updat(?:e|ed|ing)|different|revised|amended)\b.{0,40}\b(bank(?:ing)?(?: account)?|payment|remittance) (details?|information|instructions?)/,
      /\b(bank(?:ing)?|account|payment|remittance) (details?|information|accounts?|instructions?)\b.{0,30}\b(changed|updated|switched|moved|revised|closed|frozen|under audit)\b/,
      /\b(pay|send|transfer|remit)\b.{0,50}\b(new|different|alternative|other) (bank )?account\b/,
      /\bchanged? (our )?banks?\b/,
    ],
  },
  {
    id: 'safe-account', level: 'danger', title: 'Asks you to move money to keep it safe',
    why: 'Banks and the police never ask this. A “safe account” belongs to the scammer.',
    any: [/\b(safe|secure|holding) (bank )?account\b/, /\b(move|transfer)\b.{0,30}\bmoney\b.{0,40}\b(safe|protect|secure)/],
  },
  {
    id: 'code', level: 'danger', unlessDenied: true, title: 'Asks for a one-time code or PIN',
    why: 'A code sent to you is only ever for you to type in yourself. Anyone asking for it is trying to get into your account.',
    any: [
      /\b(read|send|give|tell|share|forward|reply with|provide|confirm)\b.{0,40}\b(one.?time|security|verification|authentication|log.?in|6.?digit|six.?digit)\b.{0,15}\b(code|passcode|pin|number)\b/,
      /\b(read|give|tell|send)\b.{0,20}\b(the|that|your) (code|pin|passcode)\b/,
    ],
  },
  {
    id: 'remote', level: 'danger', title: 'Wants to get onto your computer',
    why: 'Remote access lets them see and do anything you can, including your online banking.',
    any: [/\b(any ?desk|team ?viewer|quick ?support|ultra ?viewer|screen ?connect|log ?me ?in|rust ?desk)\b/, /\bremote (access|control|desktop|support)\b/, /\b(share|see) your screen\b/],
  },
  {
    id: 'gift-card', level: 'danger', title: 'Asks for gift cards or vouchers',
    why: 'No real business or public body is paid in gift cards. Once the codes are sent the money is gone.',
    any: [/\b(pay|paid|payment|settle)\b.{0,30}\b(with|by|in|using|through)\b.{0,15}\b(gift ?cards?|vouchers?|itunes|steam cards?|google play cards?)\b/, /\b(buy|get|purchase|pick up|need|send)\b.{0,40}\b(gift ?cards?|vouchers?|itunes|steam cards?|google play cards?)\b/],
  },
  {
    id: 'crypto', level: 'warning', title: 'Asks for payment in cryptocurrency',
    why: 'These payments can’t be traced back or reversed.',
    any: [/\b(pay|send|transfer|deposit)\b.{0,40}\b(bitcoin|btc|ethereum|usdt|crypto(?:currency)?)\b/],
  },
  {
    id: 'password', level: 'warning', unlessDenied: true, title: 'Asks you to sign in or confirm a password',
    why: 'If you weren’t expecting it, don’t use the link. Open the website yourself, from a bookmark or by typing the address.',
    any: [/\b(confirm|verify|update|validate|enter|provide|re-?activate|unlock)\b.{0,30}\b(your )?(password|log.?in|credentials|account|identity|mailbox)\b/, /\bpassword\b.{0,30}\b(expir|will be reset)/],
  },
  {
    id: 'secret', level: 'warning', title: 'Asks you not to check with anyone',
    why: 'Being told to keep quiet, or not to ring, is there to stop you finding out.',
    any: [/\bkeep (this|it)\b.{0,20}\b(confidential|secret|quiet|between us|private)\b/, /\b(don'?t|do not|please don'?t)\b.{0,15}\b(tell|mention|discuss|speak to|talk to|ring|phone|call|hang up)\b/, /\b(can'?t|cannot|unable to) (talk|take calls?|speak)\b/],
  },
  {
    id: 'threat', level: 'warning', title: 'Threatens you with losing something',
    why: 'Threats are there to make you act before you think. A real problem will still be there after you’ve checked.',
    any: [/\b(account|service|access|domain|mailbox|payments?)\b.{0,40}\b(suspended|closed|locked|restricted|terminated|deactivated|cut off)\b/, /\b(legal action|arrest|warrant|bailiffs?|prosecut(?:e|ed|ion))\b/],
  },
  {
    id: 'urgent', level: 'warning', with: MONEY, title: 'Rushes you',
    why: 'Pressure to pay or act quickly is one of the most common signs of a scam.',
    any: [/\b(urgent(?:ly)?|immediately|right away|straight away|asap|as soon as possible|right now)\b/, /\bwithin (the next )?(\d+|a few|one|two) (minutes?|hours?)\b/, /\b(before|by) (the )?(end|close) of (the )?(day|business|play)\b/, /\bfinal (notice|warning|reminder)\b/],
  },
  {
    id: 'boss', level: 'warning', title: 'Opens like a fake message from the boss',
    why: 'Scammers pose as a director and start with a small favour. Check with them in person or on their usual number.',
    any: [/\bare you (at your desk|available|free|in the office)\b/, /\bquick (task|favou?r)\b/, /\bi'?m in a (meeting|conference)\b/],
  },
  {
    id: 'compromised', level: 'warning', title: 'Says your account or computer is under attack',
    why: 'Real banks and software companies don’t ring or email out of the blue to say this and then ask you to do something.',
    any: [/\b(fraud|security) (team|department)\b/, /\b(account|computer|network|device)\b.{0,30}\b(compromised|hacked|infected|virus)\b/, /\bsuspicious (activity|transaction|payment|login)\b/],
  },
];

/** “We will never change our bank details by email” is a warning about scams, not one. */
const DENIED = /\b(never|(?:will|do|does|would|have|has) not|won'?t|don'?t|haven'?t|hasn'?t)\s+(?:\w+\s+){0,3}(chang|ask|request|share|give|tell|send)/;
/**
 * Whether every match has a denial just before it. Speech has no full stops, so one looked for anywhere
 * would let “don't tell anyone” excuse a request for a code made a minute later.
 */
const NEAR = 60;
const denied = (s: string, any: RegExp[]) => any.every((p) => [...s.matchAll(new RegExp(p.source, 'g'))].every((m) => DENIED.test(s.slice(Math.max(0, m.index - NEAR), m.index + m[0].length))));

const MAX_TEXT = 60_000;

/** Lower case, straight quotes, no invisible characters used to break words up. */
export function plainText(s: string): string {
  return String(s || '').slice(0, MAX_TEXT).normalize('NFKC').replace(/[\u00ad\u034f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '').replace(/[‘’ʼ]/g, "'").toLowerCase();
}

/** Each kind of warning sign once, with the words that set it off. */
export function findScamWords(text: string): Sign[] {
  const all = plainText(text);
  // Lines are wrapped mid-sentence in emails, so only blank lines and full stops end one.
  const sentences = all.split(/\n\s*\n|[.!?](?=\s)|[\r\n]+(?=\s*[-*•])/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 2000);
  return RULES.flatMap((r) => {
    if (r.with && !r.with.test(all)) return [];
    const hit = sentences.find((s) => r.any.some((p) => p.test(s)) && !(r.unlessDenied && denied(s, r.any)));
    return hit ? [{ id: r.id, level: r.level, title: r.title, why: r.why, quote: hit.length > 160 ? `${hit.slice(0, 157)}…` : hit }] : [];
  });
}
