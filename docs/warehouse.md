# Warehouse

Where stock is, which batch it came from, and who had it. **Warehouse** is a tab for the MD, Operations and Procurement, under **More** in the simple view, and can be given to other departments. Nothing here costs anything: scanning, labels and records all work on your own device.

You don't have to use it. Stock works as before until you add a shelf or turn on batches for an item.

## Shelves

**Shelves → Add shelf:** a building, van or shop, and a shelf or bay in it. Each gets a label to print and stick on. Whatever hasn't been put on one shows as **Not put away**.

## Scanning

- **Camera:** press **Camera** and hold the barcode steady. Pictures are read on your device, and never kept or sent.
- **USB or Bluetooth scanner:** click in the box and scan. Any scanner that types like a keyboard works.
- **By hand:** type a barcode, SKU or shelf.

Scan a product Biscuit CRM doesn't know and you can add it as a new item, with the barcode filled in, or say which of your items it is. It remembers either way. Suppliers' longer barcodes (GS1) can fill in the batch number and expiry date too. If one looks as if two numbers have run together, Biscuit CRM asks you to check it.

## Batches, expiry dates and serial numbers

Set **Keep track of** on the item (Procurement → Live Stock Levels → Edit).

| | What it asks for |
| :--- | :--- |
| By batch | The batch number on each delivery, and an expiry date if there is one |
| By serial number | One number for each item. The same one can't be in stock twice |

- **Picking an order** asks which shelf and batch. It suggests the soonest to expire and won't use anything that's expired. Scan to check, and it says if you've picked up the wrong item.
- **Batches and dates** lists what's about to expire. It also follows a batch from the delivery it came in on to every customer who had some, for a recall, including through things you [make](making.md).

**Biscuit CRM never guesses a batch or serial number.** If stock goes out without anyone saying which (materials used on a job, for example), the item says how many, so a recall list isn't wrong without you knowing. It's a record to help you. It doesn't know which rules on traceability apply to you.

## To do

- **Top up picking shelves.** Find an item, choose the shelf people pick it from, how low it can get and what to fill it to. Biscuit CRM then says how many to bring, and from where. Not for things with serial numbers.
- **Count next.** A few items a day instead of one big stocktake. What can't be right comes first, then whatever hasn't been counted for 90 days. It doesn't say what it expects until you've saved. If something moves while you're counting, it asks you to count again.
- **Running out.** What could be gone before more arrives, from what went out in the last 90 days and how long that supplier usually takes. It's a plain average: it doesn't know about Christmas or one big order. It needs two weeks of history, and says nothing until an item has gone out three times.

When you put something away, Biscuit CRM suggests where: beside the same batch, with the rest of it, or on an empty shelf.

## Pick a round

Choose several orders and walk round once. Each shelf comes up once, in order, with how many are for each order. Press **Got them** at each stop, or print the list. A line is marked as picked once all of it's been got. Then pack and dispatch as usual.

Left off, with the reason: anything waiting for stock, and anything with a serial number, which you choose on the order. If an order changes while you're walking, Biscuit CRM tells you what to put back. **Leaving a round keeps finished lines, but not ones you've only part picked.**

## Sent back

Write down what a customer returns when it arrives. It isn't in stock until somebody has checked it, and only the good ones go in. The rest can be thrown away, repaired, or sent back to the supplier or the customer.

**This doesn't refund anybody.** Finance raises the credit note, under **Credit control**, and it won't put the same things into stock twice. **Checked, with no credit note** lists what may still be owed.

## How the numbers work

There's still one count for each item. Every movement also says which shelves and batches it touched, and what's where is added up from those. So two people working apart both count. If they both took the last of something, the shelf goes below zero and asks to be counted. **An order's goods only ever leave once:** if somebody sends it while you're still picking it, it stays sent, and if you both send it, the stock goes down once.

Deliveries go in, and orders go out, all together or not at all.

**Not yet:** low-stock alerts for each building, choosing batches for materials on jobs, following a parcel once it's with the courier, and selling through online marketplaces.
