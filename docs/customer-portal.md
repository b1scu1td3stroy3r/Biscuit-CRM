# Customer portal: security design

**Status, 27 December 2026: all three parts are built. It's experimental: don't put real customers on it until someone outside the project has tried to break in.** [The Worker](../workers/customer-portal/README.md) and Biscuit CRM's side (Customer Services → Customer portal) were first run together on Cloudflare's local runtime. On 1 January 2027 they passed on a real, free Cloudflare account, and an attack suite of 45 checks found nothing. That was the project testing itself, so the warning above still stands. Cloudflare facts were checked against its documentation on 27 December 2026.

A customer opens a private page to see their quotes, invoices and visits, says yes to a quote, pays by card link, or sends a message. If you share a [Messages channel](messages.md#channels-with-customers-and-suppliers) with them, it's a conversation, with files. A supplier can have a page too, with only their purchase orders and that conversation.

## Decisions

Agreed on 27 December 2026.

| # | Question | Decided |
| :--- | :--- | :--- |
| 1 | Part of the webhook relay, or its own Worker? | **Its own Worker.** The relay takes input from the whole internet and its chat page runs a script |
| 2 | How do customers prove who they are? | **A single-use link by email, then a cookie on that device.** No passwords |
| 3 | Can the portal's own storage be read by whoever gets a copy of it? | **No.** Each device's copy is locked to a secret only that device holds |
| 4 | Does "Accept" on a quote take effect by itself? | **No.** It arrives as "the customer says yes", and a person confirms |
| 5 | Do bank details appear? | **No.** They'd be the best thing on the page to tamper with |

## The main idea

**The portal never has access to Biscuit CRM. Biscuit CRM sends it a copy of a few things, one customer at a time.**

So there's no query to abuse, no path from the portal to the ledger, and the most a break-in can expose is what was published. What a customer sends back is only ever a request: it waits in a queue, and Biscuit CRM checks it as untrusted input.

This is a change for Biscuit CRM. Today the relay holds things in transit; the portal would hold business records for weeks, on the business's own Cloudflare account. It's off until switched on, and each customer is added by hand.

## What's shared

Built from a list of allowed fields, never by removing fields from a record.

| Shown | Never sent |
| :--- | :--- |
| Quotes that have been sent: lines, prices, discount, VAT, deposit, expiry, and the notes and terms written for the customer | Drafts, costs, margins, discount rules, approvals |
| Issued invoices: number, dates, lines, VAT, paid and owed | Bank details, reminders sent, credit holds, ledger entries |
| Card payment links, only on `https://buy.stripe.com` | Stripe IDs or keys |
| Contracts you've asked them to sign, one at a time ([how](contract-signing.md)) | Every other contract, and the code they need |
| If they can order: the items you chose at their prices, stock in words, their delivery address, and their orders from the last 12 months | Stock codes and counts, price rules, credit holds, billing addresses |
| Visits: date, time, job title, status | Job notes, photos, signatures, what the job cost, staff phone numbers |
| A channel shared with them: every message, who wrote it and when, and its files. A record linked in it shows as its number, and only if it's on their page already | Every other channel, reactions, decisions, tasks, and records linked by mistake |
| For a supplier: their purchase orders once sent, with number, date, what was ordered and its description, how many, the price and where it's got to | Drafts, other suppliers' orders and prices, anything about customers |
| The business's name, phone and email | Notes about the customer, lead scores, survey replies, other customers |

## Outside the UK

The portal has no company of its own, so each copy says where the business is: its country, its time zone and the currency it keeps its books in. The page then writes money, dates and times the way that country does, uses its word for tax, and names the clock ("Eastern time"), because the customer may be on another one. Where the sign is only `$`, it says whose dollars they are. A quote or contract runs out at the end of the day where the business is.

A UK business in pounds sends none of this, and its pages are as they were.

- **Deploy the portal again first.** One from before 28 December 2026 would show dollars as pounds, so Biscuit CRM sends nothing to it from a business outside the UK, and says why.
- What's kept there stays in the EU, wherever the business is.
- Contract signing and ordering were built with [the law here](contract-signing.md#what-the-law-needs) in mind. No other country's has been looked at.

## Limits on what's shown

Invoices are limited to unpaid ones and the last 24 months. Quotes go back 24 months and visits 12. If it's all too big, settled ones are left out first, never what's still owed, and the page says so. Wording that staff type for customers, such as a job's title, is shown as typed, so Biscuit CRM has a preview drawn by the same code as the page. The emailed PDF stays the official invoice; the page says so, and says when it was last updated.

## Who gets in

1. In Biscuit CRM, someone presses **Give access** on a customer. Biscuit CRM makes a random 256-bit secret and emails a link from the business's own mailbox.
2. The link opens a page with one button. Opening it uses nothing up, because email scanners open links. Pressing the button does.
3. The secret is swapped for a new one in a cookie on that device, and the link is dead.
4. The device stays signed in for 30 days after its last visit, and 90 days at most.

The link works once, for 7 days. Up to 5 devices per customer, each listed in Biscuit CRM with when it was last used and a button to remove it.

**Why not a code by email each time?** The portal would have to send it, and on Cloudflare's free plan a Worker can only email addresses verified in the business's own account. Biscuit CRM can send, but only while it's open. **Why not passkeys?** They're better, and free, but need a script on the page. They're a good second step.

**Someone else opens the link first.** The customer then finds it already used. That page tells them to contact the business, and Biscuit CRM shows a device they don't recognise. A forwarded, unused link does let the other person in.

**Asking for a new link.** They type an email address and always get the same answer, so nobody can find out who's a customer. The request goes to Biscuit CRM, which shows whose record has that address, if anyone's. A person sends a link to the address **already on the customer's record**, never the one typed.

**Changing a customer's email** removes their devices and unused links, within a minute while Biscuit CRM is open on a connected computer. If none is, it waits until one is. A person has to give access again, with a reminder to ring first: "please update my email" is how someone would ask for another customer's portal.

## Who can see what

This is where portals usually fail: change an ID in the address, see someone else's invoice.

- **Each customer has a separate Durable Object**, with its own storage. There's no shared table to query with the wrong ID.
- The cookie is `<customer's random ID>.<secret>`. The ID picks the object; the object checks the secret's hash in its own storage. Swapping in another customer's ID reaches an object that has never seen that secret.
- Everything is on one page, so there's no address for an invoice to change. No request says which customer it's for.
- Nothing is written before the secret has been checked, so guessing at IDs can't create objects or use up storage.
- "Not yours", "doesn't exist" and "removed" give the same answer.

Access goes to one customer record. Two records for the same company stay separate.

## What's stored, and who could read it

Every access link gets its own key pair, made in Biscuit CRM. Biscuit CRM keeps the public half and locks that device's copy with it. The private half goes to the portal locked with the link's secret, then is locked again with the device's secret when the link is used.

Biscuit CRM only locks copies for keys in **its own** records, never for a device the portal reports. Those records are shared by team sync, so a colleague's Biscuit CRM can keep copies fresh. It also means anyone who can change the team's shared folder could add a key; they can already read the same invoices there. A device in the portal that isn't in the records is pointed out, with a button to remove it. Otherwise someone with the publishing token could add a device of theirs and wait for the next update.

| Someone who has… | Can read a customer's copy? |
| :--- | :--- |
| An export of the portal's storage, now or from Cloudflare's 30-day history | No. The device's secret isn't in it |
| The portal's publishing token alone | No, and they can't publish a false page to an existing device either: that takes its public key, which the portal never has. They can remove people, and read addresses typed by people asking for a new link |
| A stolen laptop with Biscuit CRM open | It has the token and the keys, so they could publish false pages (below). The laptop's own Biscuit CRM data is the bigger loss |
| The customer's unlocked device or cookie | Yes, until it's removed or runs out |
| Control of the business's Cloudflare account | Yes, for anyone who visits afterwards, by changing the code. Nothing in this design stops that |

The last row is why the account needs two-factor sign-in, and the set-up steps should insist on it.

**Deleting.** A copy goes 30 days after Biscuit CRM last refreshed it, or at once when access is removed or the portal is switched off. Cloudflare can restore this kind of storage to any point in the past 30 days, so deleted copies exist there for up to 30 more, still locked. The privacy notice must say that.

**Logs.** Cloudflare's logs can be on by default for a new Worker (its documentation disagrees with itself). They keep request addresses and can include visitors' IP addresses, for up to 7 days. The portal's settings turn them off, and a set-up check confirms it.

**Place.** Storage is created in Cloudflare's EU jurisdiction. That controls where it's kept, not where a request passes through. Wrangler can't do this on your own computer, so it's untested until the first deployment.

## What customers can send

| Action | What the portal passes on | What Biscuit CRM does |
| :--- | :--- | :--- |
| Yes or no to a quote | The quote, its version, a fingerprint of exactly what was shown, a typed name and the time | Refuses it if the quote has changed, expired or been answered. Otherwise shows "the customer says yes" for a person to confirm |
| Message | Up to 2,000 characters | Opens a customer ticket, shown as plain text |
| Message in a shared channel | Up to 2,000 characters and one file, up to 5 MB | Adds it to that channel as plain text, marked as theirs. If the channel's been closed, a customer's opens a ticket |
| Signature on a contract | The contract, its version, a fingerprint of exactly what was shown, a typed name, a code and the time | Checks all of it, and the code. A person confirms |
| Change to a contract | Up to 2,000 characters | Shows it with the contract |
| Order ([how](online-ordering.md)) | Which items and how many, a fingerprint of each as it was shown, what it came to, their order number and a note | Works the price out again and warns about anything odd. A person confirms. It waits in a list of its own that older versions can't see |
| New link | The email they typed | Shows the request to a person |

Nothing else. Customers can't change their address, email or anything on their record.

**How it's kept.** Each link has a second key pair for replies. Biscuit CRM keeps the private half, and the public half is inside the locked copy. So the portal's storage can't be read, and someone with the token alone can't read a reply or make one up. A request for a new link comes from someone who isn't signed in, so it's locked with a key made from the publishing token instead. Things wait up to 30 days. Biscuit CRM checks them all again and drops anything from access that ended because an email changed.

**How Biscuit CRM hears.** It looks in one shared inbox each minute, which says which customers have sent something. Looking at every customer each minute would pass the free plan's daily limit at about 70 customers. Once an hour it looks at all of them, in case the inbox missed one. Limits: 20 sends a day for each customer, or 100 with a shared channel, 20 files a day and 40 held at once, and 5 new-link requests in 10 minutes for each network address, counted with a keyed hash.

**Files.** Each has its own key, which is inside the locked copy or the locked reply. So the portal holds files it can't open or name. They're only ever downloaded, as a plain file with a policy that stops anything in them running, so a web page somebody sends can't open as part of the portal. A device can only fetch a file that's in its own copy. Biscuit CRM takes the portal's copy of a customer's file away once it's saved, and nobody checks files for viruses.

**An older Biscuit CRM.** Until 27 December 2026, Biscuit CRM deleted anything it collected and didn't recognise. A colleague with an old tab open would have thrown a customer's message away. So conversations wait at an address older versions never ask for, and Biscuit CRM now leaves what it doesn't recognise.

## The page itself

- **No scripts**, with a Content-Security-Policy that allows none. Every value is escaped, on Biscuit CRM's side and the portal's.
- **Cookie:** `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`.
- **Forms:** the `Origin` must match exactly, plus a token only that device's own pages have. For quotes and messages it will work once. SameSite isn't enough here. `workers.dev` is on the Public Suffix List, so `portal.example.workers.dev` and `relay.example.workers.dev` count as the **same site**. A flaw in the chat page could otherwise send forms as the customer. The same goes for a custom domain and the business's website.
- `Referrer-Policy: same-origin`. The first draft said `no-referrer`, but browsers then send `Origin: null` with the page's own forms, which the rule above refuses.
- `frame-ancestors 'none'`, `Cache-Control: no-store`, `nosniff`, and no search indexing.
- No redirects to an address taken from the request.

## Attacks, and what's left

| Attack | Defence | What's left |
| :--- | :--- | :--- |
| Another customer's records by changing an ID | Separate storage each; the customer comes from the cookie only | A coding mistake, so it's tested as below |
| Guessing a link or cookie | 256 random bits; only hashes are stored | None known |
| Customer's mailbox broken into | Single use, 7 days; devices listed and removable | **An unused link gives access. So does talking the business into sending another** |
| Stolen cookie | HttpOnly, no scripts, time limits, remove a device | Works until it's noticed or runs out |
| Fake portal page, to phish customers | No password to steal; no bank details on the real page | A fake page can still ask for a card. Customers need telling that the business never sends bank details this way |
| Payment details swapped | No bank details; only `buy.stripe.com` links | Someone with a stolen laptop could link to **their own** Stripe page. Remove the customers' access and change the token |
| Stolen publishing token | Can add and remove links, never read copies or replies. Without a device's public key, it can't publish anything that device will open. A link it adds is pointed out in Biscuit CRM | They can sign customers out, and read addresses typed by people asking for a link, until the token is changed. Changing it is one command |
| Accepting a quote that has since changed | Fingerprint of what was shown, checked in Biscuit CRM; a person confirms | A typed name is weak proof of who agreed |
| Hostile text in a message | Treated like an enquiry: escaped, capped, plain text | None known |
| A harmful file from a customer | Only downloaded, never shown or opened in Biscuit CRM or the portal, unless it's a picture or clip of a known kind | Nobody checks it for viruses. Someone could open it |
| A colleague forgetting the customer can read a channel | It says so above the box, the box says who it's written to, and these channels are listed separately | A mistake. Deleting the message takes it off their page, but they may have seen it |
| Flooding | Limits above; failed requests write nothing | **The free plan's daily limits are for the whole Cloudflare account**, so flooding the portal could also stop website forms and call pop-ups until midnight UTC |
| Out-of-date information | "Updated" time on every page; copies run out | A payment made an hour ago may still show as owed if Biscuit CRM is closed. A computer that team sync hasn't caught up doesn't publish |

## Proving it before release

- **Cross-customer tests on every route:** two customers, each trying the other's IDs, references, cookies and form tokens, plus no cookie, a removed device and an expired one. And a device added with the publishing token alone, which must never receive a copy. New routes fail the build until they're in the list.
- **A field test:** a customer with a marker in every private field, and a check that no marker reaches the portal.
- **A storage test:** export the portal's storage and confirm no name, amount or address can be found in it.
- Link used twice, used late, opened by a scanner, and pressed at the same moment on two devices.
- Forms sent from a sibling Worker's address, an `Origin` of `null`, and none at all.
- An outside attempt to break it, on a test account with made-up data. It stays marked experimental until then.

## Order of work

1. The Worker: access links, devices, keys, and an empty page. All the cross-customer tests.
2. Biscuit CRM: choosing customers, publishing invoices and quotes, removing access, the privacy notice.
3. Accepting quotes, messages and card links.

Added since: [signing contracts](contract-signing.md), and [conversations with customers and suppliers](messages.md#channels-with-customers-and-suppliers).

Also added: [ordering](online-ordering.md), for business customers you switch on.

Not planned: several people with different access for one customer, or live figures while Biscuit CRM is closed.
