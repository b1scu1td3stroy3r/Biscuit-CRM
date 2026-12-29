import GuidePage from '../../components/GuidePage';
import { GUIDES, guideMetadata } from '../../lib/guides';
import { REPO } from '../../lib/supportLinks';

export const metadata = guideMetadata(GUIDES.incomeTax);

const UPDATES: [string, string, string][] = [
  ['First', '6 April to 5 July', '7 August'],
  ['Second', '6 April to 5 October', '7 November'],
  ['Third', '6 April to 5 January', '7 February'],
  ['Fourth', '6 April to 5 April', '7 May'],
];

export default function MakingTaxDigitalIncomeTax() {
  return (
    <GuidePage
      guide={GUIDES.incomeTax}
      heading="Making Tax Digital for Income Tax, for sole traders"
      intro="Who has to use it, what you send and when, and how Biscuit CRM can keep the records and add up each update for free."
      sources={[
        ['GOV.UK: find out if and when you need to use it', 'https://www.gov.uk/guidance/find-out-if-and-when-you-need-to-use-making-tax-digital-for-income-tax'],
        ['GOV.UK: create digital records', 'https://www.gov.uk/guidance/use-making-tax-digital-for-income-tax/create-digital-records'],
        ['GOV.UK: send quarterly updates', 'https://www.gov.uk/guidance/use-making-tax-digital-for-income-tax/send-quarterly-updates'],
        ['GOV.UK: find compatible software', 'https://www.gov.uk/guidance/find-software-thats-compatible-with-making-tax-digital-for-income-tax'],
      ]}
    >
      <p><strong>The short version:</strong> Biscuit CRM keeps the records, adds up the tax year so far under HMRC’s headings and makes a file. <strong>It can’t send that file to HMRC.</strong> You bring it into software from HMRC’s list, which does the sending.</p>

      <h2>Do you have to use it?</h2>
      <p>It’s for sole traders and landlords registered for Self Assessment. HMRC adds up your income from self-employment and property, before expenses, on your tax return.</p>
      <ul>
        <li><strong>Over £50,000</strong> on your 2024 to 2025 return: since 6 April 2026</li>
        <li><strong>Over £30,000</strong> on your 2025 to 2026 return: from 6 April 2027</li>
        <li><strong>Over £20,000</strong> on your 2026 to 2027 return: from 6 April 2028</li>
      </ul>
      <p>HMRC should write to you, but checking is up to you even if no letter comes. Partnerships aren’t included yet, and some people are exempt, such as those who can’t use digital tools.</p>

      <h2>What you send, and when</h2>
      <p>Four updates a year, then a tax return. Each update covers the whole tax year so far, not just three months, so the next one puts right any mistake in the last.</p>
      <div className="my-6 overflow-x-auto">
        <table className="w-full text-left text-sm sm:text-base [&_th]:py-2 [&_th]:pr-4 [&_td]:py-2 [&_td]:pr-4 [&_tr]:border-b [&_tr]:border-slate-700">
          <thead><tr className="text-slate-100"><th scope="col">Update</th><th scope="col">Covers</th><th scope="col">Send by</th></tr></thead>
          <tbody>{UPDATES.map(([n, covers, by]) => <tr key={n}><th scope="row" className="font-semibold text-slate-100">{n}</th><td>{covers}</td><td>{by}</td></tr>)}</tbody>
        </table>
      </div>
      <p>You can choose calendar quarters instead, before your first update. The deadlines stay the same.</p>
      <p>An update is only totals for each kind of income and cost. You don’t send invoices or receipts. HMRC isn’t giving penalty points for late updates in the 2026 to 2027 tax year. After that each late one earns a point, and four points means a £200 penalty.</p>

      <h2>What counts as a digital record</h2>
      <p>The amount, the date and the category of everything you earn and spend. If your turnover from the business is under £90,000, you can just say whether each one is income or an expense.</p>
      <p>You can use more than one program, but the figures have to move between them digitally. Importing a file counts. Once a record is part of an update, retyping it or copying and pasting it doesn’t.</p>

      <h2>What Biscuit CRM does</h2>
      <ol>
        <li><strong>Keeps the records</strong> as you invoice, record costs and match your bank statement.</li>
        <li><strong>Adds up the year so far</strong> under HMRC’s headings, by when money moved or when it was invoiced.</li>
        <li><strong>Points out what to check,</strong> such as payments it couldn’t match to a sale or a cost.</li>
        <li><strong>Makes a spreadsheet file</strong> with the totals and every record behind them.</li>
        <li><strong>Remembers what you sent,</strong> and shows what has changed since.</li>
      </ol>
      <p>It’s under Money, then Income Tax for sole traders.</p>

      <h2>What it doesn’t do</h2>
      <ul>
        <li><strong>Send anything to HMRC.</strong> You need other software for the updates and the tax return. Check it can bring in a spreadsheet before you choose it.</li>
        <li><strong>Rent from property,</strong> limited companies or partnerships.</li>
        <li><strong>Private use.</strong> It doesn’t take off the part of a cost that was for you.</li>
        <li><strong>Replace an accountant.</strong> One hasn’t checked these headings yet, and the file hasn’t been through real sending software. Look over the figures before you rely on them.</li>
      </ul>
      <p><a href={`${REPO}/blob/main/docs/income-tax.md`} target="_blank" rel="noopener noreferrer">The full guide</a> lists which costs go under which heading. If you’re VAT registered, <a href={GUIDES.vat.path}>Making Tax Digital for VAT</a> is separate.</p>
    </GuidePage>
  );
}
