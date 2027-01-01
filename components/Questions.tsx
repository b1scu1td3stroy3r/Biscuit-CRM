import React from 'react';
import { GUIDES } from '../lib/guides';
import { DONATE_URL, REPO, SECURITY_REPORT_URL, SUPPORT_EMAIL } from '../lib/supportLinks';

// Every common question, in one place: /faq shows them all and the front page
// picks a few, so an answer can't say two things. Only say what the README's
// capability register backs up.

export type Question = { q: string; a: React.ReactNode; front?: true };
export type Topic = { id: string; title: string; note?: string; items: Question[] };

/** Shown wherever tax rules are explained. */
export const NOT_ADVICE = 'This is general information, not tax, accounting or legal advice. HMRC hasn’t approved or endorsed Biscuit CRM.';

const doc = (name: string) => `${REPO}/blob/main/docs/${name}`;

export const TOPICS: Topic[] = [
  { id: 'start', title: 'Getting started', items: [
    { q: 'What is Biscuit CRM?', a: 'A free, open-source app for running a business: customers, quotes, invoices, accounts, stock, jobs and your team, in one place. It runs in your web browser, and your records stay in storage you control.' },
    { q: 'Is it really free?', front: true, a: <>Yes. There’s no paid plan and no trial that runs out. The code is open source under the MIT licence. If Biscuit CRM is useful to you, you can <a href={DONATE_URL}>chip in towards running costs</a>, but it unlocks nothing. Other companies may charge for things you connect, such as Stripe’s card fees.</> },
    { q: 'Can I try it before putting my own records in?', a: <>Yes. Choose <strong>Look around with sample data</strong> on the <a href="/#start">sign-in page</a>. It’s a made-up business you can try anything in. There’s nothing to sign up for, and it’s deleted when you leave.</> },
    { q: 'Do I need a Google or Microsoft account?', front: true, a: 'No. With one, Biscuit CRM can keep backups in your own Drive or OneDrive and send invoices from your mailbox. Without one, type your name, set a passcode and back up to a folder in Chrome or Edge.' },
    { q: 'Do I need to install anything?', a: 'No. It’s a website, so there’s nothing to download. Chrome or Edge on a computer is the best choice: most testing has been in Chrome, and Firefox and Safari can’t save backups to a folder.' },
    { q: 'Does it work on a phone?', front: true, a: 'It runs in your phone’s browser and the main screens are laid out for a small one. Your records don’t follow you between devices by themselves: use team sync for that.' },
    { q: 'Is there a light mode, or help if I find screens hard to see?', a: <>Yes. The <strong>Display</strong> button at the top of every page has light and dark, cream, bigger text, high contrast, colours for colour blindness, less movement and a button that reads the screen aloud. It’s built to work with a keyboard and a screen reader, but nobody who relies on one has tested it yet, so please say if something doesn’t work.</> },
    { q: 'I work alone. Is it too much for me?', a: <>It shouldn’t be. It opens with five tabs: Customers, Quotes, Invoices, Money and Tasks. The rest stays under <strong>More</strong> until you want it.</> },
    { q: 'Can I use it outside the UK?', a: <>Yes, with limits. In Canada, Australia or New Zealand it follows your country’s dates, tax year and national holidays, and hides what only applies in the UK. You can keep your books in 18 currencies. You type in your own tax rates and Biscuit CRM adds them to your sales, but it can’t make a tax return outside the UK, and no accountant abroad has checked it. It’s only in English. For now it isn’t offered in the European Economic Area, which includes Ireland, or in the US. <a href={GUIDES.abroad.path}>What works in each country</a>.</> },
  ] },
  { id: 'data', title: 'Your data and security', items: [
    { q: 'Where are my records kept?', a: <>In the browser you use, with backups in your own Google Drive, OneDrive, folder or server. If you turn on team sync, they’re also in the shared place you choose. Biscuit CRM has no database of them. The <a href="/privacy">privacy notice</a> lists the few things that pass through its server.</> },
    { q: 'What happens if my computer breaks?', front: true, a: 'You restore your latest backup in a new browser. Records live in the browser you use, so anything that hasn’t been backed up or shared goes with it. Switch backups on in your first few minutes.' },
    { q: 'What if I clear my browsing data?', a: 'That deletes the records in that browser. Restore your latest backup to get them back. Anything that wasn’t backed up or shared can’t be recovered, by you or by Biscuit CRM.' },
    { q: 'Can Biscuit CRM’s developer see my records?', a: 'No. Biscuit CRM never stores them, so there’s nothing to look at. A few details pass through its server when you ask for something, such as a card payment or a VAT return, and it keeps no copy.' },
    { q: 'Are my backups encrypted?', a: <>Only if you turn it on, under <strong>Backups</strong>. Without it, anyone who can open your Drive, folder or server can read them. With it, they need your passphrase or your recovery key. Keep both safe, because nobody can reset them. <a href={doc('encrypted-backups.md')}>How it works</a>.</> },
    { q: 'I’ve forgotten my passcode. Can you reset it?', a: 'No, nobody can. If you sign in with just your name, go back, use a different name and restore your latest backup.' },
    { q: 'Can it help with scam calls and emails?', a: <>Yes. Paste in a message and it looks for fake senders and misleading links. If a call feels wrong, it asks a few quick questions and says what to do. After one, it writes a report for you to send. It can miss things, so if you’re asked for money or a code, hang up and ring back on a number you know.</> },
    { q: 'Does it use AI, and does that see my data?', a: 'Some optional features do, such as writing down calls or suggesting a reply. They run on your own computer, and Biscuit CRM doesn’t send your records to an AI company. They need an up-to-date browser and a large download. They can be wrong, so check what they write.' },
    { q: 'Does it work if Google, Microsoft or my internet goes down?', a: 'If Biscuit CRM is already open, you can carry on working, and your changes are shared when the connection is back. You need the internet to sign in or send email.' },
  ] },
  { id: 'money', title: 'Money and tax', note: NOT_ADVICE, items: [
    { q: 'Can it send my VAT return to HMRC?', front: true, a: <>No. It works out the nine boxes and makes a spreadsheet for bridging software, which sends the return. HMRC has a list of it, and some is free. Then Biscuit CRM shows what to pay, by when and with which reference, and links to GOV.UK to pay it. <a href={GUIDES.vat.path}>More about VAT and Biscuit CRM</a>. This isn’t tax advice.</> },
    { q: 'What about Making Tax Digital for Income Tax?', front: true, a: <>Biscuit CRM adds up your year so far under HMRC’s headings and makes a file, but it can’t send it. You bring the file into software from HMRC’s list. Since April 2026, sole traders and landlords with more than £50,000 of income from self-employment and property have had to do this. The limit drops to £30,000 in April 2027 and £20,000 in April 2028. <a href={GUIDES.incomeTax.path}>Who has to, and when</a>. This isn’t tax advice.</> },
    { q: 'Is Biscuit CRM approved by HMRC?', a: 'No. HMRC hasn’t approved or endorsed it.' },
    { q: 'Does it connect to my bank?', a: 'There’s no live bank feed. Download a statement from your bank as a CSV or OFX file and import it. Payments that clearly match an invoice or bill are ticked off for you, and the rest are suggested.' },
    { q: 'Can customers pay me with PayPal?', a: <>Yes, through your own PayPal business account. Biscuit CRM takes no cut, but PayPal charges its usual fee. It’s new, and hasn’t been tried with real money yet. <a href={doc('paypal.md')}>Set up PayPal</a>.</> },
    { q: 'Can customers pay me by card?', a: <>Yes, through your own Stripe account. Biscuit CRM takes no cut and never holds the money, but Stripe charges its usual fee. It has worked with Stripe’s test cards, not yet with real money. <a href={doc('card-payments.md')}>Set up card payments</a>.</> },
    { q: 'Does it run payroll?', a: 'No. Work out wages, tax and pensions in payroll software, then record the totals in Biscuit CRM so your books are right.' },
    { q: 'Can my accountant see the books?', a: <>Yes. Send them a locked copy and give them the code another way, such as by phone. They open it in their browser with no account, and can send back questions and suggested entries for you to accept. No accountant has used this yet. <a href={doc('accountant-access.md')}>How to share the books</a>.</> },
  ] },
  { id: 'team', title: 'Working with a team', items: [
    { q: 'Can my team use it too?', front: true, a: 'Yes. Team sync is in beta. It shares records through a SharePoint site or a network drive that your business already controls, and asks you to choose if two people change the same detail.' },
    { q: 'Can my team share through Google Drive?', a: 'Not at the moment. It needs permission to see every file in your Drive, so it’s switched off on biscuitcrm.app. Your team can share through a network drive or SharePoint instead, and you can still sign in with Google and keep your backups in Drive.' },
    { q: 'Who in my team can see what?', a: <>Everyone who can open your shared folder or site can read nearly everything in it, whatever their role in Biscuit CRM. Roles change the screens, not the access. Wages and HR requests aren’t shared, and private channels and locked details are encrypted. Share the folder only with people who should see it. <a href={doc('sync-and-access.md')}>More about access</a>.</> },
    { q: 'Why does Google say it hasn’t verified Biscuit CRM?', a: <>Google has verified Biscuit CRM’s name and logo, but hasn’t yet reviewed it for adding events to your calendar and sending email as you. Until it does, Google may show a warning, and it limits how many people can sign in. If your business uses Google Workspace, your admin can mark Biscuit CRM as trusted. The <a href="/privacy#google">privacy notice</a> lists every permission and what it’s for.</> },
    { q: 'Do I need an IT admin?', a: 'For team sync on Microsoft 365, yes: an admin approves Biscuit CRM once and gives it one SharePoint site. Working alone, no.' },
  ] },
  { id: 'moving', title: 'Moving in, and moving out', items: [
    { q: 'Can I move from Xero or QuickBooks?', front: true, a: <>You can bring your customers, invoices, products and opening balances across from their exported files. <a href={GUIDES.moving.path}>The guide</a> lists what to export and what doesn’t come across. Run both side by side until you’re happy the figures agree.</> },
    { q: 'Can I import from a spreadsheet?', a: <>Yes. <strong>Import data</strong> has templates for customers, suppliers, stock, staff and quotes. Fill one in, save it as a CSV file and import it.</> },
    { q: 'Can I leave and take my records with me?', a: 'Yes. Your backups are yours, and there’s no account to close. You can also download your ledger, trial balance and customer groups as spreadsheets.' },
    { q: 'What if Biscuit CRM stops being developed?', a: <>Your records and backups stay with you, and the code is public, so you or someone you trust can <a href={REPO}>run your own copy</a>. If the site ever had to close, you’d get as much notice on it as possible.</> },
  ] },
  { id: 'help', title: 'Trust and help', items: [
    { q: 'Is it ready to run my business on?', a: <>Not on its own yet. It’s an early release, and no business has run on it for a full month. Use it alongside what you have now and keep your backups switched on. The <a href={`${REPO}#capability-register`}>capability register</a> says what’s been tested and what hasn’t.</> },
    { q: 'Who makes it?', front: true, a: <>Terry White, a Computing and IT student and ethical hacker. There’s no company behind it. <a href="/about">Read the story</a>.</> },
    { q: 'How do I get help?', a: <>Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. One person answers, so there’s no promised reply time. Please don’t send customer or staff details.</> },
    { q: 'How do I report a bug or suggest something?', a: <><a href={`${REPO}/issues/new/choose`}>Post it on GitHub</a>, or email if you don’t have an account there. GitHub posts are public, so leave out business and personal details. For a security problem, <a href={SECURITY_REPORT_URL}>report it privately</a> instead.</> },
  ] },
];

export const ON_FRONT_PAGE = TOPICS.flatMap((t) => t.items).filter((i) => i.front);

/** Opens and closes without scripts, and search engines read every answer. */
export function QuestionList({ items }: { items: Question[] }) {
  return (
    <div className="border-b border-slate-700">
      {items.map(({ q, a }) => (
        <details key={q} className="group border-t border-slate-700">
          <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden py-4 flex items-center justify-between gap-4 text-lg font-semibold hover:text-amber-300">
            {q}<span aria-hidden="true" className="text-2xl leading-none font-normal text-amber-400 group-open:rotate-45 motion-safe:transition-transform">+</span>
          </summary>
          <p className="pb-5 text-slate-300 leading-relaxed max-w-2xl [&_a]:text-amber-400 [&_a]:underline">{a}</p>
        </details>
      ))}
    </div>
  );
}
