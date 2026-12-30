# Set-ups to reuse

**More → Set-ups to reuse.** For anyone who sets up Biscuit CRM for several businesses, such as an agency or a bookkeeper. Get one right, save it as a file, and start the next one from it with that business's name and colour.

**Experimental.** It's been tested in Chrome with made-up businesses, and nobody has used it for a real client yet.

## Save one

1. Open the company you've set up. [Your companies](several-companies.md) shows which is open.
2. Go to **More → Set-ups to reuse → Save this one**, and give it a name.
3. Untick anything you don't want. Some things need others: a funnel brings its forms.
4. Press **See what's in it**. Biscuit CRM lists any email addresses, phone numbers, links and customers' names, people and companies, it finds in the writing. Change those first if they shouldn't go to another business.
5. Press **Save the file**.

It can't spot everything, so read your templates before you share the file. Anyone who has it can read it.

## Use one

1. Add or open the next company. On the client's own computer, that's just their Biscuit CRM.
2. Go to **More → Set-ups to reuse → Use one here**, and choose the file.
3. Give the business's name, colour and privacy notice. Its name goes wherever the first one's was.
4. Press **Add it to …**, then read the list of things to check.

Nothing goes on the web, nothing's sent, and automations arrive switched off. You publish each thing when it's ready.

It only adds. If the company already has a website, a help page or its own quote rules, those stay, and Biscuit CRM tells you what it left out.

## What goes in

| Goes in | Stays behind |
|---|---|
| Your own fields, fields that work themselves out, pipelines, sales steps, lead scoring, ticket targets, quote rules | Site names, areas, who gets which lead, competitors, loyalty and referral rewards |
| Customer groups' rules | Who's in them, and every customer |
| Message templates, and the team's quick actions | Your own quick actions, and what's in the lists |
| Automations' steps | Who's part-way through |
| Website forms, booking pages, funnels and surveys | Their web addresses, answers, visits, where you meet, days off, version tests and a calculator's prices |
| Help articles | |
| Courses, with their questions and files | Prices, payment pages, and who can open them |
| A website's pages and look | Prices, opening hours, the address, news, the logo, and what customers said |
| Pictures, if you tick them | |

Staff, money, bank details, tax numbers, passwords and keys never go in. Training, the handbook, boards, contracts and phone settings don't yet.

**What customers said stays behind on purpose.** One business's reviews on another's website would be fake reviews.

**Links to pay or book somewhere else are left blank.** Otherwise the next business's customers could pay the first one. Biscuit CRM won't publish the page until you've filled them in.

**Pictures are off to start with.** Tick them only if they're yours to reuse and anybody in them has agreed.

## What it isn't

- **It's a copy, not a link.** Changing the first company later doesn't change the others.
- **It doesn't hide Biscuit CRM's name** inside the app. The pages customers see show the business's own name and colour.
- **You don't get a way into your clients' Biscuit CRM.** If they run it themselves, their records are on their computers.
- **Amounts aren't converted** if the two companies keep their books in different currencies. You're told to check them.

## How it works

`packages/storage/src/setupFile.ts` names every field that's kept. Saving and opening both go through it, so a field added to Biscuit CRM later stays out until somebody adds it there. A file can come from anyone, so it's treated as untrusted: anything it doesn't know is dropped, an automation it can't read in full is left out whole, and course files have to match their fingerprints.

`setupStore.ts` gives everything a new ID and adds it in one go, or not at all. Tests are in `tests/setups.test.ts` and `e2e/setups.spec.ts`.
