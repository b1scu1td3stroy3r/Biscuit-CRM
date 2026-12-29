import LegalPage from '../../components/legal/LegalPage';
import { REPO, SUPPORT_EMAIL } from '../../lib/supportLinks';
import { pageMetadata } from '../../lib/site';

export const metadata = pageMetadata('/accessibility', 'Accessibility | Biscuit CRM', 'How to make Biscuit CRM easier to see, hear and use, what doesn’t work well yet, and how to tell us.');

// Say what's been checked and what hasn't. Keep it in step with docs/accessibility.md.
export default function Accessibility() {
  return (
    <LegalPage title="Accessibility" updated="28 December 2026">
      <p className="text-lg text-slate-300">
        Biscuit CRM should work for everyone in your business. Some of it doesn&rsquo;t yet, and this page says which parts. If something gets in your way, please say.
      </p>

      <h2>Make it easier to use</h2>
      <p>Press <strong>Display</strong> at the top of any page. You can choose:</p>
      <ul>
        <li>dark, light, cream, or whatever your device uses</li>
        <li>bigger text, up to 150%, and more space between letters and lines</li>
        <li>high contrast</li>
        <li>colours that are easier to tell apart if you&rsquo;re colour blind</li>
        <li>less movement</li>
        <li>a button that reads the screen aloud, and one to speak instead of type. Both stay on your computer.</li>
      </ul>
      <p>Your choices stay in your browser. Nobody else in your business sees them, and you don&rsquo;t have to say why you want them.</p>

      <h2>Keyboard and screen readers</h2>
      <ul>
        <li>Buttons and boxes on the main screens can be reached with Tab. The first press offers a way past the menus.</li>
        <li>Pop-ups say what they are, keep the keyboard inside, and close with Esc. If you&rsquo;ve typed something, the first Esc moves to Close, so you don&rsquo;t lose it by accident.</li>
        <li>Invoices, credit notes, purchase orders, contracts and appraisals are tagged, so a screen reader can read their tables.</li>
      </ul>

      <h2>What doesn&rsquo;t work well yet</h2>
      <ul>
        <li><strong>Screen readers haven&rsquo;t been tried by someone who relies on one.</strong> We&rsquo;ve used the main screens with one, Orca on Linux, and fixed what we found, but that isn&rsquo;t the same. NVDA, JAWS, VoiceOver and TalkBack are untested.</li>
        <li><strong>The whiteboard</strong> needs a mouse or a finger. There&rsquo;s no other way to use it.</li>
        <li><strong>Team calls</strong> have no live captions.</li>
        <li><strong>Reading aloud</strong> needs an English voice on your computer. <strong>Dictation</strong> needs up-to-date Chrome or Edge on a computer.</li>
        <li><strong>PDFs</strong> don&rsquo;t meet the full PDF/UA standard.</li>
      </ul>

      <h2>How it&rsquo;s checked</h2>
      <p>
        Biscuit CRM aims for level AA of the Web Content Accessibility Guidelines (WCAG) 2.2. It hasn&rsquo;t been audited, so it doesn&rsquo;t claim to meet them. Each change to the code is
        checked by a tool that opens the main screens and pop-ups, but a tool only finds some problems. The <a href={`${REPO}/blob/main/docs/accessibility.md`}>details are public</a>.
      </p>

      <h2>Tell us</h2>
      <p>
        Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. Say what you were trying to do and what got in the way. It helps to know your browser and anything you use with it, such as
        a screen reader, but only if you&rsquo;re happy to say.
      </p>
      <p>Biscuit CRM is made by one person, so it may take a few days to answer. If you need a page or a document in another form, ask for that too.</p>
    </LegalPage>
  );
}
