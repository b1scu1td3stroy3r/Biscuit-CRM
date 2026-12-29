import { Loader2 } from 'lucide-react';
import BiscuitLogo from './BiscuitLogo';

/** Shown to someone who has been here before, while Biscuit CRM checks who they are and loads. */
export default function Opening({ text = 'Opening Biscuit CRM…' }: { text?: string }) {
  return (
    <div role="status" className="min-h-screen flex flex-col items-center justify-center gap-4 bg-slate-950 text-slate-300">
      <BiscuitLogo className="w-14 h-14" />
      <p className="flex items-center gap-2 text-sm"><Loader2 className="w-4 h-4 animate-spin text-amber-400" aria-hidden="true" /> {text}</p>
    </div>
  );
}
