import { GUIDES } from '../lib/guides';
import { DONATE_URL, REPO, SOURCEFORGE_URL } from '../lib/supportLinks';

// The front page below the sign-in: what Biscuit does, where records live, how
// far to trust it and common questions. Plain HTML from the server, so search
// engines read all of it. Only say what the README's capability register backs up.

const heading = 'slab text-2xl sm:text-4xl sm:leading-tight font-bold';
const wide = 'max-w-6xl mx-auto px-5 sm:px-8';

const SALE: [string, string][] = [
  ['Send a quote', 'Pick a customer, add your lines, print it or save it as a PDF. When they say yes, it becomes an invoice.'],
  ['Send the invoice', 'A numbered PDF, emailed from your own Gmail or Outlook. Take part payments and set reminders for late payers.'],
  ['Match the payment', 'Import your bank statement. Payments that clearly match an invoice are ticked off for you.'],
  ['See where you stand', 'What you’re owed, what came in and went out, and your profit since April.'],
];

const DOES: [string, React.ReactNode][] = [
  ['Accounts and VAT', <>Double-entry ledger, profit and loss, balance sheet, supplier bills, expenses and mileage, and VAT returns worked out on either basis. <a href={GUIDES.incomeTax.path}>Income Tax totals</a> for sole traders.</>],
  ['Customers', 'Everyone you deal with, what they’ve bought and what they owe, from first enquiry onwards.'],
  ['Stock and buying', 'Purchase orders, goods in, picking and dispatch. Scan barcodes, follow batches and make things from recipes.'],
  ['Jobs and hire', 'Book work at customers’ addresses with photos, hours and a signature, hire out equipment, and invoice when it’s done.'],
  ['Builders and trades', <>Hold back the right amount from subcontractors, with <a href={GUIDES.cis.path}>CIS statements</a> and the figures for your monthly return.</>],
  ['A till', 'Sell over the counter for cash or on your own card machine, give refunds, and count up at the end of the day.'],
  ['Your website', 'Make a simple website and host it yourself, or add enquiry forms, live chat, meeting booking and surveys. Those run on a free Cloudflare account of your own.'],
  ['Marketing', 'Emails from your own mailbox, follow-ups that run while Biscuit is open, and social posts to plan and check, with consent kept properly.'],
  ['Customer problems', 'Tickets with a history of who did what, and targets for answering in time.'],
  ['Your team', 'Rota, leave, training, hiring, messages and a handbook, when you take people on.'],
  ['Projects', 'Boards with your own columns, forms to fill in on a phone, and dashboards.'],
  ['Moving in', 'Bring customers, invoices, products and opening balances from Xero, QuickBooks or a spreadsheet.'],
];

const QUESTIONS: [string, React.ReactNode][] = [
  ['Is it really free?', <>Yes. There’s no paid plan and no trial that runs out. The code is open source under the MIT licence. If Biscuit is useful to you, you can <a href={DONATE_URL} target="_blank" rel="noopener noreferrer">chip in towards running costs</a>, but it unlocks nothing.</>],
  ['Do I need a Google or Microsoft account?', 'No. With one, Biscuit can keep backups in your own Drive or OneDrive and send invoices from your mailbox. Without one, type your name, set a passcode and back up to a folder in Chrome or Edge.'],
  ['Can it send my VAT return to HMRC?', <>It’s built for Making Tax Digital, and HMRC’s test system has accepted its returns. To file real ones, your business <a href={`${REPO}/blob/main/docs/hmrc-own-credentials.md`} target="_blank" rel="noopener noreferrer">registers its own application with HMRC</a> and adds it to Biscuit. Nobody has filed a real return this way yet, so keep your current way of filing for now. <a href={GUIDES.vat.path}>More about VAT and Biscuit</a>.</>],
  ['What about Making Tax Digital for Income Tax?', <>Biscuit adds up your year so far under HMRC’s headings and makes a file, but it can’t send it. You bring the file into software from HMRC’s list. Since April 2026, sole traders and landlords with more than £50,000 of income from self-employment and property have had to do this. The limit drops to £30,000 in April 2027 and £20,000 in April 2028. <a href={GUIDES.incomeTax.path}>Who has to, and when</a>.</>],
  ['Can I move from Xero or QuickBooks?', <>You can bring your customers, invoices, products and opening balances across from their exported files. <a href={GUIDES.moving.path}>The guide</a> lists what to export and what doesn’t come across. Run both side by side until you’re happy the figures agree.</>],
  ['What happens if my computer breaks?', 'You restore your latest backup in a new browser. Records live in the browser you use, so anything that hasn’t been backed up or shared goes with it. Switch backups on in your first few minutes.'],
  ['Can my team use it too?', 'Yes. Team sync is in beta. It shares records through a Google Drive folder, a SharePoint site or a network drive that your business already controls, and asks you to choose if two people change the same detail.'],
  ['Does it work on a phone?', 'It runs in your phone’s browser and the main screens are laid out for a small one. Your records don’t follow you between devices by themselves: use team sync for that.'],
];

