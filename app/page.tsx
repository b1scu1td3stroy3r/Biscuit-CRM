import { headers } from 'next/headers';
import FrontPage from '../components/FrontPage';
import LazyApp from '../components/LazyApp';
import WorkspaceGate from '../components/WorkspaceGate';
import { RETURNING_SCRIPT, STRUCTURED_DATA, WEBSITE_DATA } from '../lib/site';

export const metadata = { alternates: { canonical: '/' } };

export default async function Page() {
  const nonce = (await headers()).get('x-nonce') || undefined;
  return (
    <>
      <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: RETURNING_SCRIPT }} />
      <script type="application/ld+json" nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: JSON.stringify([WEBSITE_DATA, STRUCTURED_DATA]).replace(/</g, '\\u003c') }} />
      <WorkspaceGate front={<FrontPage />}><LazyApp /></WorkspaceGate>
    </>
  );
}
