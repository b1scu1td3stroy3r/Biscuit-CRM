# Finding companies

**Marketing → Find companies.** Searches the public register at Companies House by what a company does and where it is, so you can build a list of firms worth contacting. It's free.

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
- **A named person's email or number** is personal data, whoever they work for.

This is a summary, not legal advice.

## For whoever runs Biscuit

It uses the same `COMPANIES_HOUSE_API_KEY` as company checks. Companies House allows 600 requests in five minutes for each key, shared by everyone using that copy of Biscuit, and each address is limited to 60 a minute. What's searched for passes through Biscuit's server and isn't stored; the host's ordinary request logs can include it.

The trades are Companies House's [own list](https://github.com/companieshouse/api-enumerations). The code is in `packages/storage/src/companyFinder.ts`.
