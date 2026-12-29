'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, CloudOff } from 'lucide-react';
import { loadTeamSyncSettings, onTeamSyncStatus, teamSyncStatus } from '../packages/storage/src/sync/teamSync';

/** Says on every screen that nothing is being shared, so nobody works all day without knowing. */
export function TeamSyncStoppedBanner({ onReview }: { onReview: () => void }) {
  const [why, setWhy] = useState(teamSyncStatus().stopped);
  useEffect(() => onTeamSyncStatus((s) => setWhy(s.stopped)), []);
  if (!why || !loadTeamSyncSettings()?.enabled) return null; // a run can finish just after it's switched off
  return (
    <div role="alert" className="mb-3 px-4 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-3">
      <span className="flex items-center gap-2">
        <CloudOff className="w-4 h-4 shrink-0" />
        <span><b>You and your team aren’t getting each other’s changes.</b> {why}</span>
      </span>
      <button onClick={onReview} className="shrink-0 px-3 py-1 rounded-lg bg-rose-500 text-white font-bold">Team sync</button>
    </div>
  );
}

/** Somebody's changed where customers pay, what needs approval or the VAT number, and it isn't being used yet. */
export function SettingsAskedBanner({ onReview }: { onReview: () => void }) {
  const [asks, setAsks] = useState(teamSyncStatus().asks ?? []);
  useEffect(() => onTeamSyncStatus((s) => setAsks(s.asks ?? [])), []);
  if (!asks.length || !loadTeamSyncSettings()?.enabled) return null;
  const what = [...new Set(asks.map((a) => (a.kind === 'businessDetails' ? 'bank details or invoice footer' : a.kind === 'vatNumber' ? 'VAT number' : a.kind === 'taxRates' ? 'tax rates' : a.kind === 'departmentTools' ? 'tools for each department' : 'approval rules')))].join(', ');
  return (
    <div role="alert" className="mb-3 px-4 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-3">
      <span className="flex items-center gap-2">
        <AlertTriangle className="w-4 h-4 shrink-0" />
        <span><b>Somebody has changed the business’s {what}.</b> It isn’t being used here until it’s been checked.</span>
      </span>
      <button onClick={onReview} className="shrink-0 px-3 py-1 rounded-lg bg-rose-500 text-white font-bold">Check it</button>
    </div>
  );
}

/** Somebody's switched on sharing the accounts. Until a person here says yes, this computer's stay put, and the team's figures are without them. */
export function ShareAccountsBanner({ onReview }: { onReview: () => void }) {
  const [asked, setAsked] = useState(!!teamSyncStatus().ledgerAsk);
  useEffect(() => onTeamSyncStatus((s) => setAsked(!!s.ledgerAsk)), []);
  if (!asked || !loadTeamSyncSettings()?.enabled) return null;
  return (
    <div role="status" className="mb-3 px-4 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-center justify-between gap-3">
      <span className="flex items-center gap-2">
        <AlertTriangle className="w-4 h-4 shrink-0" />
        <span><b>Your team wants to share the accounts.</b> The books on this computer haven’t been sent. Say whether they can be.</span>
      </span>
      <button onClick={onReview} className="shrink-0 px-3 py-1 rounded-lg bg-amber-500 text-slate-950 font-bold">Answer</button>
    </div>
  );
}

/** A slim banner when team sync has conflicts waiting for a decision. */
export default function TeamSyncConflictBanner({ onReview }: { onReview: () => void }) {
  const [count, setCount] = useState(teamSyncStatus().conflicts.length);
  useEffect(() => onTeamSyncStatus((s) => setCount(s.conflicts.length)), []);
  if (!count) return null;
  return (
    <div className="mb-3 px-4 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-center justify-between gap-3">
      <span className="flex items-center gap-2">
        <AlertTriangle className="w-4 h-4" />
        {count} record{count === 1 ? ' was' : 's were'} edited by two people at once. Nothing is lost; choose which version to keep.
      </span>
      <button onClick={onReview} className="px-3 py-1 rounded-lg bg-amber-500 text-slate-950 font-bold">Review</button>
    </div>
  );
}
