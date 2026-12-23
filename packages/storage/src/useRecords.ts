'use client';

// React hook over a record table: a live, shared list plus a setter that
// works like useState's but saves only what changed. Every screen using the
// same table sees the same data, updated as soon as anything writes to it.

import { useCallback, useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { db } from './db';
import { prepareRecord, RecordTableName, saveListDiff, sortNewestFirst, StoredRecord } from './recordTables';

export function useRecords<T extends object>(name: RecordTableName): [T[], (next: T[] | ((prev: T[]) => T[])) => void, boolean] {
  const [rows, setRows] = useState<T[]>([]);
  const [loaded, setLoaded] = useState(false);
  const current = useRef<T[]>([]);

  useEffect(() => {
    const sub = liveQuery(() => db.table(name).toArray()).subscribe({
      next: (value) => {
        const sorted = sortNewestFirst(value as StoredRecord[]) as unknown as T[];
        current.current = sorted;
        setRows(sorted);
        setLoaded(true);
      },
      error: (err) => console.warn(`Reading ${name} failed`, err),
    });
    return () => sub.unsubscribe();
  }, [name]);

  const set = useCallback(
    (next: T[] | ((prev: T[]) => T[])) => {
      const before = current.current as unknown as StoredRecord[];
      const computed = typeof next === 'function' ? (next as (p: T[]) => T[])(current.current) : next;
      const now = new Date().toISOString();
      const after = computed.map((r) => prepareRecord(r as Record<string, any>, now)) as unknown as StoredRecord[];
      current.current = after as unknown as T[];
      setRows(after as unknown as T[]);
      saveListDiff(name, before, after).catch((err) => console.warn(`Saving ${name} failed`, err));
    },
    [name]
  );

  return [rows, set, loaded];
}
