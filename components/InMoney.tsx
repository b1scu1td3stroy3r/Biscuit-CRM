'use client';

// What someone sees in place of the books, if their team keeps them in a folder
// they can't open (packages/storage/src/inMoney.ts). Never £0, and never a blank.

import React, { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { askFor, IN_MONEY_EVENT, InMoney, inMoney } from '../packages/storage/src/inMoney';

export function useInMoney(): InMoney | null {
  const [m, setM] = useState(inMoney);
  useEffect(() => {
    const look = () => setM((was) => { const now = inMoney(); return was?.ask === now?.ask && was?.arriving === now?.arriving ? was : now; });
    look();
    window.addEventListener(IN_MONEY_EVENT, look);
    window.addEventListener('storage', look); // changed in another tab
    return () => { window.removeEventListener(IN_MONEY_EVENT, look); window.removeEventListener('storage', look); };
  }, []);
  return m;
}

export function InMoneyNote({ who, children }: { who: InMoney; children?: React.ReactNode }) {
  return (
    <div role="note" className="flex items-start gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 text-sm text-slate-200">
      <Lock aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
      <div className="min-w-0"><p className="font-bold [overflow-wrap:anywhere]">{askFor(who)}</p>{children && <p className="mt-1 text-xs text-slate-300">{children}</p>}</div>
    </div>
  );
}

/**
 * A screen that's nothing without the books. `what` says what would be there, or
 * null for a reminder that just doesn't show. The screen isn't started at all,
 * so nothing it reads can end up on the page.
 */
export function needsBooks<P extends object>(Screen: React.ComponentType<P>, what: string | null, hasItsOwn: (p: P) => boolean = () => false) {
  return function NeedsBooks(props: P) {
    const m = useInMoney();
    if (!m || hasItsOwn(props)) return <Screen {...props} />;
    return what ? <InMoneyNote who={m}>{what}</InMoneyNote> : null;
  };
}
