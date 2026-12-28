// lib/build.ts
//
// Which build of Biscuit this is. The page carries the one it was opened with, and
// /api/version answers with the one that's live, so a tab left open for days can
// say there's a newer one (components/SaveTrouble.tsx). Empty when not on Vercel.

export const BUILD = process.env.BISCUIT_BUILD || '';

/** Whether the live build is a different one. If either isn't known, no. */
export const isNewer = (live: unknown, mine = BUILD): boolean => typeof live === 'string' && !!live && !!mine && live !== mine;
