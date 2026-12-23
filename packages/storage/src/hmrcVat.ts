// packages/storage/src/hmrcVat.ts
//
// Turns Biscuit's 9-box VAT calculation (vat.ts) into the body HMRC's VAT (MTD)
// API expects, and checks a body against HMRC's rules before it is sent.
// Used in the browser (to show what will be filed) and on the server (to
// refuse anything malformed).

import type { VatReturn } from './vat';

export interface HmrcVatReturnBody {
  periodKey: string;
  vatDueSales: number; // box 1
  vatDueAcquisitions: number; // box 2
  totalVatDue: number; // box 3
  vatReclaimedCurrPeriod: number; // box 4
  netVatDue: number; // box 5, never negative
  totalValueSalesExVAT: number; // box 6, whole pounds
  totalValuePurchasesExVAT: number; // box 7, whole pounds
  totalValueGoodsSuppliedExVAT: number; // box 8, whole pounds
  totalAcquisitionsExVAT: number; // box 9, whole pounds
  finalised: boolean; // the business's declaration
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function toHmrcReturnBody(vat: VatReturn, periodKey: string, finalised: boolean): HmrcVatReturnBody {
  const box1 = round2(vat.box1);
  const box2 = round2(vat.box2);
  const box3 = round2(box1 + box2);
  const box4 = round2(vat.box4);
  return {
    periodKey,
    vatDueSales: box1,
    vatDueAcquisitions: box2,
    totalVatDue: box3,
    vatReclaimedCurrPeriod: box4,
    netVatDue: round2(Math.abs(box3 - box4)),
    totalValueSalesExVAT: Math.round(vat.box6),
    totalValuePurchasesExVAT: Math.round(vat.box7),
    totalValueGoodsSuppliedExVAT: Math.round(vat.box8),
    totalAcquisitionsExVAT: Math.round(vat.box9),
    finalised,
  };
}

const MONEY_LIMIT = 9999999999999.99;
const WHOLE_LIMIT = 9999999999999;
const NET_LIMIT = 99999999999.99;

const hasAtMost2dp = (n: number) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6;

/** Problems with a body, in plain words. An empty list means HMRC's rules are met. */
export function checkHmrcReturnBody(body: any): string[] {
  const problems: string[] = [];
  if (!body || typeof body !== 'object') return ['No return was given.'];
  if (!/^[A-Za-z0-9#]{4}$/.test(String(body.periodKey || ''))) problems.push('The period key must be four characters.');

  const money: Array<[keyof HmrcVatReturnBody, string]> = [
    ['vatDueSales', 'Box 1'],
    ['vatDueAcquisitions', 'Box 2'],
    ['totalVatDue', 'Box 3'],
    ['vatReclaimedCurrPeriod', 'Box 4'],
  ];
  for (const [key, label] of money) {
    const v = body[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > MONEY_LIMIT || !hasAtMost2dp(v)) problems.push(`${label} must be an amount in pounds and pence.`);
  }
  const net = body.netVatDue;
  if (typeof net !== 'number' || !Number.isFinite(net) || net < 0 || net > NET_LIMIT || !hasAtMost2dp(net)) problems.push('Box 5 must be a positive amount in pounds and pence.');

  const whole: Array<[keyof HmrcVatReturnBody, string]> = [
    ['totalValueSalesExVAT', 'Box 6'],
    ['totalValuePurchasesExVAT', 'Box 7'],
    ['totalValueGoodsSuppliedExVAT', 'Box 8'],
    ['totalAcquisitionsExVAT', 'Box 9'],
  ];
  for (const [key, label] of whole) {
    const v = body[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || Math.abs(v) > WHOLE_LIMIT) problems.push(`${label} must be whole pounds.`);
  }

  if (!problems.length) {
    if (round2(body.vatDueSales + body.vatDueAcquisitions) !== round2(body.totalVatDue)) problems.push('Box 3 must equal Box 1 plus Box 2.');
    if (round2(Math.abs(body.totalVatDue - body.vatReclaimedCurrPeriod)) !== round2(body.netVatDue)) problems.push('Box 5 must be the difference between Box 3 and Box 4.');
  }
  if (typeof body.finalised !== 'boolean') problems.push('The declaration is missing.');
  return problems;
}
