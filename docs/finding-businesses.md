# Finding businesses

**Marketing → Find businesses.** Two free ways to find people worth contacting:

| | Places near you | Registered companies |
| :--- | :--- | :--- |
| From | OpenStreetMap, a map volunteers make | The public register at Companies House |
| Sole traders | Yes | No |
| Phone, email, website | Often | Never |
| Address | Where they really are | Where they're registered, often an accountant's |
| Complete? | No. Good for shops, cafés and offices, patchy for trades run from home | Every limited company |

## Places near you

1. Type what they do, such as café, garage or solicitor. Up to 6 kinds.
2. Give a town or the start of a postcode, such as WA1, and how far: 1, 2, 5 or 10 miles. If several towns share the name, it asks which. In Northern Ireland, use a postcode.
3. Tick the ones worth contacting, then **Add as prospects** or **Download**.

It starts by showing only those with a phone number, email or website, and leaves out big chains. Untick or tick the boxes to see the rest. The easiest to reach come first, up to 300 at a time.

A business is marked as a customer already if its phone, email or website matches, or its name does and it isn't clearly somewhere else.

**The map doesn't say whether someone's a sole trader or a company.** Treat them as a sole trader until you've checked: open them and look them up at Companies House.

## Filling in a phone number or email

A customer with no phone or no email has **Fill in from their website**. Open the firm's contact page, copy it, and paste it in. Biscuit CRM picks out UK phone numbers and email addresses for you to choose from. It never visits the website itself, and never replaces a detail you already have.

## Registered companies

Searches the public register at Companies House by what a company does and where it is.

1. Type what they do. Everyday words work: plumber, café, accountant. Choose up to 10 trades.
2. Add a place if you want one, and how long they've been going.
3. Tick the ones worth contacting, then **Add as prospects**, or **Download** a list for a mail merge.

Only companies trading normally are shown. It shows 100 at a time and up to 1,000 for one search, so use a smaller place for more.

## What you get, and what you don't

| On the register | Not on it |
| :--- | :--- |
| Name, number, registered address, trades, the day it was set up | Phone numbers, emails, websites, how many staff, who to ask for |
| Limited companies, LLPs and similar | Sole traders and most partnerships |

- **The address is the registered one.** It's often an accountant's, or somebody's home, so a search by place can miss a firm that works there and find one that doesn't.
- **Companies choose their own trades** when they file, and some choose badly.
- **Look for their website** opens a web search for the name and town in a new tab.
- Directors' names aren't brought in. The **Register** link shows what's public.

## Once they're added

- They go in as **Prospects**, with **Companies House** as where they came from. You look after them, unless you tick the box to give them out by your territories and lead rules.
- They don't count as new leads waiting for a reply, because nobody has asked you anything.
- A company that's a customer already is marked, and can't be added twice. It's matched by company number, or by name if the customer has no number.
- This isn't a credit check. Before you give one credit, open them and press **Check at Companies House**.

## Before you contact them

- **Ringing:** check the number against the [TPS and CTPS](https://www.tpsonline.org.uk). [Call campaigns](telephony.md) ask who checked.
- **Emailing:** a limited company or LLP can be emailed without asking first, if you say who you are and how to stop. Sole traders and ordinary partnerships count as people, so they have to agree. See the [ICO's guidance](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing/).
- **A sole trader's name and number, or a named person's,** are personal data. Tell them where you found them when you first get in touch, and stop if they ask.

This is a summary, not legal advice.

## For whoever runs Biscuit CRM

It uses the same `COMPANIES_HOUSE_API_KEY` as company checks. Companies House allows 600 requests in five minutes for each key, shared by everyone using that copy of Biscuit CRM, and each address is limited to 60 a minute. What's searched for passes through Biscuit CRM's server and isn't stored; the host's ordinary request logs can include it.

Places near you needs no key. Town names and postcodes go to [postcodes.io](https://postcodes.io), and the search goes to the map server at [Private.coffee](https://overpass.private.coffee), which allows commercial use and asks big users to get in touch. It's run by volunteers on donations, so it can be slow or down. If it's busy, Biscuit CRM asks [Christian Dresel's server](https://ovp.dresel.systems) instead. That one allows commercial use too, and its map is about a day older. If both are busy, Biscuit CRM waits as long as they ask and tries again, for up to two minutes. You can stop it. A small search asks for less of its time and memory, which makes it likelier to get in. Biscuit CRM asks it four things at once at most. To use another Overpass server, set `OVERPASS_URL`. Don't point it at overpass-api.de, whose rules don't allow apps.

What's on the map is © OpenStreetMap contributors, under the [Open Database Licence](https://www.openstreetmap.org/copyright). Keep the credit on a list you pass on. If you publish a large part of it as a database of your own, it has to be under the same licence. Place names contain OS data © Crown copyright and database right.

The trades are Companies House's [own list](https://github.com/companieshouse/api-enumerations). The code is in `packages/storage/src/companyFinder.ts` and `placesFinder.ts`.
