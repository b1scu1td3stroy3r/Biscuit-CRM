# Stock, orders and purchasing

There is one stock count per SKU. It only changes through a recorded **movement**: opening stock, goods in, reserved, released, dispatched, or a count adjustment with a reason. Every number can be traced under **History** (Procurement → Live Stock Levels).

## The lifecycle

1. **Purchase order.** Raise one in Procurement, or use **Raise PO** on a low-stock alert: Biscuit CRM drafts it for the usual supplier at the reorder quantity and last cost. Drafts need **Approve** (you'll be asked for the supplier if none is set). **Send to supplier** emails it with a PDF attached, or opens your mail app if you haven't allowed sending. VAT is added only if the supplier's VAT number is saved.
2. **Goods in.** Use **Receive goods** on the order (or Goods in → Record delivery). Enter what actually arrived: part deliveries are fine, and over-deliveries are flagged. Stock goes up, the item's cost and usual supplier are updated, and the order shows *Part received* or *Received*.
3. **Reserve.** Raise a sales order from an accepted quote, or with **New sales order** on a customer's panel. It reserves what's available. Anything short goes on **back order**, and new stock fills back orders automatically, oldest order first.
4. **Pick and pack** (Operations). Tick each line as picked. An order can't be packed while anything is still on back order or unpicked. You can print a packing slip with an address label.
5. **Dispatch.** Record the courier, tracking number and shipping cost (logged once). Dispatching takes the stock out: on-hand and reserved both go down.
6. **Cancel.** Cancelling an order that hasn't gone puts its reserved stock back on the shelf.

If you make what you sell, see [making.md](making.md).

## VAT on what you sell

Each stock item can say what VAT it's sold with: **Edit** it under Live Stock Levels. Quotes and sales orders start with that rate, and it can be changed on each line. Items without one start at standard rate if your business is registered for VAT, and with no VAT if it isn't. Biscuit CRM doesn't know which rate is right for what you sell: check on GOV.UK or with your accountant.

## Supplier invoice check (three-way match)

Under Live Stock Levels → **Supplier invoice check**, enter the supplier's invoice against the purchase order. Biscuit CRM compares each line with what was **ordered** and what actually **arrived**:
- invoicing for more than arrived, or more than was ordered, is a mismatch
- a price more than 2% above the agreed price is a mismatch
- lines that weren't on the order are a mismatch

A matching invoice can be **approved for payment**. It goes to Finance → Bills to pay (and to the ledger on invoice-basis VAT). A mismatch stays on hold unless someone approves it with a written reason, which is kept with the order.

## Moving from the old stock list

Stock that older versions kept in a single block moves into the stock table automatically on first load (made-up demo rows excluded), with an opening-stock movement for each item.

## Checking deliveries

Tick **Check first** when recording a delivery, or set a stock item to always be checked. What arrives is counted in but held as reserved, so no order or job can take it. Under **To check**, pass it, or say how many failed, what was wrong and what happens to them:

- **Going back to the supplier:** they come off stock and off what the purchase order has received. The order opens again for replacements, and the supplier invoice check won't match if they're billed. If that invoice is already approved for payment, Biscuit CRM tells you to ask for a credit note instead.
- **Written off:** they come off stock. The purchase order is unchanged.

The rest go to orders waiting for them. Each supplier's failures are added up underneath.
