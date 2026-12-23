# Bank reconciliation and automatic matching

Finance → **Bank Reconciliation**. Export a statement from your online banking (CSV or OFX/QFX) and import it. The file is read in the browser and never uploaded.

## What happens on import

1. Each line is saved with a fingerprint (the bank's own transaction ID for OFX), so importing an overlapping statement never creates duplicates.
2. Biscuit looks for what each line pays:
   - **Money in** → open sales invoices. Clues: the invoice number in the description (banks often drop the dash, so `INV0042` and `42` both count), the exact amount owed, and the customer's name. Foreign-currency invoices match on the sterling amount within 3%.
   - **Money out** → supplier bills waiting for payment (Received Invoices & Payables). The amount must be exact; the supplier's reference and name raise confidence.
3. A match is applied by itself only when it is strong (reference + amount, or amount + name) **and** clearly better than every other candidate. Two lines can never claim the same invoice.
4. Everything else is shown with up to three suggestions. Part payments are always suggested, never automatic.

## Posting

- **Already recorded** (on the Invoices or Payables tab): ticked off, never posted again. This is automatic if the line quotes the reference; otherwise Biscuit asks.
- **Invoice payment**: recorded on the invoice (part paid or paid), posted with the same entries as recording a payment on the invoice. Invoice basis: Bank / Trade Debtors. Cash basis: the sales and VAT are counted at that point.
- **Supplier bill**: marked settled. Invoice basis: Trade Creditors / Bank. Cash basis: the cost and input VAT are counted now, then cleared.
- **No document** (card spends, bank fees): pick a VAT code, add a note, and post it.
- **Ignore**: for transfers between your own accounts.

Code: `packages/storage/src/bankMatch.ts` (reading files and scoring, no database) and `bankMatchStore.ts` (saving and posting). Tests: `tests/bankMatch*.test.ts`.
