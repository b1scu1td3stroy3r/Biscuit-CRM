import LegalPage from '../../components/legal/LegalPage';
import { DONATE_URL, MAINTAINER, PRIVACY_EMAIL, REPO, SUPPORT_EMAIL } from '../../lib/supportLinks';
import { pageMetadata } from '../../lib/site';
import { LIABILITY_CAP } from '../../lib/terms';

export const metadata = pageMetadata('/terms', 'Terms of Use | Biscuit CRM', 'The terms for using Biscuit CRM, free and open-source business software: your data, tax and money, acceptable use and data processing.');

export default function Terms() {
  return (
    <LegalPage title="Terms of use" updated="29 December 2026">
      <p>
        These terms cover the hosted copy of Biscuit CRM at biscuitcrm.app. You agree to them by ticking the box
        before your business opens, or by using anything here that doesn&apos;t need it, such as the sample business. If you&apos;re using Biscuit CRM for
        a business, you agree for that business and confirm that you have authority to, or that a director, partner or owner has given you permission.
      </p>
      <p>
        Biscuit CRM is made and run by {MAINTAINER}, an individual in England. There is no company behind it. In these terms, &quot;I&quot; means him.
      </p>

      <h2>The service</h2>
      <ul>
        <li>Biscuit CRM is free. There is no subscription and no charge for any feature. You can <a href={DONATE_URL}>chip in towards running costs</a>, but it&apos;s a gift: it buys nothing and unlocks nothing.</li>
        <li>It is early software. Features may change, and some haven&apos;t been proven in a real business yet; the <a href={`${REPO}#capability-register`}>capability register</a> says which.</li>
        <li>There&apos;s no promise that the site will always be up, or that support will come within a set time.</li>
        <li>If I ever have to close the hosted copy, I&apos;ll give as much notice on this site as I can. Your records and backups would still be yours, and the code would still be there to run yourself.</li>
      </ul>

      <h2>The code</h2>
      <p>The code is open source under the <a href={`${REPO}/blob/main/LICENSE`}>MIT licence</a>. You can use, change and run your own copy under that licence, and nothing in these terms takes that away. If you run your own copy, you&apos;re responsible for it.</p>

      <h2>Your data</h2>
      <ul>
        <li>Your records are yours. They stay in your browser and the storage you choose: Google, Microsoft, a folder or your own server. I claim no rights over them, and I can&apos;t recover them for you.</li>
        <li>You are responsible for that storage, its sharing settings and who can open it. Roles in Biscuit CRM shape the screens; they don&apos;t stop someone opening a file they have access to.</li>
        <li>Keep your own backups and, while you try Biscuit CRM, keep your existing systems running alongside it.</li>
        <li>You are responsible for having the right to hold what you put in Biscuit CRM, and for telling your customers and staff how you use it.</li>
        <li>The <a href="/privacy">privacy notice</a> says what passes through Biscuit CRM&apos;s servers.</li>
      </ul>

      <h2>Tax, money and advice</h2>
      <ul>
        <li>Biscuit CRM works out figures from what you enter. Check every VAT return before you submit it: the submission is yours, made under your own HMRC sign-in.</li>
        <li>Check who you&apos;re paying and how much before you send a payment file to your bank.</li>
        <li>Biscuit CRM is not tax, accounting, employment or legal advice. That includes its guides and courses. Ask a professional if you are unsure.</li>
        <li>It has no contract templates and doesn&apos;t draft contracts. You write or upload your own. It starts some messages for you, such as payment reminders and four short emails to job applicants. Check and change them before you send them.</li>
        <li>Biscuit CRM is not approved or endorsed by HMRC.</li>
        <li>Anything written or suggested automatically, such as call summaries, scores, forecasts and receipts read from a photo, can be wrong. Check it before you act on it.</li>
        <li>Scam check looks for warning signs. It can miss a scam, so a clear result isn&apos;t proof that something is safe.</li>
      </ul>

      <h2>Calls and staff records</h2>
      <p>If you record calls, write them down or have them marked, or keep staff records in Biscuit CRM, your business decides how that&apos;s done and must follow the law. Before you start:</p>
      <ul>
        <li>Tell callers and staff that calls are recorded, written down or marked, and why.</li>
        <li>Decide your lawful basis for it under UK GDPR, and write it down.</li>
        <li>Check whether you need a data protection impact assessment, especially if marks could affect someone&apos;s job.</li>
        <li>Have a person make any decision about someone. Don&apos;t leave it to a score.</li>
      </ul>

      <h2>Outside the UK</h2>
      <p>
        For now, I don&apos;t offer the hosted copy to businesses or people in the European Economic Area, which includes Ireland, or in the United States. Please don&apos;t use it for a business there.
        You can still run your own copy of the code.
      </p>
      <p>
        Biscuit CRM&apos;s tax rules, guides and wording are written for the UK. It can follow some other countries&apos; dates and holidays, and use tax rates you type in, but it
        can&apos;t make a tax return for another country, and no adviser there has checked it. You&apos;re responsible for whether it suits the law where you are.
      </p>

      <h2>Acceptable use</h2>
      <ul>
        <li>Use Biscuit CRM lawfully. That includes data protection law, email marketing law (consent and unsubscribes), and telling people when a call is recorded or written down.</li>
        <li>Don&apos;t use it to send spam, deceive people or harm anyone.</li>
        <li>Don&apos;t attack or overload the service, or try to get at anyone else&apos;s data. Security research is welcome under the <a href={`${REPO}/blob/main/SECURITY.md`}>security policy</a>.</li>
        <li>I may block access that breaks these terms or puts the service or other people at risk.</li>
      </ul>

      <h2>Other companies&apos; services</h2>
      <p>If you connect Google, Microsoft, HMRC, Stripe, Cloudflare or anything else, your agreement for that service is with them, and any charges are between you and them. I&apos;m not responsible for their services.</p>

      <h2 id="processing">Data processing terms</h2>
      <p>
        Most of what you do in Biscuit CRM never reaches its server. When your customers&apos;, suppliers&apos; or colleagues&apos; personal data does pass through it because you
        asked, your business is the controller and I am its processor. These terms then apply, as UK GDPR Article 28 requires.
      </p>
      <ul>
        <li><strong>What it covers:</strong> passing on requests you make, such as card payments through Stripe, Companies House searches and VAT returns. The data is names, account and invoice numbers, email addresses, amounts and VAT details, about your customers, suppliers and people in your business. It lasts for as long as each request takes, plus the short time the host keeps request logs.</li>
        <li><strong>Your instructions:</strong> I use it only to do what you asked in Biscuit CRM, unless the law requires something else. That includes sending data outside the UK. If so, I&apos;ll tell you first where the law allows. I&apos;ll also say if I think an instruction breaks data protection law.</li>
        <li><strong>Confidentiality and security:</strong> anyone with access to the server must keep it confidential, and it&apos;s protected as the <a href={`${REPO}/blob/main/docs/threat-model.md`}>threat model</a> describes.</li>
        <li><strong>Other processors:</strong> you agree to Vercel hosting the server. I&apos;ll post any change in the privacy notice before it happens, and email the address you&apos;ve given me for notices, so you can object or stop using the hosted copy. They must be bound by a written contract with the same data protection duties as these terms, and I stay responsible for what they do with the data.</li>
        <li><strong>Services that aren&apos;t my processors:</strong> Stripe, HMRC, Companies House, GOV.UK, postcodes.io, the OpenStreetMap search services and Frankfurter get what you ask Biscuit CRM to send or look up, and handle it under their own terms. The privacy notice says what each one gets.</li>
        <li><strong>Outside the UK:</strong> the server runs in London. If a processor handles data elsewhere, it must be under safeguards UK law accepts.</li>
        <li><strong>Helping you:</strong> I&apos;ll give reasonable help with people&apos;s data rights, and with your duties on security, breach reports and impact assessments under Articles 32 to 36 of UK GDPR. If I learn of a breach affecting your data, I&apos;ll tell you without undue delay.</li>
        <li><strong>Notices:</strong> please give me an address for notices, so I can email you about a breach or a change of processor. If you don&apos;t, you agree to be told by a notice on this site and in the project&apos;s repository. Send it to <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>.</li>
        <li><strong>Afterwards:</strong> the server keeps no copy, so there&apos;s nothing to return. Request logs are deleted on the host&apos;s schedule.</li>
        <li><strong>Checking:</strong> the code is public, and I&apos;ll give you the information you need to show these terms and Article 28 are being kept. You, or an auditor you choose, can also audit how I keep them, with reasonable notice, at your own reasonable expense, and keeping what you learn confidential. An audit doesn&apos;t cover anyone else&apos;s data, or passwords and keys, and can&apos;t break the host&apos;s own terms.</li>
      </ul>

      <h2>No warranty, and limits on liability</h2>
      <p>
        Biscuit CRM is free and provided &quot;as is&quot;, without warranty of any kind, as the MIT licence says. To the extent the law allows,
        I&apos;m not liable for losses from using it or being unable to use it, including lost data, profit or business, tax penalties and interest,
        and indirect, consequential or punitive losses. No warranties are implied either, including of merchantability, fitness for a particular purpose or non-infringement.
      </p>
      <p>
        <strong>If that doesn&apos;t hold:</strong> if a court decides that any of the paragraph above doesn&apos;t apply, the most I can owe you in total, for everything connected with Biscuit CRM,
        is {LIABILITY_CAP}. This limit is a separate term, so it still applies if the paragraph above can&apos;t be enforced.
      </p>
      <p>
        Nothing in these terms limits liability that cannot be limited by law, such as for fraud, or for death or injury caused by negligence. If you&apos;re using Biscuit CRM as a consumer, your legal rights aren&apos;t affected.
      </p>

      <h2>Changes, law and contact</h2>
      <ul>
        <li>Changes are made in the open, and the date above is updated. <a href={`${REPO}/commits/main/app/terms/page.tsx`}>See every version</a>. If a change matters to you, Biscuit CRM says what&apos;s new and asks you to agree before it opens again. If you don&apos;t agree, stop using the hosted copy. You can save a copy of your records from that page first.</li>
        <li>You can stop at any time. There&apos;s no account with me to close.</li>
        <li>If part of these terms can&apos;t be enforced, the rest still applies.</li>
        <li>These terms are governed by the law of England and Wales, and its courts deal with disputes. If you&apos;re a consumer elsewhere, you can also use your local courts.</li>
        <li>Questions: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</li>
      </ul>
    </LegalPage>
  );
}
