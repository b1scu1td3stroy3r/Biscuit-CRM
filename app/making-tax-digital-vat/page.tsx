import GuidePage from '../../components/GuidePage';
import { GUIDES, guideMetadata } from '../../lib/guides';
import { REPO } from '../../lib/supportLinks';

export const metadata = guideMetadata(GUIDES.vat);

export default function MakingTaxDigitalVat() {
  return (
    <GuidePage
      guide={GUIDES.vat}
      heading="Making Tax Digital for VAT, and where Biscuit CRM fits"
      intro="If you’re VAT registered, you have to keep digital records and send your returns with software. Here’s what that means, and how far Biscuit CRM can take you today."
      sources={[
        ['HMRC: Making Tax Digital for VAT (Notice 700/22)', 'https://www.gov.uk/government/publications/vat-notice-70022-making-tax-digital-for-vat/vat-notice-70022-making-tax-digital-for-vat'],
        ['GOV.UK: find compatible software', 'https://www.gov.uk/guidance/find-software-thats-compatible-with-making-tax-digital-for-vat'],
        ['GOV.UK: VAT return deadlines', 'https://www.gov.uk/submit-vat-return/deadline'],
        ['GOV.UK: VAT records (Notice 700/21)', 'https://www.gov.uk/guidance/record-keeping-for-vat-notice-70021'],
        ['GOV.UK: Making Tax Digital for Income Tax', 'https://www.gov.uk/guidance/find-out-if-and-when-you-need-to-use-making-tax-digital-for-income-tax'],
      ]}
    >
      <p><strong>The short version:</strong> Biscuit CRM keeps the digital records and works out the nine boxes. It can send the return too, but only once HMRC has approved an application in your own business’s name. Nobody has filed a real return through Biscuit CRM yet, so keep your current way of filing for now.</p>

      <h2>What the rules ask for</h2>
      <p>Every VAT-registered business has to follow them, whatever its turnover, unless HMRC has agreed an exemption.</p>
      <ul>
        <li><strong>Digital records.</strong> The date, value and VAT rate of what you sell, and the date, value and VAT claimed on what you buy.</li>
        <li><strong>Returns sent by software,</strong> straight from those records.</li>
        <li><strong>Digital links.</strong> Once figures are in your software, they have to move between programs digitally. Importing a file counts. Retyping them, or copying and pasting, doesn’t.</li>
      </ul>
      <p>Returns are usually due every three months. You have one calendar month and 7 days after the period ends to send the return and pay. Keep your VAT records for at least 6 years.</p>

      <h2>What Biscuit CRM does</h2>
      <ul>
        <li>Records the VAT on every invoice, bill, payment and refund as you enter it.</li>
        <li>Works out the nine boxes when invoices are issued, or when money moves if you use cash accounting.</li>
        <li>Shows the figures behind the return before anything is sent.</li>
        <li>Connects to HMRC to show your VAT periods, send the return and keep HMRC’s receipt.</li>
      </ul>

      <h2>Why you need your own HMRC application</h2>
      <p>Software on HMRC’s list has approval to file for its customers. Biscuit CRM is free, open source and has no company behind it, so it doesn’t. Instead, your business applies to HMRC as the user of its own software and adds what HMRC gives it to Biscuit CRM.</p>
      <ol>
        <li>Register on HMRC’s Developer Hub with your business’s details.</li>
        <li>Create an application and try it on HMRC’s test service with a made-up business.</li>
        <li>Apply to go live. HMRC decides each application, and there’s no promise it will say yes.</li>
        <li>Add your live details in Biscuit CRM, under Finance, then Tax &amp; HMRC.</li>
      </ol>
      <p>Allow about an hour, plus HMRC’s waiting time. <a href={`${REPO}/blob/main/docs/hmrc-own-credentials.md`} target="_blank" rel="noopener noreferrer">The full guide has every step</a>.</p>
      <p>If that sounds like more than you want to take on, use software from HMRC’s own list to file, and Biscuit CRM for everything else.</p>

      <h2>When Biscuit CRM isn’t right for your VAT</h2>
      <p>It doesn’t handle these, so don’t use its figures if any applies to you:</p>
      <ul>
        <li>The Flat Rate Scheme, or retail and margin schemes</li>
        <li>The reverse charge on invoices <strong>you send</strong>, such as for some construction work. Biscuit CRM does work it out on suppliers’ bills</li>
        <li>Import VAT you account for on your return</li>
        <li>Partial exemption, when some of your sales are exempt</li>
      </ul>

      <h2>How far it’s been tested</h2>
      <ul>
        <li>HMRC’s <strong>test service</strong> has accepted returns from Biscuit CRM, including one sent through a business’s own application.</li>
        <li><strong>Someone other than the developer</strong> has checked the VAT rules and the ledger behind them.</li>
        <li><strong>No real return</strong> has been filed yet. If you’re the first, have your accountant check the figures before you send it.</li>
      </ul>

      <h2>What about Income Tax?</h2>
      <p>Making Tax Digital for <strong>Income Tax</strong> is separate. It started on 6 April 2026 for sole traders and landlords with more than £50,000 of income from self-employment and property. Biscuit CRM can <a href={GUIDES.incomeTax.path}>add up each update</a>, but you’d need other software to send it.</p>
    </GuidePage>
  );
}
