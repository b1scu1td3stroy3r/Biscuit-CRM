# Bank reconciliation and automatic matching

Finance → **Bank Reconciliation**. Export a statement from your online banking (CSV or OFX/QFX) and import it. The file is read in the browser and never uploaded.

## From a folder

Biscuit CRM has no live bank feed. Instead, in Chrome or Edge on a computer, choose a folder once under **Pick up statements from a folder**. Save CSV or OFX files there, and Biscuit CRM brings them in when you open Money or Finance, when you come back to it, and every minute while one of them is open.

- **Make a folder just for this.** Browsers don't let you choose Downloads itself. A folder inside it is fine, and you can set your browser to ask where to save each file.
- **It only reads.** Nothing in the folder is changed, moved, deleted or sent anywhere. Folders inside it aren't looked at.
- **It asks before the first file of each layout**, because another spreadsheet with dates and amounts can look like a statement. Say yes, and later files with the same column headings come in without asking. OFX files are only ever statements, so they aren't asked about.
- **It asks if a file looks like payments you already have**, such as the same month as both CSV and OFX. Bringing in both would add everything twice.
- **Permission:** the browser may ask you to allow the folder again after a restart. If it offers **Allow on every visit**, choose that.

The folder is remembered on this computer only, and isn't in backups. Statements you save there stay until you delete them. The code is `statementFolder.ts` and `StatementFolder.tsx`.

## What happens on import

1. Each line is saved with a fingerprint (the bank's own transaction ID for OFX), so importing an overlapping statement never creates duplicates.
2. Biscuit CRM looks for what each line pays:
   - **Money in** → open sales invoices. Clues: the invoice number in the description (banks often drop the dash, so `INV0042` and `42` both count), the exact amount owed, and the customer's name. Foreign-currency invoices match on the sterling amount within 3%.
   - **Money out** → supplier bills waiting for payment (Bills to pay). The amount must be exact; the supplier's reference and name raise confidence.
3. A match is applied by itself only when it is strong (reference + amount, or amount + name) **and** clearly better than every other candidate. Two lines can never claim the same invoice.
4. Everything else is shown with up to three suggestions. Part payments are always suggested, never automatic.

## Posting

- **Already recorded** (under Invoices or Bills to pay): ticked off, never posted again. This is automatic if the line quotes the reference; otherwise Biscuit CRM asks.
- **Invoice payment**: recorded on the invoice (part paid or paid), posted with the same entries as recording a payment on the invoice. Invoice basis: Bank / Trade Debtors. Cash basis: the sales and VAT are counted at that point.
- **Supplier bill**: marked settled. Invoice basis: Trade Creditors / Bank. Cash basis: the cost and input VAT are counted now, then cleared.
- **No document** (card spends, bank fees): pick a VAT code, add a note, and post it.
- **Ignore**: for transfers between your own accounts.

Code: `packages/storage/src/bankMatch.ts` (reading files and scoring, no database) and `bankMatchStore.ts` (saving and posting). Tests: `tests/bankMatch*.test.ts`.
