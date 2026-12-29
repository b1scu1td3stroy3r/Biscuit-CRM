'use client';

// Beside a bill to pay whose order was paid by card already (cardOrders.ts).

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { cardInBooks, CardPayment } from '../packages/storage/src/cardOrders';
import { home } from '../packages/storage/src/homeCurrency';
import { formatMoney, ukDate } from '../packages/storage/src/invoicing';

export default function PaidByCard({ card }: { card: CardPayment }) {
  const [counted, setCounted] = useState<boolean | null>(null);
  useEffect(() => { const s = liveQuery(() => cardInBooks(card.id)).subscribe({ next: setCounted, error: () => setCounted(null) }); return () => s.unsubscribe(); }, [card.id]);
  return (
    <span className="mt-1 block max-w-xs whitespace-normal text-xs font-normal text-rose-300">
      <b>Don’t pay this again.</b> {formatMoney(card.grossAmount, home())} was paid by card on {ukDate(card.timestamp.slice(0, 10))}, with the order.{' '}
      {counted === null ? '' : counted ? 'It’s in your books already, so don’t mark this as paid either: ask your accountant to take it out.' : 'Press Pay Invoice only to record that it’s been paid.'}
    </span>
  );
}
