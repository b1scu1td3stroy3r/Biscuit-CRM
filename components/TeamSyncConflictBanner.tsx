'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { onTeamSyncStatus, teamSyncStatus } from '../packages/storage/src/sync/teamSync';

/** A slim banner when team sync has conflicts waiting for a decision. */
export default function TeamSyncConflictBanner({ onReview }: { onReview: () => void }) {
  const [count, setCount] = useState(teamSyncStatus().conflicts.length);
  useEffect(() => onTeamSyncStatus((s) => setCount(s.conflicts.length)), []);
  if (!count) return null;
  return (
    <div className="mb-3 px-4 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-center justify-between gap-3">
      <span className="flex items-center gap-2">
        <AlertTriangle className="w-4 h-4" />
        {count} contact{count === 1 ? ' was' : 's were'} edited by two people at once. Nothing is lost; choose which version to keep.
      </span>
      <button onClick={onReview} className="px-3 py-1 rounded-lg bg-amber-500 text-slate-950 font-bold">Review</button>
    </div>
  );
}
