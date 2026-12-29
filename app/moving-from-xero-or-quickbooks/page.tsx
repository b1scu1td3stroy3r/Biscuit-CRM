import GuidePage from '../../components/GuidePage';
import { GUIDES, guideMetadata } from '../../lib/guides';
import { REPO } from '../../lib/supportLinks';

export const metadata = guideMetadata(GUIDES.moving);

const EXPORTS: [string, string, string][] = [
  ['Customers', 'Contacts export', 'Customer Contact List report'],
  ['Sales invoices', 'Invoices export', 'Invoice List report, with due date and open balance'],
  ['Products and stock', 'Products and services export', 'Product/Service List report, with quantity on hand'],
  ['Opening balances', 'Trial Balance report', 'Trial Balance report'],
];

export default function MovingIn() {
  return (
    <GuidePage
      guide={GUIDES.moving}
      heading="Moving from Xero or QuickBooks"
      intro="You can bring your customers, invoices, products and balances to Biscuit CRM from files you export yourself. Here’s what comes across, what doesn’t, and how to switch safely."
      sources={[
        ['QuickBooks: what happens to your data after you cancel', 'https://quickbooks.intuit.com/learn-support/en-uk/permissions/what-happens-to-my-quickbooks-online-data-after-i-cancel/01/239362'],
        ['GOV.UK: how long to keep VAT records (Notice 700/21)', 'https://www.gov.uk/guidance/record-keeping-for-vat-notice-70021'],
        ['GOV.UK: how long to keep self-employed records', 'https://www.gov.uk/self-employed-records/how-long-to-keep-your-records'],
      ]}
    >
      <h2>Is it worth moving yet?</h2>
      <p>Biscuit CRM is free and covers more than accounts: quotes, stock, customer service and your team are in the same app. But it’s an early release, and no business has run on it for a full month yet.</p>
      <p><strong>Stay where you are for now</strong> if you need live bank feeds, payroll, or VAT returns filed without any setting up. Biscuit CRM imports bank statements instead of connecting to your bank, though it can pick them up from a folder you save them in. It keeps payroll totals but doesn’t run payroll for HMRC, and <a href={GUIDES.vat.path}>needs your own HMRC application to file VAT</a>.</p>

      <h2>What to export</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead><tr className="border-b border-slate-600 text-slate-100"><th className="py-3 pr-4 font-semibold">What</th><th className="py-3 pr-4 font-semibold">In Xero</th><th className="py-3 font-semibold">In QuickBooks</th></tr></thead>
          <tbody>{EXPORTS.map(([what, xero, qb]) => <tr key={what} className="border-b border-slate-800 align-top"><th scope="row" className="py-3 pr-4 font-semibold text-slate-100">{what}</th><td className="py-3 pr-4">{xero}</td><td className="py-3">{qb}</td></tr>)}</tbody>
        </table>
      </div>
      <p>Save each one as a CSV file. Biscuit CRM works out which is which and shows what it found before it adds anything.</p>

      <h2>What comes across</h2>
      <ul>
        <li><strong>Customers,</strong> skipping anyone already there with the same email address.</li>
        <li><strong>Sales invoices,</strong> with their numbers and what’s been paid. You can chase and collect the unpaid ones in Biscuit CRM, and its own numbering carries on after them.</li>
        <li><strong>Products,</strong> with the quantity you have in stock.</li>
        <li><strong>Balances</strong> on the day you switch, so your bank, debtors, creditors and VAT start from the right place.</li>
      </ul>

      <h2>What doesn’t</h2>
      <ul>
        <li>Past bank transactions and the detail behind old balances</li>
        <li>Supplier bills. What you owe in total comes across in the balances, but you’ll need to add unpaid bills yourself</li>
        <li>Receipts and other attachments</li>
        <li>Repeating invoices, payroll and past VAT returns. You can set repeat invoices up again in Biscuit CRM</li>
        <li>VAT rates on QuickBooks invoices, because its report leaves them out. Those invoices arrive as one line each</li>
      </ul>

      <h2>How to switch</h2>
      <ol>
        <li><strong>Pick a date.</strong> The first day of a VAT quarter or financial year is easiest.</li>
        <li><strong>Export everything as it stood the day before.</strong> Save your ledgers, reports, past VAT returns and attachments too, even though Biscuit CRM won’t import them.</li>
        <li><strong>In Biscuit CRM, open Import data</strong> and drop all the files in together. Importing the same file twice won’t double anything up.</li>
        <li><strong>Compare the balances</strong> with your old trial balance. If they don’t match, Biscuit CRM puts the difference in one account so you can see it. Ask your accountant about it before going on.</li>
        <li><strong>Run both side by side</strong> for at least a month, or one VAT quarter if you’re registered.</li>
        <li><strong>Cancel only when the figures agree</strong> and you’ve checked that your saved copies open.</li>
      </ol>

      <h2>Before you cancel the old one</h2>
      <p>You still have to keep the old records: at least 6 years for VAT, and at least 5 years after the 31 January deadline if you’re self-employed. QuickBooks lets you look at your data for a year after you cancel. Check what Xero allows on your plan before you rely on it. Either way, your own saved copy is the one that counts.</p>
      <p><a href={`${REPO}/blob/main/docs/moving-from-xero-quickbooks.md`} target="_blank" rel="noopener noreferrer">The technical guide</a> explains exactly how each file is read. Biscuit CRM isn’t connected with Xero or Intuit, and those names belong to them.</p>
    </GuidePage>
  );
}
