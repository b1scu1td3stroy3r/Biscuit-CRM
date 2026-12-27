import LegalPage from '../../components/legal/LegalPage';

export const metadata = {
  title: 'Privacy notice · Biscuit CRM',
  description: 'What stays with your business, what passes through Biscuit’s servers, and why. No analytics, no advertising trackers, no list of who uses it.',
  alternates: { canonical: '/privacy' },
};

const REPO = 'https://github.com/b1scu1td3stroy3r/Biscuit-CRM';

export default function Privacy() {
  return (
    <LegalPage title="Privacy notice" updated="27 December 2026">
      <p>
        Biscuit CRM is free, open-source business software. It is built so that your business&apos;s records are not held by
        Biscuit: they stay in your browser and in the Google Workspace or Microsoft 365 storage your business already uses.
        This notice explains what that means in practice, what does pass through Biscuit&apos;s servers, and why.
      </p>

      <h2>Who is responsible for what</h2>
      <ul>
        <li><strong>Your business</strong> decides what records to keep in Biscuit (customers, staff, invoices and so on) and is the controller of that data under UK GDPR.</li>
        <li><strong>The Biscuit CRM project</strong> runs the hosted copy at biscuitcrm.app and is responsible for the small amount of data its servers handle, set out below. Contact: <a href={`${REPO}/security/advisories/new`}>report privately on GitHub</a> or open an issue at <a href={`${REPO}/issues`}>{REPO.replace('https://', '')}/issues</a>.</li>
        <li>If you run your own copy of Biscuit, you are responsible for that copy instead.</li>
      </ul>

      <h2>What stays with you</h2>
      <ul>
        <li>Business records are stored in your browser (IndexedDB) on your device.</li>
        <li>Backups, shared team data, call recordings and documents are written to your own Google Drive, OneDrive or SharePoint, using your own sign-in, or to a folder or server you choose. Biscuit&apos;s servers never receive them.</li>
        <li>If you use Biscuit without a Google or Microsoft account, nothing about you reaches Biscuit&apos;s servers except the hosting logs below.</li>
        <li>Scam check looks at emails and messages in your browser and doesn&apos;t keep them. If you choose to listen for warning signs on a call, your browser turns the speech into words on your own computer, and nothing is recorded or kept.</li>
        <li>If you choose to have a call written down, your browser turns the speech into words on your own computer. The words are kept in your browser, for 90 days unless your business changes that, and in your backups. They reach your team&apos;s shared storage only if you share that call. If your browser has its own AI, you can ask it to read a call; it runs on your computer.</li>
        <li>Questions you ask about your money are answered in your browser. If your browser has its own AI, it may be given the question, but none of your records. It runs on your computer.</li>
        <li>If you switch on webhooks, the messages you chose go through your own Cloudflare account to the app you named. They don&apos;t pass through Biscuit&apos;s servers.</li>
        <li>Calls in Messages go straight between the people in them, encrypted, and aren&apos;t recorded. To connect, each browser asks Cloudflare&apos;s free service what its public address is, so Cloudflare sees that address. The people in a call can see each other&apos;s too. If your business adds its own call relay on Cloudflare, calls that can&apos;t go direct pass through it, still encrypted.</li>
        <li>If you send your books to your accountant, you save an encrypted file and send it yourself. They open it in their own browser with a code you give them. Neither the file nor the code is sent to Biscuit, and nothing is kept in their browser.</li>
        <li>Emails (invoices, reminders, campaigns) are sent from your own Gmail or Outlook mailbox, straight from your browser.</li>
      </ul>

      <h2>What passes through Biscuit&apos;s servers</h2>
      <ul>
        <li><strong>Sign-in tokens.</strong> When you sign in with Google, Microsoft or HMRC, the server exchanges the sign-in code for tokens. Long-lived tokens are encrypted and kept only in secure cookies on your device; the server keeps no copy. Short-lived access tokens are given to your browser so it can reach your storage directly.</li>
        <li><strong>HMRC Making Tax Digital.</strong> VAT returns and lookups are sent to HMRC through the server, with the fraud prevention information the law requires (for example your device&apos;s IP address, browser, screen size and time zone). Nothing is stored after the request.</li>
        <li><strong>Lookups.</strong> Companies House searches, exchange rates and UK bank holidays are fetched through the server. Only the search, company number or date is sent.</li>
        <li><strong>Card payments</strong>, if your business takes them, are handled by your own Stripe account. Card details go to Stripe directly, never to Biscuit. The limited Stripe key you connect is encrypted and kept only in a secure cookie on your device; the server uses it to create each payment (the amount, and your customer&apos;s name and account number) and keeps no copy. Stripe&apos;s script loads only when you open a payment form.</li>
        <li><strong>Hosting logs.</strong> The hosting provider (Vercel) records basic request logs, such as IP address, time and page, for security and troubleshooting, and keeps them for a short period under its own policy.</li>
      </ul>
      <p>There is no Biscuit database of customers, no analytics or advertising trackers, and no list of who uses Biscuit.</p>

      <h2>Optional webhook relay</h2>
      <p>
        If your business sets up the optional relay (for incoming call pop-ups, payment events, unsubscribe links, website enquiry forms, job applications, meeting bookings, customer surveys, subscription pages, help articles, live chat, quicker messages between colleagues and posts from your own programs), it runs on
        your own Cloudflare account. What it receives is encrypted while waiting, and deleted
        once your Biscuit collects it, or after 7 days. Cloudflare can restore deleted data for up to 30 more days; it stays encrypted. A live chat is kept there, encrypted, until it ends. If you use your calendar
        for bookings, the times you’re busy are sent to it, but never what you’re doing.
        It also counts how often your form and booking pages are opened each day, and which link or website people came from. It uses no cookies for
        that and keeps nothing about who they were. Cloudflare handles each request, so it sees visitors’ IP addresses. The relay’s set-up turns off
        Cloudflare’s request logs, which would otherwise keep those and page addresses for up to 7 days. If your relay was set up before
        this was added, its guide says how to turn them off.
        If you publish help articles, it counts how often each is opened and whether people say it helped. So that each address gets one answer a day, it
        keeps a scrambled version of the address for a day.
        If you sell subscriptions to people, each person’s page is kept there for good, not encrypted: what you offered, the price, your contact details, and when
        they subscribed and ended it. It doesn’t hold their name or email address, unless you type one into the description.
      </p>

      <h2>Optional customer portal</h2>
      <p>
        If your business sets up the optional customer portal (experimental), it runs on your own Cloudflare account, in the EU. For each customer
        you choose, Biscuit puts a copy of their quotes, invoices and visits there, and any contract you ask them to sign. If you let them order, it also has what they can buy at their prices, their delivery address, and their orders from the last 12 months. It comes with your business&apos;s name, phone and email. If you share a Messages channel with them, everything written in it and its files go there too, with the name of whoever wrote it. Suppliers can have a page with their purchase orders. It never sends bank
        details, costs or notes about them. Each copy is encrypted so that it opens only with a cookie on the customer&apos;s own device. That cookie
        is needed to sign them in, and there are no others. What a customer sends back (an answer to a quote, a signature on a contract, an order, their name, a message or a file) is encrypted
        so that only your Biscuit can read it, and deleted once collected or after 30 days. If someone asks for a new link, the email address they
        type is kept the same way, with a scrambled version of their network address for about a day to stop floods. A copy is deleted when you remove their access, or 30 days after Biscuit last refreshed it.
        Cloudflare can restore deleted data for up to 30 more days; it stays encrypted. As with the relay, Cloudflare sees visitors&apos; IP addresses,
        and the set-up turns off its request logs. You decide who gets a page, so tell your customers about it in your own privacy notice.
      </p>

      <h2>Lawful basis</h2>
      <ul>
        <li>Signing in and the features you use: necessary to provide the service you asked for (contract).</li>
        <li>HMRC fraud prevention information: a legal obligation under the Making Tax Digital regulations.</li>
        <li>Hosting logs: legitimate interests in keeping the service secure.</li>
      </ul>

      <h2>Where data is processed</h2>
      <p>
        Biscuit&apos;s server functions run in London (Vercel, region lhr1). Your own records are wherever your Google or
        Microsoft storage is located. HMRC is in the UK. Google, Microsoft, Stripe and Vercel may process data outside the UK
        under their own safeguards.
      </p>

      <h2>Your rights</h2>
      <ul>
        <li>Your records are yours to export, change or delete at any time: from Biscuit, from your own storage, or by clearing your browser.</li>
        <li>Signing out removes Biscuit&apos;s cookies. Your records stay in the browser, hidden from anyone who signs in with a different account. On a shared computer, use Backups, then &quot;Remove my data from this computer&quot;. You can also remove Biscuit&apos;s access in your Google, Microsoft or HMRC account settings.</li>
        <li>For anything the project itself holds, contact us as above. You can also complain to the Information Commissioner&apos;s Office (ico.org.uk).</li>
      </ul>

      <h2>Security</h2>
      <p>
        Security problems can be reported privately as described in our <a href={`${REPO}/blob/main/SECURITY.md`}>security policy</a>.
        If a breach affects personal data, we will tell the people affected and, where required, the ICO within 72 hours.
      </p>

      <h2>Changes</h2>
      <p>Changes to this notice are made in the open in the project&apos;s repository, and the date above is updated.</p>
    </LegalPage>
  );
}
