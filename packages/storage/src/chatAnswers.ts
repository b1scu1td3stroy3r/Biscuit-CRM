// packages/storage/src/chatAnswers.ts
//
// Automatic replies in live chat, from the business's own help articles. It
// looks for matching words. There's no AI, so it can't make anything up: every
// answer is something the business wrote and published.
//
// It gives way easily. Anything it can't match, anyone who asks for a person,
// and anything that sounds urgent goes straight to somebody.

import { Listed, pickAnswer, plainStart } from './helpArticles';
import type { ChatLine } from './webForms';

export const AUTO_NAME = 'Automatic reply';
/** After this many it's time for a person. */
export const MOST_AUTO = 8;
const START = 600;

const URGENT = /\b(emergency|urgent(?:ly)?|gas leak|smell(?:s|ing)?(?: of)? gas|flood(?:ed|ing)?|on fire|electrocuted|electric shock|injur(?:y|ed)|unconscious|not breathing|suicid(?:e|al)|kill myself|self[- ]?harm)\b/i;
const PERSON = /\b(human|real person|speak (?:to|with)|talk (?:to|with) (?:a|an|some|the|your|you)\w*|(?:call|ring|phone) me|complain(?:t|ts|ing)?|not a (?:ro)?bot)\b/i;

const followUp = (here: boolean) => (here ? 'Somebody here has your message.' : 'Nobody’s here right now, but we have your message and will reply by email.');
export type AutoReply = Pick<ChatLine, 'text' | 'links' | 'auto'>;
export const handover = (here: boolean): AutoReply => ({ auto: 'handover', text: followUp(here) });

/** What to say to a visitor. `given` is how many automatic replies they've had. */
export function autoReply(articles: Listed[], asked: string, given: number, here: boolean): AutoReply {
  if (URGENT.test(asked)) return { auto: 'handover', text: `If anyone’s in danger, ring the emergency services now. This is an automatic reply, so it can’t help with something urgent. ${followUp(here)}` };
  if (PERSON.test(asked) || given >= MOST_AUTO) return handover(here);
  const { sure, maybe } = pickAnswer(articles, asked);
  if (sure) {
    const { text, whole } = plainStart(sure.body, START);
    return { auto: 'answer', text: `${sure.title}\n\n${text}`, ...(whole ? {} : { links: [{ id: sure.id, title: 'Read all of it' }] }) };
  }
  if (maybe.length) return { auto: 'answer', text: 'These might help:', links: maybe.map(({ id, title }) => ({ id, title })) };
  return { auto: 'handover', text: `Our help pages don’t seem to cover that. ${followUp(here)}` };
}
