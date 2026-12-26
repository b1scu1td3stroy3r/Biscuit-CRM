'use client';

// Everything behind the sign-in, fetched only once someone is going in, so a
// visitor reading the front page doesn't download the whole app.

import dynamic from 'next/dynamic';
import Opening from './Opening';

export const fetchApp = () => import('./BiscuitApp');

export default dynamic(fetchApp, { ssr: false, loading: () => <Opening /> });
