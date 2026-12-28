import LegalPage from '../../components/legal/LegalPage';
import { QuestionList, TOPICS } from '../../components/Questions';
import { SUPPORT_EMAIL } from '../../lib/supportLinks';

export const metadata = {
  title: 'Questions and answers · Biscuit CRM',
  description: 'What Biscuit CRM costs, where your records live, VAT and HMRC, working as a team, moving from Xero or QuickBooks, and what isn’t ready yet.',
  alternates: { canonical: '/faq' },
};

export default function Faq() {
  return (
    <LegalPage title="Questions and answers">
      <p className="text-lg text-slate-300">What people ask before they try Biscuit, including what it can’t do yet. Can’t find yours? Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      <nav aria-label="Topics">
        <ul className="!list-none !pl-0 !space-y-0 flex flex-wrap gap-x-6 gap-y-2">
          {TOPICS.map((t) => <li key={t.id}><a href={`#${t.id}`}>{t.title}</a></li>)}
        </ul>
      </nav>
      {TOPICS.map((t) => (
        <section key={t.id} aria-labelledby={t.id}>
          <h2 id={t.id} className="mb-4">{t.title}</h2>
          <QuestionList items={t.items} />
        </section>
      ))}
    </LegalPage>
  );
}
