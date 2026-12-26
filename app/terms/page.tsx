import LegalPage from '../../components/legal/LegalPage';

export const metadata = {
  title: 'Terms of use · Biscuit CRM',
  description: 'The terms for using Biscuit CRM, free and open-source business software.',
  alternates: { canonical: '/terms' },
};

const REPO = 'https://github.com/b1scu1td3stroy3r/Biscuit-CRM';

export default function Terms() {
  return (
    <LegalPage title="Terms of use" updated="23 December 2026">
      <p>
        These terms cover the hosted copy of Biscuit CRM at biscuitcrm.app. Biscuit is free and open source under
        the <a href={`${REPO}/blob/main/LICENSE`}>MIT licence</a>; you can also run your own copy.
      </p>

      <h2>The service</h2>
      <ul>
        <li>Biscuit is free. There is no subscription and no charge for any feature.</li>
        <li>It is early software, released as a pre-release. Features may change, and some are not yet proven on real business accounts; the README says which.</li>
        <li>Keep your own backups and, while you try Biscuit, keep your existing systems running alongside it.</li>
      </ul>

      <h2>Your data</h2>
      <ul>
        <li>Your records stay in your browser and your own Google or Microsoft storage. You are responsible for that storage, its sharing settings and who can open it.</li>
        <li>See the <a href="/privacy">privacy notice</a> for what passes through Biscuit&apos;s servers.</li>
      </ul>

      <h2>Tax, VAT and accounts</h2>
      <ul>
        <li>Biscuit works out figures from what you enter. Check every VAT return before you submit it: the submission is yours, made under your own HMRC sign-in.</li>
        <li>Biscuit is not tax, accounting or legal advice. Ask an accountant if you are unsure.</li>
        <li>Biscuit is not approved or endorsed by HMRC.</li>
      </ul>

      <h2>Acceptable use</h2>
      <ul>
        <li>Use Biscuit lawfully, including data protection and email marketing law (consent and unsubscribes).</li>
        <li>Don&apos;t attack, overload or try to get around the security of the service. Security research is welcome under the <a href={`${REPO}/blob/main/SECURITY.md`}>security policy</a>.</li>
      </ul>

      <h2>No warranty</h2>
      <p>
        Biscuit is provided &quot;as is&quot;, without warranty of any kind, as the MIT licence says. To the extent the law allows,
        the project is not liable for losses from using it. Nothing in these terms limits liability that cannot be limited by law.
      </p>

      <h2>Changes and contact</h2>
      <p>
        Changes are made in the open in the <a href={REPO}>project repository</a>. Questions: open an issue there. These terms
        are governed by the law of England and Wales.
      </p>
    </LegalPage>
  );
}
