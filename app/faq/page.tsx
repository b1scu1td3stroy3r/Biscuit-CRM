import LegalPage from '../../components/legal/LegalPage';
import { QuestionList, TOPICS } from '../../components/Questions';
import { SUPPORT_EMAIL } from '../../lib/supportLinks';
import { pageMetadata } from '../../lib/site';

export const metadata = pageMetadata('/faq', 'Biscuit CRM Questions: Cost, Data, VAT and Teams', 'Is Biscuit CRM really free? Where are your records kept? Can it send a VAT return? Straight answers, including what it can’t do yet.');

export default function Faq() {
  return (
    <LegalPage title="Questions and answers">
      <p className="text-lg text-slate-300">What people ask before they try Biscuit CRM, including what it can’t do yet. Can’t find yours? Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      <nav aria-label="Topics">
        <ul className="!list-none !pl-0 !space-y-0 flex flex-wrap gap-x-6 gap-y-2">
          {TOPICS.map((t) => <li key={t.id}><a href={`#${t.id}`}>{t.title}</a></li>)}
        </ul>
      </nav>
      {TOPICS.map((t) => (
        <section key={t.id} aria-labelledby={t.id}>
          <h2 id={t.id} className="mb-4">{t.title}</h2>
          {t.note && <p role="note" className="mb-4 text-slate-400">{t.note}</p>}
          <QuestionList items={t.items} />
        </section>
      ))}
    </LegalPage>
  );
}
