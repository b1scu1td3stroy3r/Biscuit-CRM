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
        ['GOV.UK: pay your VAT bill', 'https://www.gov.uk/pay-vat'],
        ['GOV.UK: VAT return deadlines', 'https://www.gov.uk/submit-vat-return/deadline'],
        ['GOV.UK: VAT records (Notice 700/21)', 'https://www.gov.uk/guidance/record-keeping-for-vat-notice-70021'],
        ['GOV.UK: Making Tax Digital for Income Tax', 'https://www.gov.uk/guidance/find-out-if-and-when-you-need-to-use-making-tax-digital-for-income-tax'],
      ]}
    >
      <p><strong>The short version:</strong> Biscuit CRM keeps the digital records and works out the nine boxes. <strong>It can’t send the return to HMRC.</strong> You bring its file into software from HMRC’s list, which does the sending, then pay on GOV.UK.</p>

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
        <li>Makes a spreadsheet of them for bridging software, in the same cells every quarter.</li>
        <li>Shows what to pay, when it’s usually due and the reference to use, with a link to pay on GOV.UK.</li>
      </ul>

      <h2>How you send it</h2>
      <p>Software on HMRC’s list has approval to send returns for its customers. Biscuit CRM is free, open source and has no company behind it, so it doesn’t. Bridging software takes figures from a spreadsheet and sends them, and some of it’s free.</p>
      <ol>
        <li>In Biscuit CRM, open Money, then VAT and HMRC, and choose the quarter.</li>
        <li>Check the figures, then press <strong>Download for bridging software</strong>.</li>
        <li>Open the file in <a href="https://www.gov.uk/guidance/find-software-thats-compatible-with-making-tax-digital-for-vat" target="_blank" rel="noopener noreferrer">software from HMRC’s list</a> that works with spreadsheets, and send the return.</li>
        <li><a href="https://www.gov.uk/pay-vat" target="_blank" rel="noopener noreferrer">Pay on GOV.UK</a>, using your 9-digit VAT number as the reference.</li>
      </ol>
      <p>Don’t retype the figures or copy and paste them into the other program. That breaks the digital link.</p>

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
        <li><strong>Someone other than the developer</strong> has checked the VAT rules and the ledger behind them.</li>
        <li><strong>No real return</strong> has been sent from its figures yet, and the file hasn’t been tried in every bridging program. If you’re the first, have your accountant check the figures before you send them.</li>
      </ul>

      <h2>What about Income Tax?</h2>
      <p>Making Tax Digital for <strong>Income Tax</strong> is separate. It started on 6 April 2026 for sole traders and landlords with more than £50,000 of income from self-employment and property. Biscuit CRM can <a href={GUIDES.incomeTax.path}>add up each update</a>, but you’d need other software to send it.</p>
    </GuidePage>
  );
}
