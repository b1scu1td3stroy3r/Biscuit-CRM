// packages/storage/src/actionPoints.ts
//
// Things somebody said they'd do, or was asked to, picked out of messages so
// they can be made into tasks. It's a set of patterns and not AI, so it works
// in any browser and gives the same answer each time. It will miss some, and
// nothing becomes a task until a person says so.

import type { Ref } from './workBoards';
import { isBot, isOutsider, Message } from './messages';

export interface ActionPoint { message: Message; title: string; /** Who it looks like it's for, if that's clear. */ who: Ref | null; due: string | null }

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** The day some words mean, counting from when they were written: "by Friday", "tomorrow", "5 January". */
export function dayIn(words: string, from: Date): string | null {
  const w = words.toLowerCase(), on = (n: number) => iso(new Date(from.getFullYear(), from.getMonth(), from.getDate() + n));
  if (/\b(today|tonight|this (morning|afternoon|evening))\b/.test(w)) return on(0);
  if (/\btomorrow\b/.test(w)) return on(1);
  const m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTHS.map((x) => `${x}|${x.slice(0, 3)}`).join('|')})\\b`).exec(w);
  if (m) {
    const month = MONTHS.findIndex((x) => x.startsWith(m[2].slice(0, 3))), d = new Date(from.getFullYear(), month, Number(m[1]));
    if (d.getMonth() !== month) return null; // there's no 31 June
    if (iso(d) < on(0)) d.setFullYear(d.getFullYear() + 1);
    return iso(d);
  }
  const day = new RegExp(`\\b(next )?(${DAYS.join('|')})\\b`).exec(w);
  if (day) { const n = (DAYS.indexOf(day[2]) - from.getDay() + 7) % 7 || 7; return on(n); }
  if (/\b(end of the week|this week)\b/.test(w)) return on((5 - from.getDay() + 7) % 7);
  if (/\bnext week\b/.test(w)) return on((1 - from.getDay() + 7) % 7 || 7);
  return null;
}

const MINE = /^(?:(?:ok(?:ay)?|yes|yep|sure|right|no problem|will do|so|and|then)[,.!]?\s+)*(?:i['’]ll|i will|i['’]m going to|i can|let me|leave it with me[,:]?)\s+(.+)$/i;
const ASKED = /^(?:(?:hi|hey|ok(?:ay)?|so|and|also)[,.!]?\s+)*(?:(?:can|could|would|will) you(?: please| just)?|please(?: can you)?|i need you to|you need to|don['’]t forget to|remember to)\s+(.+)$/i;
const SOMEONE = /^(?:(?:ok(?:ay)?|so|and|also)[,.!]?\s+)*(?:we (?:need|have|ought) to|we should|we must|someone (?:needs to|should|has to)|(?:to ?do|action|next step)s?\s*[:\-–])\s*(.+)$/i;
/** Said all the time, and nothing anyone has to do. */
const CHAT = /^(?:let you|be (?:there|back|right|in|late|honest|fine|happy)|see|say|think|bet|admit|imagine|tell you what|never|not|miss|believe|agree|hope|know|just say)\b/i;

/** `other` is the only other person there, if there's just one. In a channel shared with a customer, "can you" is asking them, so only what we said we'd do counts. */
export function actionPoints(messages: Message[], done: Set<string>, other: (m: Message) => Ref | null = () => null, outside: (room: string) => boolean = () => false): ActionPoint[] {
  const out: ActionPoint[] = [];
  for (const m of messages) {
    if (isBot(m.by) || isOutsider(m.by) || done.has(`msg-${m.id}`) || !m.text) continue;
    for (const raw of m.text.split(/\n+|(?<=[.!?])\s+/)) {
      // Names at the start or end point someone out, and aren't part of the job.
      let line = raw.trim();
      for (const p of m.to ?? []) line = line.replace(`@${p.name}`, ' ');
      line = line.replace(/\s+/g, ' ').replace(/^[\s,:;–-]+/, '').replace(/\s+([,.!?])/g, '$1');
      const mine = MINE.exec(line), asked = !mine && !outside(m.room) && ASKED.exec(line), some = !mine && !asked && SOMEONE.exec(line), what = (mine || asked || some || [])[1]?.replace(/[\s,.!?]+$/, '').trim();
      if (!what || what.length < 6 || !/\s/.test(what) || CHAT.test(what)) continue;
      out.push({ message: m, title: `${what[0].toUpperCase()}${what.slice(1)}`.slice(0, 200), who: mine ? m.by : asked ? m.to?.[0] ?? other(m) : null, due: dayIn(line, new Date(m.at)) });
      break; // one from each message: the task can be reworded
    }
  }
  return out;
}
