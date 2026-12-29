# Warehouse

Where stock is, which batch it came from, and who had it. **Warehouse** is a tab for the MD, Operations and Procurement, under **More** in the simple view, and can be given to other departments. Nothing here costs anything: scanning, labels and records all work on your own device.

You don't have to use it. Stock works as before until you add a shelf or turn on batches for an item.

## Shelves

**Shelves → Add shelf:** a building, van or shop, and a shelf or bay in it. Each gets a label to print and stick on. Whatever hasn't been put on one shows as **Not put away**.

## Scanning

- **Camera:** press **Camera** and hold the barcode steady. Pictures are read on your device, and never kept or sent.
- **USB or Bluetooth scanner:** click in the box and scan. Any scanner that types like a keyboard works.
- **By hand:** type a barcode, SKU or shelf.

Scan a product Biscuit CRM doesn't know and it asks which item it is, then remembers. Suppliers' longer barcodes (GS1) can fill in the batch number and expiry date too. If one looks as if two numbers have run together, Biscuit CRM asks you to check it.

## Batches, expiry dates and serial numbers

Set **Keep track of** on the item (Procurement → Live Stock Levels → Edit).

| | What it asks for |
| :--- | :--- |
| By batch | The batch number on each delivery, and an expiry date if there is one |
| By serial number | One number for each item. The same one can't be in stock twice |

- **Picking an order** asks which shelf and batch. It suggests the soonest to expire and won't use anything that's expired. Scan to check, and it says if you've picked up the wrong item.
- **Batches and dates** lists what's about to expire. It also follows a batch from the delivery it came in on to every customer who had some, for a recall, including through things you [make](making.md).

**Biscuit CRM never guesses a batch or serial number.** If stock goes out without anyone saying which (materials used on a job, for example), the item says how many, so a recall list isn't wrong without you knowing. It's a record to help you. It doesn't know which rules on traceability apply to you.

## How the numbers work

There's still one count for each item. Every movement also says which shelves and batches it touched, and what's where is added up from those. So two people working apart both count. If they both took the last of something, the shelf goes below zero and asks to be counted.

Deliveries go in, and orders go out, all together or not at all.

**Not yet:** low-stock alerts for each building, choosing batches for materials on jobs, courier tracking updates, and selling through online marketplaces.
