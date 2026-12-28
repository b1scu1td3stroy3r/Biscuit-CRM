'use client';

// Marketing → Find businesses: places on the map, or companies on the register.

import React, { useState } from 'react';
import { Building2, MapPin } from 'lucide-react';
import type { Contact } from '../packages/storage/src/db';
import FindCompanies from './FindCompanies';
import FindPlaces from './FindPlaces';

export default function FindBusinesses(p: { me: { id?: number; name: string }; onAdded: () => void; onOpenContact?: (c: Contact) => void }) {
  const [on, setOn] = useState<'places' | 'register'>('places');
  return (
    <div className="space-y-4">
      <div role="group" aria-label="Where to look" className="flex flex-wrap gap-2">{([['places', 'Places near you', 'Phone numbers and websites. Sole traders too.', MapPin], ['register', 'Registered companies', 'Every limited company. No contact details.', Building2]] as const).map(([id, label, says, Icon]) => (
        <button key={id} aria-pressed={on === id} onClick={() => setOn(id)} className={`flex min-w-56 flex-1 items-start gap-2 rounded-xl border p-3 text-left ${on === id ? 'border-rose-500/60 bg-rose-500/10' : 'border-slate-800 bg-slate-900/60 hover:border-slate-600'}`}><Icon className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" /><span><span className="block text-xs font-bold text-white">{label}</span><span className="block text-[11px] text-slate-400">{says}</span></span></button>))}</div>
      {/* Both stay, so going between them doesn't lose a search. */}
      <div hidden={on !== 'places'}><FindPlaces {...p} /></div>
      <div hidden={on !== 'register'}><FindCompanies {...p} /></div>
    </div>
  );
}
