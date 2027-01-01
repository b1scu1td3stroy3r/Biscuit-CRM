import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { readFileSync } from 'node:fs';
import { computeVatReturn, vatQuarters } from '../packages/storage/src/vat';
import { vatDue, vatReference, vatSheets } from '../packages/storage/src/vatToSend';
import { GET as start } from '../app/api/auth/hmrc/start/route';
import { GET as status } from '../app/api/auth/hmrc/status/route';
import { POST as addApp } from '../app/api/auth/hmrc/app/route';
import { POST as submit } from '../app/api/auth/hmrc/vat/returns/route';
import { toHmrcReturnBody } from '../packages/storage/src/hmrcVat';
import { HMRC_AT_COOKIE, HMRC_RT_COOKIE } from '../lib/hmrcAuth';
import { sealToken } from '../lib/tokenSeal';
import { GUIDES } from '../lib/guides';

const ledger = [
  { entryDate: '2026-11-02', debitAccount: '1100 Trade Debtors', creditAccount: '4000 Sales', amount: 1000.4, vatCode: 'standard' as const },
  { entryDate: '2026-11-02', debitAccount: '1100 Trade Debtors', creditAccount: '2200 VAT on Sales (Output)', amount: 200.08, vatCode: 'standard' as const },
  { entryDate: '2026-12-31', debitAccount: '2201 VAT on Purchases (Input)', creditAccount: '1200 Bank Current Account', amount: 50.03, vatCode: 'standard' as const },
];
const q4 = vatQuarters(ledger, '2027-01-01').find((q) => q.id === '2026-Q4')!;
const about = { business: 'Acme', vrn: 'GB 123 456 789', scheme: 'When invoiced' };

describe('a VAT return to send with other software', () => {
  it('is due a month and 7 days after the quarter', () => {
    expect(['2026-12-31', '2027-03-31', '2027-06-30', '2027-09-30', '2027-11-30'].map(vatDue)).toEqual(['2027-02-07', '2027-05-07', '2027-08-07', '2027-11-07', '2028-01-07']);
  });
  it('uses the nine digits as the reference, or none', () => {
    expect(['GB 123 456 789', '123456789', '', '12345678', 'IE1234567A', '1234567890'].map(vatReference)).toEqual(['123456789', '123456789', null, null, null, null]);
  });
  it('keeps the boxes in C2 to C10, as numbers', () => {
    const [sheet] = vatSheets(computeVatReturn(ledger, q4), q4, about);
    expect(sheet.rows.slice(1, 10).map((r) => r[0])).toEqual(['Box 1', 'Box 2', 'Box 3', 'Box 4', 'Box 5', 'Box 6', 'Box 7', 'Box 8', 'Box 9']);
    expect(sheet.rows.slice(1, 10).map((r) => r[2])).toEqual([200.08, 0, 200.08, 50.03, 150.05, 1000, 0, 0, 0]);
    expect(sheet.rows.slice(11).map((r) => r[1])).toEqual(['Acme', '123456789', '2026-10-01', '2026-12-31', 'When invoiced', expect.stringMatching(/hasn’t been sent/)]);
  });
  it('says which way box 5 goes, because it’s never negative', () => {
    const back = vatSheets(computeVatReturn(ledger.slice(2), q4), q4, about)[0].rows[5];
    expect(back).toEqual(['Box 5', 'Net VAT to get back from HMRC', 50.03]);
  });
});

describe('sending returns straight to HMRC, switched off', () => {
  const APP = 'https://biscuit.test';
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  const setUp = () => {
    for (const [k, v] of Object.entries({ HMRC_FILING: '', HMRC_CLIENT_ID: 'hmrc-client', HMRC_CLIENT_SECRET: 'hmrc-secret', HMRC_API_BASE: 'https://api.service.hmrc.gov.uk', NEXT_PUBLIC_APP_URL: APP })) vi.stubEnv(k, v);
    const sent = vi.fn(); vi.stubGlobal('fetch', sent); return sent;
  };
  // Someone who connected before it was switched off.
  const cookie = () => `${HMRC_AT_COOKIE}=${encodeURIComponent(sealToken('hmrc', 'at'))}; ${HMRC_RT_COOKIE}=${encodeURIComponent(sealToken('hmrc', 'rt'))}`;
  const post = (path: string, body: unknown) => new NextRequest(`${APP}${path}`, { method: 'POST', headers: { origin: APP, cookie: cookie() }, body: JSON.stringify(body) });

  it('sends nothing, connects nothing and says so, even to somebody already connected', async () => {
    const sent = setUp();
    const body = toHmrcReturnBody(computeVatReturn(ledger, q4), '26A4', true);
    expect((await submit(post('/api/auth/hmrc/vat/returns', { vrn: '123456789', return: body }))).status).toBe(401);
    expect((await addApp(post('/api/auth/hmrc/app', { clientId: 'a'.repeat(28), clientSecret: 'b'.repeat(36), env: 'production' }))).status).toBe(404);
    expect((await start(new NextRequest(`${APP}/api/auth/hmrc/start`))).headers.get('location')).toBe(`${APP}/?hmrc=not_configured`);
    expect(await (await status(new NextRequest(`${APP}/api/auth/hmrc/status`, { headers: { cookie: cookie() } }))).json()).toMatchObject({ filing: false, configured: false, connected: false });
    expect(sent).not.toHaveBeenCalled();
  });
  it('is said plainly where people look', () => {
    expect(GUIDES.vat.description).toMatch(/send it with other software/);
    expect(readFileSync('app/making-tax-digital-vat/page.tsx', 'utf8')).toMatch(/can’t send the return to HMRC/);
  });
});
