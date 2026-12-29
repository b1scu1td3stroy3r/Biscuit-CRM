// packages/storage/src/sync/whoChangedWords.ts
//
// A business's rules in words, for asking somebody about a change to them.

import type { TaxRates } from '../taxRates';
import { BusinessStructure, RANK_LABEL, RULE_LABEL } from '../businessStructure';

export function approvalWords(s: BusinessStructure): Map<string, string> {
  return new Map([
    ['when approval is needed', s.rules.map((r) => `${RULE_LABEL[r.kind](r.threshold)}: ${RANK_LABEL[r.rank]}`).sort().join('; ') || 'never'],
    ['who can approve leave', ['directors', ...(s.leave.managers ? ['managers'] : []), ...(s.leave.hr ? ['HR'] : [])].join(', ')],
    ['two people for suppliers’ bank details', s.twoForPayments ? 'yes' : 'no'],
  ]);
}

/** Each rate as it's written, not as it works out: two that come to the same are still two. */
const rateWords = (code: string) => { const [name, ...parts] = code.slice(4).split('|'); return `${name}: ${parts.map((p) => { const [tax, pct] = p.split('='); return `${tax} ${pct.replace('+', '')}%${pct.endsWith('+') ? ' (claimed back)' : ''}`; }).join(', ')}`; };
export const taxWords = (r: TaxRates): Map<string, string> => new Map([...r.list.map((x): [string, string] => [`tax rate ${rateWords(x.code)}`, x.off ? 'stopped' : 'in use']), ['usual tax rate', r.usual ? rateWords(r.usual) : 'none']]);
export const toolWords = (t: Record<string, string[]>): Map<string, string> => new Map(Object.entries(t).filter(([, x]) => x.length).map(([d, x]) => [`extra tools for ${d.slice(0, 60)}`, [...x].sort().join(', ').slice(0, 300)]));
