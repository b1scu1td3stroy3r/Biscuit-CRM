'use client';

// Whether this person can see what things cost (packages/storage/src/costs.ts).

import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { costsLocked } from '../packages/storage/src/costs';
import { costKeeper, seesCosts } from '../packages/storage/src/costStore';

export interface CostView {
  /** Kept to a group that this person isn't in. */
  hidden: boolean;
  /** Kept to a group, whoever's looking. */
  locked: boolean;
  ask: string;
  /** What to show instead of a cost. */
  say: string;
}
const open: CostView = { hidden: false, locked: false, ask: '', say: '' };
export function useCosts(): CostView {
  const [v, setV] = useState<CostView>(open);
  useEffect(() => {
    const s = liveQuery(async (): Promise<CostView> => {
      const [locked, sees, who] = await Promise.all([costsLocked(), seesCosts(), costKeeper()]);
      return locked ? { locked, hidden: !sees, ask: who?.name ?? '', say: `Hidden from you. Ask ${who?.name}.` } : open;
    }).subscribe({ next: setV, error: () => {} });
    return () => s.unsubscribe();
  }, []);
  return v;
}
