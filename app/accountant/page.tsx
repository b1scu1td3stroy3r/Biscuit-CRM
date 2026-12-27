import type { Metadata } from 'next';
import BiscuitLogo from '../../components/BiscuitLogo';
import AccountantDesk from '../../components/AccountantDesk';

export const metadata: Metadata = {
  title: 'For accountants · Biscuit CRM',
  description: 'Open the books a business sent you from Biscuit CRM. Nothing is uploaded, and there’s nothing to sign up for.',
  alternates: { canonical: '/accountant' },
  robots: { index: false },
};

export default function Accountant() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="mx-auto max-w-6xl px-5 py-5 sm:px-8"><a href="/" className="slab inline-flex items-center gap-2.5 text-xl font-bold"><BiscuitLogo className="h-8 w-8" /> Biscuit CRM</a></header>
      <main className="mx-auto max-w-6xl px-5 pb-20 sm:px-8"><AccountantDesk /></main>
    </div>
  );
}
