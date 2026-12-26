# Stock, orders and purchasing

There is one stock count per SKU. It only changes through a recorded **movement**: opening stock, goods in, reserved, released, dispatched, or a count adjustment with a reason. Every number can be traced under **History** (Procurement → Live Stock Levels).

## The lifecycle

1. **Purchase order.** Raise one in Procurement, or use **Raise PO** on a low-stock alert: Biscuit drafts it for the usual supplier at the reorder quantity and last cost. Drafts need **Approve** (you'll be asked for the supplier if none is set). **Send to supplier** emails it with a PDF attached, or opens your mail app if you haven't allowed sending. VAT is added only if the supplier's VAT number is saved.
2. **Goods in.** Use **Receive goods** on the order (or Goods in → Record delivery). Enter what actually arrived: part deliveries are fine, and over-deliveries are flagged. Stock goes up, the item's cost and usual supplier are updated, and the order shows *Part received* or *Received*.
3. **Reserve.** Raising a sales order reserves what's available. Anything short goes on **back order**, and new stock fills back orders automatically, oldest order first.
4. **Pick and pack** (Operations). Tick each line as picked. An order can't be packed while anything is still on back order or unpicked. You can print a packing slip with an address label.
5. **Dispatch.** Record the courier, tracking number and shipping cost (logged once). Dispatching takes the stock out: on-hand and reserved both go down.
6. **Cancel.** Cancelling an order that hasn't gone puts its reserved stock back on the shelf.

## Supplier invoice check (three-way match)

Under Live Stock Levels → **Supplier invoice check**, enter the supplier's invoice against the purchase order. Biscuit compares each line with what was **ordered** and what actually **arrived**:
- invoicing for more than arrived, or more than was ordered, is a mismatch
- a price more than 2% above the agreed price is a mismatch
- lines that weren't on the order are a mismatch

A matching invoice can be **approved for payment**. It goes to Finance → Received Invoices & Payables (and to the ledger on invoice-basis VAT). A mismatch stays on hold unless someone approves it with a written reason, which is kept with the order.

## Moving from the old stock list

Stock that older versions kept in a single block moves into the stock table automatically on first load (made-up demo rows excluded), with an opening-stock movement for each item.
