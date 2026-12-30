# Seeing several companies' figures together

Money → **For your accountant** (Finance → **For Your Accountant** in the full view), then **Part of a group, or run more than one company?**

1. In the first company, press **Make a new one** for the group's code. Type the same code into each of the others.
2. In each company, choose the dates and press **Save the file**. Every company needs the same dates.
3. At head office, press **Open the companies' files** and choose them all. You'll see profit and loss and the balance sheet, a column for each company and a simple total. You can download it as a spreadsheet.

It works for [several companies in one browser](several-companies.md), and for companies on different computers. Email the files, and give people the code another way, such as by phone.

## It's a simple total, not group accounts

The total is each company's figures added up. **Anything the companies sold to each other, or owe each other, is counted in both.** Proper group accounts take that out, and an accountant has to say how, so Biscuit CRM doesn't guess. The screen and the spreadsheet both say this.

Biscuit CRM won't add up files for different dates, or from companies that keep their books in [different currencies](home-currency.md).

## What's in a file

The company's name, the dates, and the name and total of each account. No customers, suppliers, staff or single ledger entries. An account's own name can still name someone, such as "Drawings, Jo".

Income and costs are for the dates chosen. What's owned and owed is the balance on the last day.

## How it's protected

- The code is 100 random bits, and each file has its own AES-256-GCM key made from it. A changed file won't open.
- Anyone with the code can make a file that says it's from any company in the group, so keep it to people you trust.
- Every figure is checked as it's opened, and a file whose figures don't balance is refused. A company's newer file takes the place of its older one, so it can't be counted twice.
- Files head office opens stay in that tab. They aren't saved or uploaded.

The code is in `packages/storage/src/groupFile.ts`, and the tests in `tests/headOffice.test.ts`.
