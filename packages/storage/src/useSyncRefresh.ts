// packages/storage/src/useSyncRefresh.ts
//
// Screens that load once need to load again when team sync brings changes in.

import { useEffect, useRef } from 'react';

export function useSyncRefresh(reload: () => unknown) {
  const latest = useRef(reload);
  useEffect(() => { latest.current = reload; });
  useEffect(() => {
    const again = () => { latest.current(); };
    window.addEventListener('biscuit-contacts-changed', again);
    return () => window.removeEventListener('biscuit-contacts-changed', again);
  }, []);
}
