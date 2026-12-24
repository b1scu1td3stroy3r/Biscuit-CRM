// packages/storage/src/pipelineStage.ts
//
// Which pipeline column a customer belongs in.

import type { Contact } from './db';

type Stage = Contact['stage'];

/** Reads the stage names other CRMs and spreadsheets use. Anything not yet won stays in the sales funnel. */
export function stageFromImport(raw: string): Stage {
  const s = raw.toLowerCase();
  const has = (...words: string[]) => words.some((w) => s.includes(w));
  if (has('winback', 'win-back', 'win back', 'lost', 'churn', 'inactive', 'dormant')) return 'Winback';
  if (has('callback', 'call back')) return 'Callback';
  if (has('prospect', 'cold')) return 'Prospect';
  // Still being talked about: "Sales" means a closed deal handed to Operations.
  if (has('demo', 'negoti', 'quote', 'proposal', 'procure', 'legal', 'qualif')) return 'Lead';
  if (has('logistic', 'dispatch', 'deliver')) return 'Logistics';
  if (has('won', 'custom', 'service', 'retention', 'active')) return 'Customer Service';
  if (has('sale')) return 'Sales';
  return 'Lead';
}

/** The column to show a customer in. "Procurement" was once a stage with no column, so those customers couldn't be seen. */
export function boardStage(stage: Stage | undefined): Exclude<Stage, 'Procurement'> {
  return !stage || stage === 'Procurement' ? 'Lead' : stage;
}
