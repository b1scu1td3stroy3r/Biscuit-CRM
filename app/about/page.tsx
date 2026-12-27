import LegalPage from '../../components/legal/LegalPage';
import { DONATE_URL, MAINTAINER, REPO, SECURITY_REPORT_URL, SUPPORT_EMAIL } from '../../lib/supportLinks';
import pkg from '../../package.json';

export const metadata = {
  title: 'About Biscuit CRM',
  description: 'Why Biscuit CRM exists, who makes it, how it stays free, and how far it has been tested.',
  alternates: { canonical: '/about' },
};

// Only say what the README's capability register backs up.
export default function About() {
  return (
    <LegalPage title="About Biscuit">
      <p className="text-lg text-slate-300">
        Biscuit CRM is a free, open-source app for running a business: customers, quotes, invoices, accounts, stock, jobs and your team, in one place.
        It runs on the storage you already have.
      </p>

      <h2>Who I am</h2>
      <p>
        I&apos;m {MAINTAINER}, a final-year Computing and IT student at The Open University, a member of the British Computer Society (MBCS) and an ethical hacker.
        You can see my work <a href="https://github.com/b1scu1td3stroy3r">on GitHub</a>.
      </p>

      <h2>Why it&apos;s called Biscuit</h2>
      <p>
        It&apos;s named for my son, who is a biscuit addict. When he was learning to walk, he&apos;d only do it if there was a bourbon waiting at the end of the waddle.
      </p>

      <h2>Why I built it</h2>
      <p>I had the idea in 2024 and started putting it together in the summer of 2026.</p>
      <p>
        Over the years I&apos;ve used a lot of business software in different jobs: SAP, Odoo, HubSpot, Dynamics, Salesforce and systems companies had built for themselves. Many of them are
        great. But it was exhausting hunting through each one for a feature that did the same thing under another name, or finding that the one I needed was in a different system.
      </p>
      <p>
        I also know a lot of people trying to start a business. HubSpot, Xero, QuickBooks and monday.com all cost money, on top of the cloud storage and
        work accounts they already pay for. It became ridiculous that the barrier to earning a living was spending money. And it&apos;s absurd that people pay more than once to store their own data.
      </p>
      <p>
        My degree gave me the skills to build something better. It&apos;s also where I got hooked on penetration testing, which means breaking into systems, with permission, to find the
        weak spots first. That became my speciality, and it&apos;s how I work on keeping Biscuit secure.
      </p>
      <p>
        Then there were Microsoft&apos;s outages in 2026. I wanted a business to be able to keep going when a big provider goes down. Your records are on your own computer, so
        if Biscuit is already open you can carry on working, and your changes are shared once the service is back.
      </p>
      <p>
        Security and being easy to use are at the heart of Biscuit. It&apos;s private enough that I&apos;ll never know who uses it, unless they tell me. Your biscuits, your tin.
      </p>

      <h2>You can be part of it</h2>
      <p>
        Biscuit draws on my own experience, and on what I&apos;ve heard from focus groups, company directors, cybersecurity researchers and people in all sorts of jobs and industries.
        I&apos;ve worked tirelessly to make it as easy to use and as secure as I can, and I&apos;m extremely proud of it.
      </p>
      <p>
        It has a lot of potential, and you can help shape it. If there&apos;s anything you don&apos;t like, or anything that feels wrong, <a href={`mailto:${SUPPORT_EMAIL}`}>let me know</a>.
        Your data and your success are what I care about. Think of Biscuit as a community of anonymous users.
      </p>

      <h2>What it stands by</h2>
      <ul>
        <li><strong>Your records are yours.</strong> They live in your browser and your own Google, Microsoft, folder or server. Biscuit has no database of them, and you can leave whenever you like.</li>
        <li><strong>Everything is free.</strong> No paid plan, no add-ons, and no features held back.</li>
        <li><strong>No trackers.</strong> No analytics, no adverts, and no list of who uses it.</li>
        <li><strong>Security you can check.</strong> The code is public, and so is the <a href={`${REPO}/blob/main/docs/threat-model.md`}>threat model</a>, including the gaps that are still open.</li>
        <li><strong>Honest about what&apos;s proven.</strong> The <a href={`${REPO}#capability-register`}>capability register</a> lists what has been tested, how, and what hasn&apos;t.</li>
      </ul>

      <h2>How it stays free</h2>
      <p>
        Because your records sit in your own storage, Biscuit costs little to run: mostly hosting, the web address and general upkeep. There&apos;s no company or investors behind it, just me. If it&apos;s useful to you, you
        can <a href={DONATE_URL}>chip in towards that</a>. It&apos;s optional and unlocks nothing.
      </p>

      <h2>Where it&apos;s up to</h2>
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
