import GuidePage from '../../components/GuidePage';
import { GUIDES, guideMetadata } from '../../lib/guides';

export const metadata = guideMetadata(GUIDES.invoicing);

export default function FreeInvoicing() {
  return (
    <GuidePage
      guide={GUIDES.invoicing}
      heading="Free invoicing for sole traders"
      intro="What your invoice has to say, when to add VAT, and how to send one from Biscuit CRM without paying for software."
      sources={[
        ['GOV.UK: what invoices must include', 'https://www.gov.uk/invoicing-and-taking-payment-from-customers/invoices-what-they-must-include'],
        ['GOV.UK: when to register for VAT', 'https://www.gov.uk/register-for-vat'],
        ['GOV.UK: VAT invoices and records (Notice 700/21)', 'https://www.gov.uk/guidance/record-keeping-for-vat-notice-70021'],
        ['GOV.UK: when a payment is late', 'https://www.gov.uk/late-commercial-payments-interest-debt-recovery/when-payment-is-late'],
        ['GOV.UK: interest on late payments', 'https://www.gov.uk/late-commercial-payments-interest-debt-recovery/charging-interest-commercial-debt'],
        ['GOV.UK: how long to keep records', 'https://www.gov.uk/self-employed-records/how-long-to-keep-your-records'],
        ['GOV.UK: Making Tax Digital for Income Tax', 'https://www.gov.uk/guidance/find-out-if-and-when-you-need-to-use-making-tax-digital-for-income-tax'],
      ]}
    >
      <h2>What a sole trader’s invoice must include</h2>
      <ul>
        <li>The word “invoice” and a number you haven’t used before</li>
        <li>Your name, and your business name if you trade under one</li>
        <li>Your address and contact details. If you use a business name, give an address where legal documents can reach you</li>
        <li>Your customer’s name and address</li>
        <li>A clear description of what you’re charging for</li>
        <li>The supply date: when you did the work or delivered the goods</li>
        <li>The invoice date</li>
        <li>What each thing costs, and the total owed</li>
        <li>The VAT, if you’re registered for it</li>
      </ul>
      <p>Add how to pay and when payment is due as well. The law doesn’t ask for them on every invoice, but you’ll be paid sooner.</p>

      <img src="/front/invoice.webp" width={900} height={760} loading="lazy" alt="An invoice made in Biscuit CRM by a made-up garden designer who isn’t VAT registered, showing the number, dates, both addresses, what was supplied, the total and how to pay" className="my-10 w-full rounded-xl" />

      <h2>Should you add VAT?</h2>
      <p>Only if you’re registered. You must register once your taxable turnover goes over <strong>£90,000 in any 12 months</strong>, or when you expect to pass that in the next 30 days alone. You can also choose to register earlier.</p>
      <p>If you aren’t registered, leave VAT off completely. Biscuit CRM does that for you: until you save a VAT number, new invoices have no VAT and no VAT column.</p>

      <h2>Make and send one in Biscuit CRM</h2>
      <ol>
        <li><strong>Add your details once.</strong> Name, address and bank details go on every invoice. If you trade under a business name, write both, such as “Priya Shah, trading as Shah Garden Design”.</li>
        <li><strong>Add the customer,</strong> with their address.</li>
        <li><strong>Choose Invoice</strong> beside their name. Say what you did, what it costs and the supply date. Biscuit CRM tells you if something the law asks for is missing.</li>
        <li><strong>Issue it.</strong> It gets the next number and becomes a PDF.</li>
        <li><strong>Send it</strong> from your own Gmail or Outlook, or download the PDF and send it however you like.</li>
      </ol>
      <p>When the money arrives, record it or import your bank statement and let Biscuit CRM match it. Part payments are fine.</p>

      <h2>When someone pays late</h2>
      <p>If you didn’t agree a date, payment is late 30 days after the customer gets the invoice, or after you deliver if that’s later. When another business pays you late, you can usually charge interest of 8% above the Bank of England base rate, unless your contract sets a different rate.</p>
      <p>Most late invoices only need a nudge. Biscuit CRM can write a polite reminder before the due date and again 1, 14 and 30 days after.</p>

      <h2>Invoices you send again and again</h2>
      <p>For a retainer, a subscription or a service plan, set up a repeat invoice. Biscuit CRM makes a draft for each period, and you check it before it goes.</p>

      <h2>What Biscuit CRM doesn’t do for you</h2>
      <ul>
        <li><strong>Your tax return.</strong> It shows your income, costs and profit, but doesn’t send anything to HMRC for Income Tax.</li>
        <li><strong>Making Tax Digital for Income Tax.</strong> Sole traders whose 2024 to 2025 return showed more than £50,000 from self-employment and property before expenses have had to use it since 6 April 2026. The limit falls to £30,000 in April 2027 and £20,000 in April 2028. If that’s you, Biscuit CRM can <a href={GUIDES.incomeTax.path}>add up each update</a>, but you need software HMRC recognises to send it.</li>
        <li><strong>Keep your only copy.</strong> Your records live in your browser, so switch on backups. You must keep them for at least 5 years after the 31 January deadline for that tax year.</li>
      </ul>
      <p>Biscuit CRM is an early release, so keep your own copy of every invoice you send while you get to know it.</p>
    </GuidePage>
  );
}
