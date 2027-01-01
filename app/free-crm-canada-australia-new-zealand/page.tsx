import GuidePage from '../../components/GuidePage';
import { GUIDES, guideMetadata } from '../../lib/guides';
import { REPO } from '../../lib/supportLinks';

export const metadata = guideMetadata(GUIDES.abroad);

const WHERE: [string, string, string, string][] = [
  ['Currency', 'Canadian dollars', 'Australian dollars', 'New Zealand dollars'],
  ['03/04/2026 is', '4 March', '3 April', '3 April'],
  ['Tax year starts', '1 January', '1 July', '1 April'],
  ['Bank details on invoices', 'Institution, transit and account', 'BSB and account', 'Account'],
  ['Who to tell about a scam', 'Canadian Anti-Fraud Centre', 'Scamwatch and ReportCyber', 'Police on 105, and Netsafe'],
  ['Before a sales call', 'National Do Not Call List', 'Do Not Call Register', 'Do Not Call list'],
];

// Keep in step with docs/countries.md.
export default function Abroad() {
  return (
    <GuidePage
      guide={GUIDES.abroad}
      heading="Biscuit CRM in Canada, Australia and New Zealand"
      intro="Biscuit CRM was made in the UK, but you can run a business on it in Canada, Australia or New Zealand too. Say where you are and it shows you what applies there. Here’s what works, and what you’d still need to do elsewhere."
      sources={[
        ['Canadian Anti-Fraud Centre', 'https://www.antifraudcentre-centreantifraude.ca'],
        ['Canada’s National Do Not Call List', 'https://lnnte-dncl.gc.ca'],
        ['Scamwatch, Australia', 'https://www.scamwatch.gov.au/report-a-scam'],
        ['Australia’s Do Not Call Register', 'https://www.donotcall.gov.au'],
        ['New Zealand Police: 105', 'https://www.police.govt.nz/use-105/fraud-scam-cyber'],
        ['New Zealand’s Do Not Call list', 'https://dnc.org.nz'],
      ]}
    >
      <h2>What’s different in each country</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead><tr className="border-b border-slate-600 text-slate-100"><th className="py-3 pr-4 font-semibold"><span className="sr-only">What</span></th><th className="py-3 pr-4 font-semibold">Canada</th><th className="py-3 pr-4 font-semibold">Australia</th><th className="py-3 font-semibold">New Zealand</th></tr></thead>
          <tbody>{WHERE.map(([what, ca, au, nz]) => <tr key={what} className="border-b border-slate-800 align-top"><th scope="row" className="py-3 pr-4 font-semibold text-slate-100">{what}</th><td className="py-3 pr-4">{ca}</td><td className="py-3 pr-4">{au}</td><td className="py-3">{nz}</td></tr>)}</tbody>
        </table>
      </div>
      <p>Your national holidays count for leave, and you can choose your time zone. Add state, province and regional holidays yourself. UK-only parts, such as HMRC and Companies House, are hidden.</p>

      <h2>Sales tax and GST</h2>
      <p>Biscuit CRM doesn’t know your country’s tax rates. You type in your own, and it adds them to quotes and invoices and keeps a total of what you’ve charged. No accountant outside the UK has checked this yet.</p>
      <p><strong>It doesn’t make tax returns or run payroll outside the UK.</strong> Use other software for those, or ask your accountant.</p>

      <h2>What works the same everywhere</h2>
      <ul>
        <li>Customers, quotes, invoices, tasks and jobs</li>
        <li>Stock, purchasing and a till</li>
        <li>Importing bank statements and matching them to invoices</li>
        <li>Your rota, leave and staff messages</li>
        <li>Backups to your own Google Drive, OneDrive, folder or server</li>
      </ul>

      <h2>What doesn’t work outside the UK yet</h2>
      <ul>
        <li>Mileage rates. Add the amount as an expense instead</li>
        <li>Finding local businesses on the map</li>
        <li>Online subscriptions for people, which only work in pounds</li>
        <li>Any language but English</li>
      </ul>
      <p>It’s an early release, so use it alongside what you have now. <a href={`${REPO}/blob/main/docs/countries.md`} target="_blank" rel="noopener noreferrer">The full list of what works where</a> is on GitHub.</p>

      <h2>Somewhere else?</h2>
      <p>In most other countries you can choose <strong>Somewhere else</strong> and one of 18 currencies. For now Biscuit CRM isn’t offered in the European Economic Area, which includes Ireland, or in the US.</p>
    </GuidePage>
  );
}
