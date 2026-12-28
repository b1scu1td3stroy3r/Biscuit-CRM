'use client';

import React, { useState } from 'react';
import { ScanText } from 'lucide-react';
import { dayHere } from '../packages/storage/src/country';
import { ReceiptFacts, readPicture, receiptFacts } from '../packages/storage/src/receiptReader';

/** Reads a picture on this computer and hands back what it seems to say. */
export default function ReadReceipt({ picture, onFound, label = 'Fill in from the photo' }: { picture: () => Promise<string>; onFound: (f: ReceiptFacts) => string; label?: string }) {
  const [state, setState] = useState<{ busy?: boolean; text?: string; bad?: boolean }>({});
  const read = async () => {
    setState({ busy: true });
    try {
      const facts = receiptFacts(await readPicture(await picture()), dayHere());
      const filled = onFound(facts);
      setState(filled ? { text: `Filled in ${filled}. Check it against the receipt.` } : { text: 'Nothing new could be read from it. Type it in, or try a flatter, brighter photo.', bad: true });
    } catch (e) {
      setState({ text: `It couldn’t be read: ${e instanceof Error ? e.message : 'try again'}. Type it in instead.`, bad: true });
    }
  };
  return (
    <span className="block space-y-1 text-xs">
      <button type="button" disabled={state.busy} onClick={read} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-600 px-3 py-2 font-bold text-slate-100 disabled:opacity-60"><ScanText className="h-3.5 w-3.5" /> {state.busy ? 'Reading…' : label}</button>
      {state.text && <span role="status" className={`block ${state.bad ? 'text-amber-300' : 'text-emerald-300'}`}>{state.text}</span>}
    </span>
  );
}
