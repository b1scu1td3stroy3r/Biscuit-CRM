'use client';

// Everything behind the sign-in, fetched only once someone is going in, so a
// visitor reading the front page doesn't download the whole app.

import dynamic from 'next/dynamic';
import Opening from './Opening';

const TRIED = 'biscuit_fetched_again';

/**
 * A page opened before an update asks for files that have since been replaced, so
 * it can never open the app, however often it tries. Nothing has been typed yet, so
 * it's safe to load the page again: once, in case that isn't what's wrong.
 */
export const fetchApp = () => import('./BiscuitApp').then(
  (app) => { try { sessionStorage.removeItem(TRIED); } catch {} return app; },
  (e) => {
    try {
      if (!navigator.onLine || sessionStorage.getItem(TRIED)) throw e;
      sessionStorage.setItem(TRIED, '1');
    } catch { throw e; }
    window.location.reload();
    return new Promise<never>(() => {});
  },
);

export default dynamic(fetchApp, { ssr: false, loading: () => <Opening /> });
