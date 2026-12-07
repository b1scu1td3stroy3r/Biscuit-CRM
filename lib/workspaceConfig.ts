// lib/workspaceConfig.ts
//
// IT/MD-customisable workspace configuration. First slice: pipeline STAGE
// LABELS. The stage KEYS and ordering are intentionally NOT customisable here —
// they are part of the data model (Contact.stage) and the advance/regress logic,
// so overriding them would risk the workflow. We only override the display
// label/description, merged over the hardcoded defaults with the defaults as a
// safe fallback.

import { db } from '../packages/storage/src/db';

export interface StageOverride {
  label?: string;
  desc?: string;
}
export type StageOverrides = Record<string, StageOverride>;

const KEY = 'pipeline_stage_overrides';

export async function loadStageOverrides(): Promise<StageOverrides> {
  try {
    const row = await db.settings.get(KEY);
    const v = (row as any)?.value;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as StageOverrides) : {};
  } catch {
    return {};
  }
}

export async function saveStageOverrides(overrides: StageOverrides): Promise<void> {
  await db.settings.put({
    key: KEY,
    value: overrides,
    updatedAt: new Date().toISOString(),
  } as any);
}

/**
 * Merge label/description overrides onto the base stages. Keys, order, colour and
 * every other property are preserved from the base — only label/desc can change.
 */
export function applyStageOverrides<
  T extends { key: string; label: string; desc: string }
>(stages: readonly T[], overrides: StageOverrides): T[] {
  return stages.map((s) => {
    const o = overrides[s.key];
    if (!o) return { ...s };
    return {
      ...s,
      label: o.label && o.label.trim() ? o.label : s.label,
      desc: o.desc && o.desc.trim() ? o.desc : s.desc,
    };
  });
}
