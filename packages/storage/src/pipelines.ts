// packages/storage/src/pipelines.ts
//
// The business's own pipelines and their stages, saved with the business set-up.
// What's in them is in deals.ts. On its own so the set-up doesn't have to load
// everything a deal needs.

export interface DealStage { id: string; name: string; /** How often one that gets this far is won, as a percentage. */ chance: number }
export interface Pipeline { id: string; name: string; stages: DealStage[] }
export const MAX_PIPELINES = 10, MAX_STAGES = 12;
export const TEMPLATES: { name: string; stages: [string, number][] }[] = [
  { name: 'New business', stages: [['First contact', 10], ['Meeting', 25], ['Proposal sent', 50], ['Agreeing terms', 75]] },
  { name: 'Renewals', stages: [['Coming up', 60], ['In touch', 70], ['Offer sent', 80], ['Agreed, not signed', 95]] },
  { name: 'Tenders', stages: [['Deciding whether to bid', 5], ['Writing the bid', 15], ['Submitted', 25], ['Shortlisted', 50]] },
];

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
/** Not trimmed: this also runs while someone is typing the set-up. */
export function cleanPipelines(raw: unknown): Pipeline[] {
  const seen = new Set<string>();
  const once = (x: any) => x && typeof x === 'object' && typeof x.id === 'string' && !!x.id && x.id.length <= 80 && !seen.has(x.id) && !!seen.add(x.id);
  return (Array.isArray(raw) ? raw : []).filter(once).slice(0, MAX_PIPELINES).map((p) => ({
    id: p.id, name: text(p.name, 60),
    stages: (Array.isArray(p.stages) ? p.stages : []).filter(once).slice(0, MAX_STAGES).map((s: any) => ({ id: s.id, name: text(s.name, 60), chance: typeof s.chance === 'number' && s.chance >= 0 && s.chance <= 100 ? Math.round(s.chance) : 0 })),
  }));
}
export function pipelinesProblem(all: Pipeline[]): string | null {
  const twice = (names: string[]) => new Set(names.map((n) => n.trim().toLowerCase())).size < names.length;
  if (all.some((p) => !p.name.trim())) return 'Pipelines: give each one a name.';
  if (twice([...all.map((p) => p.name), 'Customers'])) return 'Pipelines: two have the same name. “Customers” is already used for the main one.';
  for (const p of all) {
    if (!p.stages.length) return `Pipelines: ${p.name.trim()} needs at least one stage.`;
    if (p.stages.some((s) => !s.name.trim())) return `Pipelines: name every stage in ${p.name.trim()}.`;
    if (twice(p.stages.map((s) => s.name))) return `Pipelines: ${p.name.trim()} has the same stage twice.`;
  }
  return null;
}
