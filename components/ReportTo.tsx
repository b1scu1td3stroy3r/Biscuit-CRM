'use client';

import React from 'react';
import { Link } from '../packages/storage/src/countryHelp';

/** Somebody to tell, with their site if they have one. */
export default function ReportTo({ to, className = 'underline' }: { to: Link; className?: string }) {
  return <>{to.url ? <a href={to.url} target="_blank" rel="noopener noreferrer" className={className}>{to.text}</a> : to.text}{to.url && to.then}</>;
}
