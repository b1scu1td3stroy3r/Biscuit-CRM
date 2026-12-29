# Letting your accountant see the books

Finance → For Your Accountant, or Money → For your accountant.

1. Press **Save the file**. The first time, Biscuit CRM makes a code.
2. Email the file to your accountant, and give them the code another way, such as by phone. Anyone with both can read the books.
3. They open it at **biscuitcrm.app/accountant**. There's nothing to sign up for.
4. They can send back a file of questions and suggested entries. Press **Open their reply**.
5. Answer the questions, and choose whether each suggested entry goes in the ledger. Your answers go with the next file you save.

The file is a copy from that moment. Send a new one when they need newer figures: the same code opens it.

## What they see

The trial balance, profit and loss, balance sheet, every ledger entry, the nine VAT boxes for any dates, whether VAT goes by invoices or payments, issued invoices with customer names and which are overdue, and suppliers' bills. They can download most of it as spreadsheets.

Not in the file: customers' contact details, bank details, staff records, payroll, draft invoices and notes. A ledger entry's description can still name someone, such as a customer or a person whose expenses were repaid.

## What they can't do

Change anything. A suggested entry is only a suggestion until someone in the business presses **Add to the ledger**. Entries added this way:

- never touch the two VAT accounts, and don't count towards a VAT return
- are never offered against a bank line
- are added once, even if the reply is opened twice

## How it's protected

- The code is 100 random bits. Each file has its own AES-256-GCM key made from it with HKDF, so a changed file won't open.
- The page works in the accountant's browser. Nothing is uploaded, and nothing is saved there, so closing the tab forgets it. They're warned if they haven't saved their reply.
- What's in a reply is checked before it's kept: accounts, dates, amounts and lengths.
- The code is kept in this browser and its backups, beside the books it opens. **New code** changes it for files sent from then on. It can't lock a file somebody already has.
- Questions and answers stay on the computer that opened the reply. They aren't shared through team sync. Entries added to the ledger are, if the accounts are shared.

## Why not a sign-in for accountants?

A colleague who can open a shared space can read everything in it, customers and tickets included, because Google or Microsoft decides access by folder. A role inside Biscuit CRM could hide those screens but not the files behind them. A copy with only the books in it is really read-only.

The code is in `packages/storage/src/accountantFile.ts` and `components/AccountantDesk.tsx`.