export default function FrontPage() {
  return (
    <>
      {/* The two pictures end up the same height. A phone only gets the phone one: the other would be too small to read. */}
      <div className={`${wide} pb-16 sm:pb-28 flex justify-center gap-6`}>
        <div className="hidden md:block min-w-0 flex-[1600_1_0%]"><img src="/front/customers.webp" width={1600} height={900} loading="lazy" alt="The Customers screen in Biscuit’s sample business, listing who owes money, with quote and invoice buttons beside each customer" className="w-full rounded-xl border border-slate-700" /></div>
        <div className="min-w-0 max-w-64 md:max-w-none md:flex-[458_1_0%]"><img src="/front/money-phone.webp" width={600} height={1180} loading="lazy" alt="The Money screen on a phone: owed to you, in this month, out this month and profit this tax year" className="w-full rounded-xl border border-slate-700" /></div>
      </div>

      <section className={`${wide} pb-20 sm:pb-28 grid lg:grid-cols-[1fr_1.6fr] gap-8 lg:gap-16`}>
        <div>
          <h2 className={heading}>From quote to paid</h2>
          <p className="mt-4 text-slate-300 leading-relaxed max-w-md">Working alone? Biscuit opens with five tabs: Customers, Quotes, Invoices, Money and Tasks. Everything else is there when you need it.</p>
          <p className="mt-4"><a href={GUIDES.invoicing.path} className="text-amber-400 underline">What a sole trader’s invoice must include</a></p>
        </div>
        <ol className="space-y-7">
          {SALE.map(([title, text], i) => (
            <li key={title} className="grid grid-cols-[2.5rem_1fr] sm:grid-cols-[3.5rem_1fr]">
              <span aria-hidden="true" className="slab text-2xl sm:text-3xl font-bold leading-none text-amber-400">{i + 1}</span>
              <div>
                <h3 className="text-lg font-semibold">{title}</h3>
                <p className="mt-1 text-slate-300 leading-relaxed max-w-xl">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section id="data" className="scroll-mt-0 bg-amber-500 text-slate-950">
        <div className={`${wide} py-16 sm:py-24`}>
          <h2 className="slab text-3xl sm:text-5xl lg:text-6xl sm:leading-[1.1] font-extrabold max-w-4xl">Your biscuits, your tin</h2>
          <p className="mt-5 text-lg leading-relaxed max-w-2xl">Most business software keeps your records on its own servers, and you pay for as long as you need them. Biscuit has no database of your records. You keep it, and you can leave whenever you like.</p>
          <dl className="mt-12 grid md:grid-cols-3 border-t-2 border-slate-950 md:divide-x-2 divide-slate-950">
            <div className="py-6 md:pr-8 border-b-2 md:border-b-0 border-slate-950"><dt className="slab text-xl font-bold">In your browser</dt><dd className="mt-2 leading-relaxed">Everything you type, on the computer you typed it on.</dd></div>
            <div className="py-6 md:px-8 border-b-2 md:border-b-0 border-slate-950"><dt className="slab text-xl font-bold">In your own storage</dt><dd className="mt-2 leading-relaxed">Backups and team records, in your Google Drive, OneDrive, SharePoint, a folder or a network drive.</dd></div>
            <div className="py-6 md:pl-8"><dt className="slab text-xl font-bold">On Biscuit’s servers</dt><dd className="mt-2 leading-relaxed">None of your records. Requests to HMRC and Companies House pass through without being stored. There are no trackers. <a href="/privacy" className="underline font-semibold">Read the privacy notice</a></dd></div>
          </dl>
        </div>
      </section>

      <section id="what" className={`${wide} scroll-mt-6 py-20 sm:py-28`}>
        <h2 className={heading}>What else is in the tin</h2>
        <dl className="mt-10 grid md:grid-cols-2 gap-x-16">
          {DOES.map(([title, text]) => (
            <div key={title} className="py-5 border-t border-slate-700">
              <dt className="text-lg font-semibold">{title}</dt>
              <dd className="mt-1 text-slate-300 leading-relaxed [&_a]:text-amber-400 [&_a]:underline">{text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={`${wide} pb-20 sm:pb-28 grid lg:grid-cols-[1fr_1.6fr] gap-6 lg:gap-16`}>
        <h2 className={heading}>Before you rely on it</h2>
        <div className="space-y-4 text-slate-300 leading-relaxed max-w-2xl">
          <p>Biscuit is an early release. Someone other than the developer has checked its VAT rules and ledger, and whole sales have been run from first enquiry to money in the bank by up to nine people on real accounts, using made-up data. A lot was added in December 2026 and is newer than that. No business has run on it for a full month yet.</p>
          <p>So use it alongside what you have now, keep your backups switched on, and move over when it has earned it. <a href={`${REPO}#capability-register`} target="_blank" rel="noopener noreferrer" className="text-amber-400 underline">See exactly what’s been tested and what hasn’t</a>.</p>
        </div>
      </section>

      <section id="questions" className={`${wide} scroll-mt-6 pb-20 sm:pb-28 grid lg:grid-cols-[1fr_1.6fr] gap-8 lg:gap-16`}>
        <h2 className={heading}>Questions</h2>
        <div className="border-b border-slate-700">
          {QUESTIONS.map(([q, a]) => (
            <details key={q} className="group border-t border-slate-700">
              <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden py-4 flex items-center justify-between gap-4 text-lg font-semibold hover:text-amber-300">
                {q}<span aria-hidden="true" className="text-2xl leading-none font-normal text-amber-400 group-open:rotate-45 motion-safe:transition-transform">+</span>
              </summary>
              <p className="pb-5 text-slate-300 leading-relaxed max-w-2xl [&_a]:text-amber-400 [&_a]:underline">{a}</p>
            </details>
          ))}
        </div>
      </section>

      <footer className="border-t border-slate-800">
        <div className={`${wide} py-10 flex flex-wrap items-center justify-between gap-6`}>
          <a href="#start" className="px-5 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold">Get started</a>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-300 [&_a]:underline">
            {Object.values(GUIDES).map((g) => <li key={g.path}><a href={g.path}>{g.link}</a></li>)}
            <li><a href={REPO} target="_blank" rel="noopener noreferrer">See the code</a></li>
            <li><a href={SOURCEFORGE_URL} target="_blank" rel="noopener noreferrer">Biscuit on SourceForge</a></li>
            <li><a href="/about">About Biscuit</a></li>
            <li><a href="/privacy">Privacy</a></li>
            <li><a href="/terms">Terms</a></li>
            <li><a href={DONATE_URL} target="_blank" rel="noopener noreferrer">Chip in</a></li>
          </ul>
        </div>
      </footer>
    </>
  );
}
