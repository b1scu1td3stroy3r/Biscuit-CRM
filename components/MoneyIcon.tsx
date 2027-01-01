'use client';

import React from 'react';
import { Coins, LucideProps, PoundSterling } from 'lucide-react';
import { home } from '../packages/storage/src/homeCurrency';

/** A pound sign for books in pounds, and coins for everybody else. */
export default function MoneyIcon(props: LucideProps) {
  return home() === 'GBP' ? <PoundSterling {...props} /> : <Coins {...props} />;
}
