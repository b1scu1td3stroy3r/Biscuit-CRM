# Income Tax for sole traders

Finance → Income Tax, or Money → Income Tax for sole traders. It adds up the tax year so far under HMRC's headings for [Making Tax Digital for Income Tax](https://www.gov.uk/guidance/use-making-tax-digital-for-income-tax), and makes a file for the software that sends it.

**Biscuit CRM doesn't send anything to HMRC for Income Tax.** In December 2026 HMRC had [paused new applications](https://www.gov.uk/government/publications/edition-9-making-tax-digital-for-income-tax-software-developer-newsletter) from software makers, with more news due in early 2027. It isn't for limited companies, and it doesn't cover rent from property.

## Each quarter

1. Choose the update. Each one covers the tax year so far, not just three months.
2. Read **Check before you send it**, and look down the records.
3. **Download for Excel**, and bring the file into software from [HMRC's list](https://www.gov.uk/guidance/find-software-thats-compatible-with-making-tax-digital-for-income-tax) that takes a spreadsheet. Import the file. HMRC [doesn't allow](https://www.gov.uk/guidance/use-making-tax-digital-for-income-tax/create-digital-records) typing the figures in again, or copying and pasting them.
4. Press **I've sent this**. If something changes afterwards, Biscuit CRM shows what. The next update corrects it.

| Update | Up to | Send by |
|---|---|---|
| 1 | 5 July | 7 August |
| 2 | 5 October | 7 November |
| 3 | 5 January | 7 February |
| 4 | 5 April | 7 May |

With calendar quarters they run from 1 April and end on the last day of June, September, December and March. The deadlines are the same.

## When money counts

- **When it's paid** (cash basis) is what most sole traders use, and what Biscuit CRM starts with. An invoice counts as it's paid, and a part payment counts its share. Tax a customer keeps under CIS counts as received. Tax held back from a subcontractor counts as paid.
- **When it's invoiced** (traditional accounting) follows the ledger. If your VAT is on cash accounting, the ledger only has invoices once they're paid, and the screen says so.

Card payments count on the day the customer paid, and Stripe's fee when Stripe pays out. 
## VAT

If you're VAT registered, the figures leave out the VAT you charge and the VAT you reclaim, so they won't match what went through your bank. HMRC [lets you count money either way](https://www.gov.uk/hmrc-internal-manuals/business-income-manual/bim72005) on the cash basis, as long as income and costs are done the same. Keep to one way from year to year, and ask an accountant before you change. The VAT goes on your VAT return. If you aren't registered, the VAT you pay is part of each cost.

## Equipment

| | When it's paid | When it's invoiced |
|---|---|---|
| Tools, machines, computers, vans | A cost on the day you pay for it, under **Other** | Left out. You claim capital allowances in your tax return |
| Cars | Left out. They have rules of their own | Left out |
| Leases and premises | Left out. Ask an accountant | Left out |

Vans and other vehicles have a line of their own under **Change which heading something is under**, so you or your accountant can see them apart from other equipment.

Biscuit CRM takes this from **Assets**. For a vehicle, it asks whether it's a car, and leaves it out until you say. When you sell something that was counted as a cost, what it fetched is income. If you use something privately too, only the business share counts, and Biscuit CRM doesn't take that off.

The list of assets stays on the computer it was typed into. On any other, equipment is left out, and the screen says so.

## Which heading

| HMRC's heading | From |
|---|---|
| Turnover | Sales |
| Other business income | Other income |
| Cost of goods | Materials, stock and direct costs, and anything left as Not sure |
| Subcontractors | Subcontractors |
| Wages and staff | Wages, PAYE and pensions |
| Car, van and travel | Vehicles and fuel, travel, mileage, hotels, meals while travelling |
| Rent, rates, power and insurance | Rent and rates, power, insurance |
| Repairs | Repairs and maintenance |
| Phone, stationery and office | Phone, internet and post, office supplies, software |
| Advertising | Advertising and marketing |
| Business entertainment | Entertaining customers |
| Bank and other charges | Bank and card charges, exchange gains and losses |
| Professional fees | Accountant, legal and professional |
| Other | Training, equipment, and anything else |

Move one under **Change which heading something is under**. Nothing goes under loan interest by itself. If your turnover for the year is below £90,000, you can send one total for costs instead.

## What's left out

- Depreciation, bad debts, and gains or losses in the books on selling equipment. They're for the tax return.
- Some equipment, as above. The screen says how much, and why.
- Payments Biscuit CRM can't match to a sale or a cost. They're listed, not guessed.
- Private use. Biscuit CRM doesn't take it off.

## What's checked, and what isn't

The rules follow HMRC's [quarterly update direction](https://www.gov.uk/government/publications/update-notice-for-making-tax-digital-for-income-tax) and guidance, read in December 2026. An accountant has looked at the headings, using made-up figures. The changes made since haven't been checked, and the file hasn't been through real sending software.

Your choices, and the totals you marked as sent, are in this browser and its backups. The code is in `packages/storage/src/incomeTax.ts`, and the Excel file is written by `xlsx.ts`.
