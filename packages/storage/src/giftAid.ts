// packages/storage/src/giftAid.ts
// Who may use Gift Aid in Biscuit, and which gifts count. HMRC only pays it to
// organisations it recognises as a charity (charitable trusts included) or a
// community amateur sports club, so it stays hidden from everyone else.
// https://www.gov.uk/claim-gift-aid

import { dayHere } from './country';
import type { GiftAidClaim, IndustryModulesConfig, IndustryVertical } from './db';

export type GiftAidBody = 'charity' | 'trust' | 'casc';
export const GIFT_AID_BODY_LABEL: Record<GiftAidBody, string> = {
  charity: 'Charity',
  trust: 'Charitable trust',
  casc: 'Community amateur sports club (CASC)',
};

/** The kinds of organisation that are even asked about Gift Aid. */
const ASKED: IndustryVertical[] = ['charity_nonprofit', 'museums_sports'];
export const mayAskAboutGiftAid = (industry: IndustryVertical) => ASKED.includes(industry);

/** HMRC's charity reference: one or two letters, then up to five numbers. */
export const cleanHmrcReference = (s: string | undefined) => String(s || '').toUpperCase().replace(/\s+/g, '');
export const isHmrcReference = (s: string | undefined) => /^[A-Z]{1,2}\d{1,5}$/.test(cleanHmrcReference(s));

type Config = Pick<IndustryModulesConfig, 'industry' | 'enableGiftAid' | 'giftAidBody' | 'giftAidReference'>;

/** What stops Gift Aid being switched on, or null if nothing does. */
export function giftAidProblem(c: Config): string | null {
  if (!mayAskAboutGiftAid(c.industry)) return 'Gift Aid is only for charities, charitable trusts and community amateur sports clubs.';
  if (!c.giftAidBody || !(c.giftAidBody in GIFT_AID_BODY_LABEL)) return 'Choose what kind of organisation you are.';
  if (!isHmrcReference(c.giftAidReference)) return 'Enter the reference HMRC gave you when it recognised you: one or two letters, then up to five numbers.';
  return null;
}

/** On only for a recognised organisation, whatever the saved switch says. */
export const giftAidOn = (c: Config | undefined | null): boolean => !!c?.enableGiftAid && !giftAidProblem(c);

/** Settings as they should be saved: Gift Aid can't stay on for an organisation that can't have it. */
export function normaliseGiftAid<T extends Config>(c: T): T {
  return { ...c, enableGiftAid: giftAidOn(c), ...(c.giftAidReference ? { giftAidReference: cleanHmrcReference(c.giftAidReference) } : {}) };
}

/** 25p for every £1, to the penny. */
export const giftAidDue = (amount: number): number => Math.round(Math.round(amount * 100) * 0.25) / 100;

type Gift = Pick<GiftAidClaim, 'donorName' | 'donorAddress' | 'donorPostcode' | 'donationAmount' | 'donationDate' | 'declarationConfirmed'>;

/** What's wrong with a gift, or null if it can be claimed on. */
export function giftProblem(g: Gift, today = dayHere()): string | null {
  if (!g.donorName.trim()) return 'Enter the donor’s full name.';
  if (!g.donorAddress.trim() || !g.donorPostcode.trim()) return 'Enter the donor’s home address and postcode.';
  if (!(g.donationAmount > 0)) return 'Enter how much they gave.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(g.donationDate) || g.donationDate > today) return 'Enter the date of the gift. It can’t be in the future.';
  if (!g.declarationConfirmed) return 'You can’t claim without the donor’s Gift Aid declaration.';
  return null;
}
