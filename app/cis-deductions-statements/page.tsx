import GuidePage from '../../components/GuidePage';
import { GUIDES, guideMetadata } from '../../lib/guides';
import { REPO } from '../../lib/supportLinks';

export const metadata = guideMetadata(GUIDES.cis);

const SUM: [string, string][] = [
  ['The bill, before VAT', '£1,000.00'],
  ['Less materials', '£200.00'],
  ['What the deduction is worked out on', '£800.00'],
  ['Deduction at 20%', '£160.00'],
  ['You pay the subcontractor', '£840.00'],
];

export default function CisDeductions() {
  return (
    <GuidePage
      guide={GUIDES.cis}
      heading="CIS deductions and statements, worked out for you"
      intro="How much to hold back from a subcontractor, what to give them and when to tell HMRC. Biscuit CRM does the sums and the statements for free. You send the return."
      sources={[
        ['GOV.UK: what the Construction Industry Scheme is', 'https://www.gov.uk/what-is-the-construction-industry-scheme'],
        ['GOV.UK: verify subcontractors', 'https://www.gov.uk/what-you-must-do-as-a-cis-contractor/verify-subcontractors'],
        ['GOV.UK: make deductions and pay subcontractors', 'https://www.gov.uk/what-you-must-do-as-a-cis-contractor/make-deductions-and-pay-subcontractors'],
        ['GOV.UK: pay deductions to HMRC', 'https://www.gov.uk/what-you-must-do-as-a-cis-contractor/pay-deductions-to-hmrc'],
        ['GOV.UK: file your monthly returns', 'https://www.gov.uk/what-you-must-do-as-a-cis-contractor/file-your-monthly-returns'],
      ]}
    >
      <h2>Does it apply to you?</h2>
      <p>If you pay subcontractors for construction work, you’re a contractor under the Construction Industry Scheme and must register with HMRC. It covers most building work, including site preparation, repairs, decorating, demolition, and putting in heating, lighting, power and water. Some jobs are left out, such as fitting carpets, delivering materials, or surveying.</p>

      <h2>Before you pay someone new</h2>
      <p>Verify them with HMRC. It tells you whether they’re registered and which rate to use:</p>
      <ul>
        <li><strong>20%</strong> if they’re registered</li>
        <li><strong>30%</strong> if they aren’t</li>
        <li><strong>Nothing</strong> if they have gross payment status</li>
      </ul>
      <p>Check them again if they haven’t been on one of your returns this tax year or in the last two.</p>

      <h2>How to work out the deduction</h2>
      <p>Take off the VAT first, then what they paid for materials, consumable stores, plant hire, fuel that isn’t for travelling, and making or prefabricating materials. The rate goes on what’s left.</p>
      <div className="my-6 overflow-x-auto">
        <table className="w-full text-left text-sm sm:text-base [&_th]:py-2 [&_th]:pr-4 [&_td]:py-2 [&_td]:text-right [&_tr]:border-b [&_tr]:border-slate-700">
          <caption className="mb-2 text-left text-sm text-slate-400">A registered subcontractor who doesn’t charge VAT</caption>
          <tbody>{SUM.map(([what, n]) => <tr key={what}><th scope="row" className="font-normal">{what}</th><td className="tabular-nums text-slate-100">{n}</td></tr>)}</tbody>
        </table>
      </div>

      <h2>What’s due each month</h2>
      <p>CIS months run from the 6th to the 5th. After each one ends:</p>
      <ul>
        <li><strong>By the 19th,</strong> give each subcontractor you held money back from a payment and deduction statement</li>
        <li><strong>By the 19th,</strong> send HMRC your monthly return. A return that’s a day late costs £100</li>
        <li><strong>By the 22nd,</strong> pay HMRC what you held back, or by the 19th if you pay by post</li>
      </ul>
      <p>If you paid nobody that month, send a return that says so, or tell HMRC you’ve stopped using subcontractors for now.</p>

      <h2>What Biscuit CRM does</h2>
      <ol>
        <li><strong>Remembers each subcontractor’s rate,</strong> starting at 30% until you say otherwise.</li>
        <li><strong>Works out the deduction</strong> when you log their bill and what was for materials.</li>
        <li><strong>Holds the bill at what they’re due,</strong> so you don’t pay them the full amount by mistake.</li>
        <li><strong>Makes their statement,</strong> and the month’s figures for your return.</li>
        <li><strong>Shows what you owe HMRC,</strong> with the date, and counts it in your cash forecast.</li>
      </ol>
      <p>If you’re the subcontractor, record what a customer held back when they pay. The invoice is settled in full, and the tax is kept in one place for your accountant. The VAT reverse charge is worked out on suppliers’ bills too, but not yet on invoices you send.</p>

      <h2>What it doesn’t do</h2>
      <ul>
        <li><strong>Verify subcontractors or send your return.</strong> You do both on HMRC’s own free service.</li>
        <li><strong>Pay quarterly.</strong> Biscuit CRM’s dates are monthly only.</li>
        <li><strong>Replace an accountant.</strong> One hasn’t checked how it handles CIS yet, and it has only been tested with made-up bills.</li>
      </ul>
      <p>It’s under Money, then Subcontractors and CIS. <a href={`${REPO}/blob/main/docs/cis-and-reports.md`} target="_blank" rel="noopener noreferrer">The full guide</a> shows where each amount goes in the books. You may also want <a href={GUIDES.invoicing.path}>what an invoice must include</a>.</p>
    </GuidePage>
  );
}
