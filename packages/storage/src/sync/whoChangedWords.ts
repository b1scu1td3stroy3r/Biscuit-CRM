// packages/storage/src/sync/whoChangedWords.ts
//
// A business's approval rules in words, for asking somebody about a change to them.

import { BusinessStructure, RANK_LABEL, RULE_LABEL } from '../businessStructure';

export function approvalWords(s: BusinessStructure): Map<string, string> {
  return new Map([
    ['when approval is needed', s.rules.map((r) => `${RULE_LABEL[r.kind](r.threshold)}: ${RANK_LABEL[r.rank]}`).sort().join('; ') || 'never'],
    ['who can approve leave', ['directors', ...(s.leave.managers ? ['managers'] : []), ...(s.leave.hr ? ['HR'] : [])].join(', ')],
    ['two people for suppliers’ bank details', s.twoForPayments ? 'yes' : 'no'],
  ]);
}
