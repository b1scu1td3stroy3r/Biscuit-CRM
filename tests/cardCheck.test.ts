// A card charged just before the tab closed: found, asked about, and recorded once.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { forgetCard, recordCard, unrecordedCards } from '../packages/storage/src/cardCheck';
import { invoiceTotals, issue, newDraft } from '../packages/storage/src/invoicing';
import { payInvoice } from '../packages/storage/src/invoiceStore';
import { Ask, paymentId } from '../packages/storage/src/payLinks';

const ID = '3f0c2f3e-1111-4222-8333-444455556666', PI = 'pi_1234567890abc';
let taken: { id: string; invoice: string; amount: number; date: string }[];
const stripe: Ask = async () => ({ ok: true, status: 200, data: { payments: taken } });
const draft = () => ({ ...newDraft({ customerName: 'Cafe', customerEmail: 'c@example.test', lines: [{ description: 'Work', quantity: 1, unitPrice: 240, vatCode: 'standard' }] }), id: ID });
const inv = async () => (await db.invoices.get(ID))!;

beforeEach(async () => {
  const kv = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  for (const t of db.tables) await t.clear();
  await db.invoices.put(issue(draft(), [], '2026-12-01'));
  taken = [{ id: PI, invoice: ID, amount: 288, date: '2026-12-27' }];
});

describe('a card payment that never got recorded', () => {
  it('is found but not recorded without asking, then recorded once however often it is pressed', async () => {
    const [found] = await unrecordedCards(stripe);
    expect(found).toMatchObject({ amount: 288, customer: 'Cafe', number: 'INV-0001' });
    expect((await inv()).payments).toHaveLength(0);
    await Promise.all([recordCard(found), recordCard(found)]);
    await recordCard(found);
    expect(await inv()).toMatchObject({ status: 'paid', payments: [{ id: paymentId(PI), amount: 288, method: 'Card (Stripe)', date: '2026-12-27' }] });
    expect((await db.journalEntries.toArray()).filter((e: any) => /Payment received/.test(e.memo))).toHaveLength(1);
    expect(await unrecordedCards(stripe)).toEqual([]);
  });
  it('is not mentioned when it was recorded as usual, or belongs to an invoice that is not here', async () => {
    await payInvoice(ID, { id: paymentId(PI), date: '2026-12-27', amount: 288, amountGBP: 288, method: 'Card (Stripe)' });
    taken.push({ ...taken[0], id: 'pi_other12345', invoice: 'aaaaaaaa-1111' });
    expect(await unrecordedCards(stripe)).toEqual([]);
  });
  it('can be put aside if it was refunded, and stays aside', async () => {
    await forgetCard(PI);
    expect(await unrecordedCards(stripe)).toEqual([]);
    expect((await inv()).status).toBe('issued');
  });
  it('is not added on top of one typed in by hand', async () => {
    await payInvoice(ID, { date: '2026-12-27', amount: 288, amountGBP: 288, method: 'Card' });
    const [found] = await unrecordedCards(stripe);
    await expect(recordCard(found)).rejects.toThrow('already recorded');
    expect(invoiceTotals(await inv()).paid).toBe(288);
  });
  it('issues the draft made for a deal when its payment is recorded', async () => {
    await db.invoices.put(draft());
    expect(await recordCard((await unrecordedCards(stripe))[0])).toMatchObject({ status: 'paid', number: 'INV-0001' });
  });
  it('says so when Stripe could not be asked, so a card is not charged on a guess', async () => {
    await expect(unrecordedCards(async () => ({ ok: false, status: 502, data: { error: 'Stripe couldn’t be reached.' } }))).rejects.toThrow('reached');
  });
});
