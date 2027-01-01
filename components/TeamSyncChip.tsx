'use client';

import React, { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, Users } from 'lucide-react';
import { loadTeamSyncSettings, onTeamSyncStatus, teamSyncStatus, TeamSyncStatus } from '../packages/storage/src/sync/teamSync';

/** "Shared just now", "Shared 3 min ago". Exported for tests. */
export function sharedWhen(s: Pick<TeamSyncStatus, 'running' | 'lastRunAt' | 'error'>, now = Date.now()): string {
  if (s.error) return 'Not shared yet';
  if (!s.lastRunAt) return 'Sharing…';
  const mins = Math.floor(Math.max(0, now - Date.parse(s.lastRunAt)) / 60_000);
  return mins < 1 ? 'Shared just now' : mins < 60 ? `Shared ${mins} min ago` : 'Shared over an hour ago';
}

/** On every screen, for a team that shares: whether this computer is up to date with everybody else. */
export default function TeamSyncChip({ onOpen }: { onOpen: () => void }) {
  const [s, setS] = useState(teamSyncStatus);
  const [, tick] = useState(0);
  useEffect(() => onTeamSyncStatus(setS), []);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  if (!loadTeamSyncSettings()?.enabled) return null;
  const Icon = s.error ? CloudOff : s.lastRunAt ? Users : RefreshCw;
  return (
    <button type="button" onClick={onOpen} title={s.error || (s.leftOut ? 'Some change files were left out. Open team sync to see why.' : 'Team sync')} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${s.error || s.leftOut ? 'border-amber-500/40 bg-amber-500/10 text-amber-200' : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {sharedWhen(s)}
    </button>
  );
}
