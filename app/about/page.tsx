import LegalPage from '../../components/legal/LegalPage';
import { DONATE_URL, GUIDES_URL, MAINTAINER, REPO, SECURITY_REPORT_URL, SUPPORT_EMAIL } from '../../lib/supportLinks';
import pkg from '../../package.json';
import { pageMetadata } from '../../lib/site';

export const metadata = pageMetadata('/about', 'About Biscuit CRM: Who Makes It and Why It’s Free', 'Why Terry White built Biscuit CRM, a free, open-source business app: the story behind the name, how it stays free, and how far it has been tested.');

// Only say what the README's capability register backs up.
export default function About() {
  return (
    <LegalPage title="About Biscuit CRM">
      <p className="text-lg text-slate-300">
        Biscuit CRM is a free, open-source app for running a business: customers, quotes, invoices, accounts, stock, jobs and your team, in one place.
        It runs on the storage you already have.
      </p>
      <p>
        For everything it does, how it works and the step-by-step guides, <a href={GUIDES_URL}>read the README on GitHub</a>.
      </p>

      <h2>Who I am</h2>
      <p>
        I&rsquo;m {MAINTAINER}, the developer behind Biscuit CRM. I&rsquo;m in the final year of a Computing and IT degree at The Open University, a member of the British
        Computer Society (MBCS) and an ethical hacker specialising in penetration testing. You can see my work on <a href="https://github.com/b1scu1td3stroy3r">GitHub</a>.
      </p>

      <h2>Why I built Biscuit CRM</h2>
      <p>I had the idea in 2024 and began building it in the summer of 2026.</p>
      <p>
        In different jobs I&rsquo;ve used SAP, Odoo, HubSpot, Dynamics, Salesforce and several in-house systems. Many are excellent, but moving between them was
        exhausting. The same feature had a different name in each one, and the feature I needed was often in another system.
      </p>
      <p>
        I also know many people starting a business. They pay for customer, accounting and project software on top of the cloud storage and work accounts they already have.
        The cost of software shouldn&rsquo;t be a barrier to earning a living, and nobody should pay more than once to store their own data.
      </p>

      <h2>Built with security in mind</h2>
      <p>
        My degree gave me the skills to build Biscuit CRM, and penetration testing shapes how I protect it: I look for weaknesses the way an attacker would. Biscuit CRM is also
        private by design. I don&rsquo;t know who uses it unless they tell me.
      </p>
      <p>
        Microsoft&rsquo;s outages in 2026 showed how quickly work can stop when one provider does. Biscuit CRM keeps your records on your own computer, so if it&rsquo;s already open
        you can carry on working, and your changes are shared once the service is back.
      </p>

      <h2>Where the name comes from</h2>
      <p>
        Biscuit CRM is named for my son, a devoted biscuit fan. When he was learning to walk, he would only set off if there was a bourbon waiting at the other end.
      </p>

      <h2>Help shape it</h2>
      <p>
        Biscuit CRM draws on my own experience and on feedback from focus groups, company directors, cybersecurity researchers and employees across different roles and industries.
        I&rsquo;m extremely proud of it, and I want it to keep getting better.
      </p>
      <p>
        If something doesn&rsquo;t work for you, or doesn&rsquo;t feel right, <a href={`mailto:${SUPPORT_EMAIL}`}>please tell me</a>. Your data and your success are what matter most to me.
      </p>

      <h2>What it stands by</h2>
      <ul>
        <li><strong>Your records are yours.</strong> They live in your browser and your own Google, Microsoft, folder or server. Biscuit CRM has no database of them, and you can leave whenever you like.</li>
        <li><strong>Everything is free.</strong> No paid plan, no add-ons, and no features held back.</li>
        <li><strong>No trackers.</strong> No analytics, no adverts, and no list of who uses it, apart from anyone who asks to be sent important notices.</li>
        <li><strong>Security you can check.</strong> The code is public, and so is the <a href={`${REPO}/blob/main/docs/threat-model.md`}>threat model</a>, including the gaps that are still open.</li>
        <li><strong>Honest about what&rsquo;s proven.</strong> The <a href={`${REPO}#capability-register`}>capability register</a> lists what has been tested, how, and what hasn&rsquo;t.</li>
      </ul>

      <h2>How it stays free</h2>
      <p>
        Because your records sit in your own storage, Biscuit CRM costs little to run: mostly hosting, the web address and general upkeep. There&rsquo;s no company or investors behind it, just me. If it&rsquo;s useful to you, you
        can <a href={DONATE_URL}>chip in towards that</a>. It&rsquo;s optional and unlocks nothing.
      </p>

      <h2>Where it&rsquo;s up to</h2>
      <p>
        This is version {pkg.version}, an early release. A made-up business of nine people has taken a sale from first enquiry to money in the bank on real Microsoft 365 accounts. The first outside business started trying it on 26 December 2026.
      </p>
      <p>
        Still to prove: a full month in a real business, a real VAT return and a real card payment. Until then, keep your backups switched on and your current systems running alongside.
      </p>

      <h2>Get in touch</h2>
      <ul>
        <li><strong>Stuck, or have a question?</strong> Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</li>
        <li><strong>Found a bug, or have an idea?</strong> <a href={`${REPO}/issues/new/choose`}>Tell the project on GitHub</a>. Posts there are public, so leave out business and personal details.</li>
        <li><strong>Found a security problem?</strong> <a href={SECURITY_REPORT_URL}>Report it privately</a>.</li>
      </ul>
    </LegalPage>
  );
}
