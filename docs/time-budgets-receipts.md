# Reading receipts, time and budgets

## Reading receipts and bills

Attach a photo to an expense, or choose one when logging a supplier's bill, then **Fill in from the photo**. It fills only what's blank and shows what it filled, to be checked. PDFs can be attached but aren't read.

The reading is done by [Tesseract](https://github.com/naptha/tesseract.js) on the person's own computer, at no cost. Its files (about 7 MB) come from Biscuit CRM's own site the first time it's used. The worker has its own Content-Security-Policy (`OCR_POLICY` in `proxy.ts`): it may use WebAssembly, which pages may not, and can reach nothing but Biscuit CRM's own files. `scripts/copy-ocr.mjs` puts the files in place before `dev` and `build`.

A bill's photo isn't kept. An expense's is, as its receipt.

## Time

Employee Hub → Time, Finance → Time, or Money → Time in the simple view. Use the timer or type the time. Choose the task or board item it was for, and Biscuit CRM compares it with the [estimate](boards-and-workload.md#estimates-and-departments). In Invoices, **Bill time…** makes a draft invoice from all of a customer's unbilled time. Time counts as billed while that invoice exists, so deleting the draft or voiding the invoice makes it billable again. Entries, with their rates, are shared through team sync.

## Budgets

Finance → Budgets, or Money → Budgets. A monthly amount for each ledger account, against this month and the year so far. Say what a bill was for when logging it and it counts under that kind; otherwise it goes to Cost of Sales. Budgets aren't shared through team sync; they are in backups.
