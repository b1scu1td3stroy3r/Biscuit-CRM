import LegalPage from '../../components/legal/LegalPage';
import { MAINTAINER, PRIVACY_EMAIL, REPO } from '../../lib/supportLinks';
import { pageMetadata } from '../../lib/site';

export const metadata = pageMetadata('/privacy', 'Privacy Notice | Biscuit CRM', 'What stays with your business, what passes through Biscuit CRM’s servers, and why. No analytics, no advertising trackers, no list of who uses it.');

export default function Privacy() {
  return (
    <LegalPage title="Privacy notice" updated="1 January 2027">
      <p>
        Biscuit CRM is free, open-source business software, built so that your business&apos;s records are never kept by
        Biscuit CRM. This notice says what stays with you, what passes through Biscuit CRM&apos;s servers, and why.
      </p>
      <h2>The short version</h2>
      <ul>
        <li>Your records stay in your browser and in storage your business chooses. Biscuit CRM has no database of them.</li>
        <li>A few things have to pass through Biscuit CRM&apos;s server, such as signing in, VAT returns and card payments. It doesn&apos;t store them, though the hosting provider keeps basic request logs for a short time.</li>
        <li>There are no analytics, adverts or trackers, and nothing is sold or used to train AI.</li>
      </ul>

      <h2>Who is responsible for what</h2>
      <ul>
        <li><strong>Your business</strong> decides what records to keep in Biscuit CRM (customers, staff, invoices and so on) and is the controller of that data under UK GDPR. If you&apos;re a customer or employee of a business that uses Biscuit CRM, ask that business about your data: I don&apos;t have it.</li>
        <li><strong>{MAINTAINER}</strong>, who makes Biscuit CRM and runs the hosted copy at biscuitcrm.app, is the controller of the sign-in, security and contact details described below. He does this as an individual: there is no company behind Biscuit CRM. In this notice, &quot;I&quot; means him.</li>
        <li><strong>For your customers&apos; or suppliers&apos; details that pass through the server because you asked</strong>, such as a customer&apos;s name on a card payment, I act for your business as its processor, under the <a href="/terms#processing">data processing terms</a>.</li>
        <li>If you run your own copy of Biscuit CRM, you are responsible for that copy instead.</li>
      </ul>
      <p>Questions about privacy: <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>. Please don&apos;t post personal details in GitHub issues, which are public.</p>

      <h2>What stays with you</h2>
      <ul>
        <li>Business records are stored in your browser (IndexedDB) on your device.</li>
        <li>Backups, call recordings and documents are written to your own Google Drive or OneDrive, and shared team data to your own SharePoint, using your own sign-in, or to a folder or server you choose. Biscuit CRM&apos;s servers never receive them.</li>
        <li>If you use Biscuit CRM without a Google or Microsoft account, there are no sign-in tokens. Biscuit CRM&apos;s server only sees the hosting logs below, and any lookup, card payment or VAT request you choose to make.</li>
        <li>Scam check looks at emails and messages in your browser and doesn&apos;t keep them. If you choose to listen for warning signs on a call, your browser turns the speech into words on your own computer, and nothing is recorded or kept.</li>
        <li>If you choose to have a call written down, your browser turns the speech into words on your own computer. The words are kept in your browser, for 90 days unless your business changes that, and in your backups. They reach your team&apos;s shared storage only if you share that call. If your browser has its own AI, you can ask it to read a call; it runs on your computer.</li>
        <li>Questions you ask about your money are answered in your browser. If your browser has its own AI, it may be given the question, but none of your records. It runs on your computer.</li>
        <li>If you switch on webhooks, the messages you chose go through your own Cloudflare account to the app you named. They don&apos;t pass through Biscuit CRM&apos;s servers.</li>
        <li>Calls in Messages go straight between the people in them, encrypted, and aren&apos;t recorded. To connect, each browser asks Cloudflare&apos;s free service what its public address is, so Cloudflare sees that address. The people in a call can see each other&apos;s too. If your business adds its own call relay on Cloudflare, calls that can&apos;t go direct pass through it, still encrypted.</li>
        <li>If you send your books to your accountant, you save an encrypted file and send it yourself. They open it in their own browser with a code you give them. Neither the file nor the code is sent to Biscuit CRM, and nothing is kept in their browser.</li>
        <li>Emails (invoices, reminders, campaigns) are sent from your own Gmail or Outlook mailbox, straight from your browser.</li>
        <li>If you turn on reading customers&apos; emails (Outlook only), your browser reads them straight from Microsoft and keeps the ones with your customers on your computer. They don&apos;t go through a Biscuit CRM server. An answer to an enquiry or ticket is put with it, so your team can see that one if you use team sync.</li>
      </ul>

      <h2>What passes through Biscuit CRM&apos;s servers</h2>
      <ul>
        <li><strong>Sign-in tokens.</strong> When you sign in with Google or Microsoft, the server exchanges the sign-in code for tokens. Long-lived tokens are encrypted and kept only in secure cookies on your device; the server keeps no copy. For Google and Microsoft, short-lived access tokens are given to your browser so it can reach your storage directly.</li>
        <li><strong>HMRC Making Tax Digital.</strong> This is switched off on biscuitcrm.app, so nothing is sent to HMRC. You download your VAT figures and send them yourself. On a copy of Biscuit CRM that has it switched on, VAT returns and lookups are sent to HMRC through the server, with the fraud prevention information the law requires (for example your device&apos;s IP address, browser, screen size, time zone, your name in Biscuit CRM and an ID for your browser). Biscuit CRM keeps no copy. If you add your business&apos;s own HMRC application, its secret is encrypted and kept only in a secure cookie on your device.</li>
        <li><strong>Lookups.</strong> Companies House searches, searches for local businesses, exchange rates and UK bank holidays are fetched through the server from Companies House, postcodes.io, a copy of OpenStreetMap run by Private.coffee or, when that’s busy, by Christian Dresel in Germany, Frankfurter (an exchange rate service) and GOV.UK. They get the search (a name, a company number, or a kind of business and a place), or the currency and date, and not who asked.</li>
        <li><strong>Card payments</strong>, if your business takes them, are handled by your own Stripe account. Card details go to Stripe directly, never to Biscuit CRM. The limited Stripe key you connect is encrypted and kept only in a secure cookie on your device; the server uses it to create and check payments (the amount, the invoice, and your customer&apos;s name and account number, or their email address for a receipt) and keeps no copy. Stripe&apos;s script loads only when you open a payment form.</li>
        <li><strong>PayPal payments</strong>, if your business takes them, are handled by your own PayPal account, on PayPal&apos;s own page. The PayPal app you connect has its secret encrypted and kept only in a secure cookie on your device; the server uses it to create, check and cancel links (the amount and the invoice number, not your customer&apos;s name) and keeps no copy.</li>
        <li><strong>Hosting logs.</strong> The hosting provider (Vercel) records basic request logs, such as IP address, time, browser and the address requested, for security and troubleshooting, and keeps them for a short period under its own policy. What you look up at Companies House, and your VAT number, are sent in a way that keeps them out of that address. A search for local businesses is in it: the place and the kind of business. Vercel may also note the requests the server makes for you, and the addresses HMRC and Companies House use include the VAT number or what you looked up.</li>
        <li><strong>Limits.</strong> To stop anyone flooding a lookup, the server counts requests from each IP address. The count is held in memory and never saved.</li>
      </ul>
      <p>Biscuit CRM has no database of customers, no analytics or advertising trackers, and no list of who uses it, apart from any addresses businesses give me for important notices.</p>

      <h2 id="google">Your Google or Microsoft account</h2>
      <p>Biscuit CRM asks for each permission only when it&apos;s needed, and your browser uses it directly.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr><th scope="col">When</th><th scope="col">What Biscuit CRM can use</th><th scope="col">What for</th></tr></thead>
          <tbody>
            <tr><td>Signing in</td><td>Your name, email address and account ID. With Microsoft, your job title too</td><td>Knowing who you are, and choosing your department</td></tr>
            <tr><td>Signing in</td><td>Files Biscuit CRM made or you chose (Google), or its own folder (OneDrive)</td><td>Backups, recordings and documents</td></tr>
            <tr><td>Signing in</td><td>Events in your calendar. With Google, only calendars you own, and Biscuit CRM uses only your main one</td><td>Adding leave and bookings, and checking when you&apos;re busy if you take bookings</td></tr>
            <tr><td>Turning on email</td><td>Sending email as you. This doesn&apos;t let Biscuit CRM read your mailbox</td><td>Invoices, reminders, campaigns and replies</td></tr>
            <tr><td>Turning on reading customers&apos; emails (Outlook only)</td><td>Reading your email. Microsoft&apos;s permission covers your whole mailbox. Biscuit CRM is given who each email is to and from, its date and subject, and opens only those with a customer</td><td>Showing customers&apos; emails in the inbox and on their record</td></tr>
            <tr><td>Turning on team sync</td><td>With Microsoft, only the SharePoint site your admin allows. Team sync through Google Drive is switched off, so Biscuit CRM doesn&apos;t ask Google for it</td><td>Reading and writing the shared team folder</td></tr>
          </tbody>
        </table>
      </div>
      <p>
        Biscuit CRM&apos;s use of information received from Google APIs follows the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including
        its Limited Use requirements. It&apos;s used only for the features above. It isn&apos;t sold, used for advertising, credit checks or training AI, or read by anyone at
        Biscuit CRM. It goes to someone else only when you ask, such as when you share a team folder or send an email.
      </p>

      <h2>Cookies and browser storage</h2>
      <p>Biscuit CRM uses only what it needs to work, so there&apos;s no cookie banner. All its cookies are locked so that scripts on the page can&apos;t read them.</p>
      <ul>
        <li><strong>While you sign in:</strong> one cookie that checks the reply is genuine, for 10 minutes.</li>
        <li><strong>Google or Microsoft sign-in,</strong> and which extra permissions you turned on: up to 180 days from when they were last renewed.</li>
        <li><strong>HMRC sign-in,</strong> and your own HMRC application if you add one: up to 18 months, if you connected to HMRC before this was switched off on 1 January 2027. Signing out removes it.</li>
        <li><strong>Your Stripe key or PayPal app,</strong> if you connect one: 180 days. Stripe may set its own cookies to prevent fraud when you open a payment form.</li>
        <li><strong>Biscuit CRM itself:</strong> a copy of its program files, so it opens with no connection. There&apos;s nothing about you in it, and you can turn it off under Backups.</li>
        <li><strong>Browser storage:</strong> your records and settings, and which version of the terms you agreed to and when, until you remove them. I don&apos;t get a copy unless you send me your receipt.</li>
      </ul>

      <h2>If you get in touch</h2>
      <p>
        Email to a biscuitcrm.app address is forwarded by ImprovMX to my Gmail inbox. ImprovMX keeps a record of who sent it, who to and its subject for 7 days, but not what it says. I use it to answer you, and delete it when it&apos;s
        no longer needed for that or for a record of a complaint. Anything you post on GitHub is public, and GitHub and Patreon handle your details under their own privacy notices.
      </p>

      <p>
        If you ask me to tell your business about data breaches or a change of processor, I keep the address you give me in the same inbox, and use it only for that. If you send me your receipt for agreeing to the terms, I keep it there too, as a record that you agreed. Tell me when you want it removed.
      </p>

      <h2>Optional webhook relay</h2>
      <p>
        If your business sets up the optional relay, it runs on your own Cloudflare account, not Biscuit CRM&apos;s. It handles incoming call pop-ups, payment events, unsubscribe links, website enquiry forms and the pages around them, job applications, meeting bookings, customer surveys, subscription pages, help articles, live chat, calls and texts to your own number, quicker messages between colleagues and posts from your own programs.
      </p>
      <ul>
        <li><strong>How long things stay:</strong> what it receives is encrypted while waiting, and deleted once your Biscuit CRM collects it, or after 7 days. Cloudflare can restore deleted data for up to 30 more days; it stays encrypted. A live chat is kept there, encrypted, until it ends.</li>
        <li><strong>Your own phone number:</strong> if Biscuit CRM answers it, calls, texts and voicemails go through your business&apos;s own account with Twilio, under its terms. Voicemails stay there until someone deletes them, and Twilio keeps its own record of calls and texts. Colleagues&apos; numbers are kept encrypted on your relay. Tell your callers in your own privacy notice.</li>
        <li><strong>Bookings:</strong> if you use your calendar for them, the times you&apos;re busy are sent to it, but never what you&apos;re doing.</li>
        <li><strong>Counting visits:</strong> it counts how often your form and booking pages are opened each day, and which link or website people came from. It uses no cookies for that and keeps nothing about who they were.</li>
        <li><strong>Help articles:</strong> it counts how often each is opened and whether people say it helped. So that each address gets one answer a day, it keeps a scrambled version of the address for a day.</li>
        <li><strong>Subscriptions for people:</strong> each person&apos;s page is kept there for good, not encrypted: what you offered, the price, your contact details, and when they subscribed and ended it. It doesn&apos;t hold their name or email address, unless you type one into the description.</li>
        <li><strong>Cloudflare&apos;s logs:</strong> Cloudflare handles each request, so it sees visitors&apos; IP addresses. The relay&apos;s set-up turns off its request logs, which would otherwise keep those and page addresses for up to 7 days. If your relay was set up before this was added, its guide says how to turn them off.</li>
      </ul>

      <h2>Optional customer portal</h2>
      <p>If your business sets up the optional customer portal (experimental), it runs on your own Cloudflare account, in the EU. You decide who gets a page, so tell your customers about it in your own privacy notice.</p>
      <ul>
        <li><strong>What goes there:</strong> for each customer you choose, a copy of their quotes, invoices and visits, any contract you ask them to sign, and your business&apos;s name, phone and email. If you let them order, it also has what they can buy at their prices, their delivery address, and their orders from the last 12 months. Suppliers can have a page with their purchase orders.</li>
        <li><strong>Shared Messages channels:</strong> if you share one with them, everything written in it and its files go there too, with the name of whoever wrote it.</li>
        <li><strong>What never goes there:</strong> bank details, costs or notes about them.</li>
        <li><strong>Who can open it:</strong> each copy is encrypted so that it opens only with a cookie on the customer&apos;s own device. That cookie is needed to sign them in, and there are no others.</li>
        <li><strong>What customers send back:</strong> an answer to a quote, a signature, an order, their name, a message or a file is encrypted so that only your Biscuit CRM can read it, and deleted once collected or after 30 days. If someone asks for a new link, the email address they type is kept the same way, with a scrambled version of their network address for about a day to stop floods.</li>
        <li><strong>How long copies stay:</strong> until you remove their access, or 30 days after Biscuit CRM last refreshed it. Cloudflare can restore deleted data for up to 30 more days; it stays encrypted.</li>
        <li><strong>Cloudflare&apos;s logs:</strong> as with the relay, Cloudflare sees visitors&apos; IP addresses, and the set-up turns off its request logs.</li>
      </ul>

      <h2>Lawful basis</h2>
      <ul>
        <li>Signing in and the features you use: necessary to provide the service you asked for (contract).</li>
        <li>HMRC fraud prevention information, where sending returns is switched on: a legal obligation under the Making Tax Digital regulations.</li>
        <li>Hosting logs and request limits: legitimate interests in keeping the service secure and working.</li>
        <li>Answering you when you get in touch: legitimate interests in replying and putting things right.</li>
        <li>Keeping an address for notices, or a receipt you send me: legitimate interests in telling your business what the data processing terms say I must, and in showing what was agreed.</li>
      </ul>

      <h2>Where data is processed</h2>
      <p>
        Biscuit CRM&apos;s server functions run in London (Vercel, region lhr1), and Vercel&apos;s worldwide network delivers the pages. Your own records are wherever your Google or
        Microsoft storage, folder or server is located. HMRC is in the UK. Google, Microsoft, Stripe, PayPal, Vercel, Cloudflare and ImprovMX may process data outside the UK
        under their own safeguards.
      </p>

      <h2>Your rights</h2>
      <ul>
        <li>Your records are yours to export, change or delete at any time: from Biscuit CRM, from your own storage, or by clearing your browser.</li>
        <li>Signing out removes Biscuit CRM&apos;s cookies. Your records stay in the browser, hidden from anyone who signs in with a different account. On a shared computer, use Backups, then &quot;Remove my data from this computer&quot;. You can also remove Biscuit CRM&apos;s access in your Google, Microsoft or HMRC account settings.</li>
        <li>For anything I hold, such as emails you&apos;ve sent, you can ask to see it, correct it, delete it, limit its use or have a copy to take elsewhere, and you can object to its use. Email <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>. It&apos;s free, and I&apos;ll answer within one month.</li>
        <li>Nothing here makes automated decisions about you.</li>
      </ul>

      <h2>Complaints</h2>
      <p>
        If you&apos;re unhappy with how your data has been handled, email <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a> with &quot;Complaint&quot; in the subject. I&apos;ll confirm
        I&apos;ve got it within 30 days, look into it without undue delay, and tell you the outcome. You can also complain to the <a href="https://ico.org.uk/make-a-complaint/">Information Commissioner&apos;s Office</a> at any time.
      </p>

      <h2>Security</h2>
      <p>
        Security problems can be reported privately as described in the <a href={`${REPO}/blob/main/SECURITY.md`}>security policy</a>.
        If a breach affects personal data, I will tell the ICO within 72 hours where the law requires it. I&apos;ll email any business that has given me an address for notices. I can&apos;t contact the others directly, so I&apos;ll also post a notice on this site and in the project&apos;s repository.
      </p>

      <h2>Changes</h2>
      <p>Changes to this notice are made in the open in the project&apos;s repository, and the date above is updated. <a href={`${REPO}/commits/main/app/privacy/page.tsx`}>See every version</a>.</p>
    </LegalPage>
  );
}
