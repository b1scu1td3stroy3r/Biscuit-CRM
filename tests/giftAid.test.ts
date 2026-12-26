import { describe, expect, it } from 'vitest';
import { giftAidDue, giftAidOn, giftAidProblem, giftProblem, isHmrcReference, mayAskAboutGiftAid, normaliseGiftAid } from '../packages/storage/src/giftAid';
import type { IndustryVertical } from '../packages/storage/src/db';

const charity = { industry: 'charity_nonprofit' as IndustryVertical, enableGiftAid: true, giftAidBody: 'charity' as const, giftAidReference: 'xr 1234' };

describe('who can use Gift Aid', () => {
  it('a recognised charity, charitable trust or sports club can', () => {
    expect(giftAidOn(charity)).toBe(true);
    expect(giftAidOn({ ...charity, giftAidBody: 'trust' })).toBe(true);
    expect(giftAidOn({ ...charity, industry: 'museums_sports', giftAidBody: 'casc' })).toBe(true);
  });
  it.each(['general', 'design_agency', 'pharma_healthcare', 'financial_services', 'education_provider', 'construction', 'insurance', 'veterinary'] as IndustryVertical[])('a %s business isn’t asked, and can’t have it on', (industry) => {
    expect(mayAskAboutGiftAid(industry)).toBe(false);
    expect(giftAidOn({ ...charity, industry })).toBe(false);
    expect(normaliseGiftAid({ ...charity, industry }).enableGiftAid).toBe(false);
  });
  it('a switch left on by an earlier version stays off until HMRC’s reference is given', () => {
    const old = { industry: 'charity_nonprofit' as IndustryVertical, enableGiftAid: true };
    expect(giftAidOn(old)).toBe(false);
    expect(giftAidProblem(old)).toMatch(/kind of organisation/);
    expect(giftAidProblem({ ...old, giftAidBody: 'trust' })).toMatch(/reference/);
    expect(giftAidOn(undefined)).toBe(false);
  });
  it('checks the shape of the reference and tidies it', () => {
    for (const ok of ['X1', 'XR12345', 'ew 99']) expect(isHmrcReference(ok)).toBe(true);
    for (const bad of ['', '1234567', 'ABC123', 'XR123456', 'XR']) expect(isHmrcReference(bad)).toBe(false);
    expect(normaliseGiftAid(charity).giftAidReference).toBe('XR1234');
  });
});

describe('which gifts count', () => {
  const gift = { donorName: 'Jo Bell', donorAddress: '1 Mill Lane', donorPostcode: 'WA1 1AA', donationAmount: 20, donationDate: '2026-12-01', declarationConfirmed: true };
  it('needs a name, address, amount, past date and declaration', () => {
    expect(giftProblem(gift, '2026-12-26')).toBeNull();
    for (const bad of [{ donorName: ' ' }, { donorPostcode: '' }, { donationAmount: 0 }, { donationAmount: NaN }, { donationDate: '2026-12-27' }, { donationDate: '' }, { declarationConfirmed: false }]) expect(giftProblem({ ...gift, ...bad }, '2026-12-26')).toBeTruthy();
  });
  it('is 25p in the pound, to the penny', () => expect([10, 33.33, 0.1].map(giftAidDue)).toEqual([2.5, 8.33, 0.03]));
});
