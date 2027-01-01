# Sales territories

Territories say who looks after which area, so new leads go to the right person by themselves. They're off until a director or the MD adds some.

## Setting them up

**Management → Business set-up → Sales territories → Add territory.** Give it a name, its areas and who looks after it, then **Save set-up**. With team sync on, everyone gets them.

Areas can be:

| You write | It covers |
|---|---|
| `WA` | Every WA postcode |
| `WA1` | WA1 only, not WA11 |
| `CH1-CH8` | Those districts and the ones between |
| `SW1A 1` | That part of a district |
| `Cardiff`, `Kent`, `France` | Addresses with that place on its own line or between commas |

**Outside the UK,** use states, towns and postcodes as they're written in your customers' addresses: `WA`, `Perth` or `6000-6199` in Australia, `ON`, `Toronto` or `M5V` in Canada. A street named after a town doesn't count.

If two match, the smaller area wins. One territory can also take everyone the others don't cover, including people with no address.

Matching uses only what's written in the address. Nothing is looked up online.

## Who a new lead goes to

- **Website forms:** add **Your postcode** as a question. Without it, or an address question, Biscuit CRM can't tell where someone is.
- **Imports:** customers with no account manager in the file go to whoever covers their address.
- **Adding someone by hand:** they stay with you. If somebody else covers the address, Biscuit CRM says so and offers to give them the customer.

If several people share a territory, the lead goes to whoever has the fewest open leads, or to each in turn if you choose that. Anyone on approved leave today is passed over, unless nobody else is there.

To share leads out by what they're about or worth instead, see [lead-sharing.md](lead-sharing.md). Those rules are looked at before territories.

An enquiry from someone already on your customer list never changes who looks after them.

## Customers you already have

Under the territories, choose **Only those with nobody looking after them** or **Everyone**, then **See who'd go where**. Nothing changes until you press **Move**. It's noted in the audit log.

Customers already with someone who covers their area stay with them.

## Limits

- People are matched by the name on the roster. If someone's name changes, tick them again.
- Customers brought in from Xero, QuickBooks or a spreadsheet link, and new callers, aren't shared out by themselves. Use **See who'd go where**.
- A territory decides who looks after a customer, not who can open their record. See [sync-and-access.md](sync-and-access.md).
