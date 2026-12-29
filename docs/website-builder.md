# A website for your business: design

**Status, 28 December 2026: agreed, all eight decisions as suggested, and all five parts are built: see [Your own website](website.md) and [Events](events.md). An event's page is on the relay, not in the website's files, so the two can't disagree.**

Make a proper website in Biscuit CRM: a home page, ordinary pages with a menu and pictures, news, and events people can book. It becomes plain files that you own and put on your own hosting. Nothing is hosted by Biscuit CRM, and it's free apart from your own web address.

## Where things stand

- Biscuit CRM can already make single pages: enquiry forms, meeting booking, help articles, vacancies, surveys and customer pages. There's no home page, menu or pictures to join them up.
- Those pages run on your relay, on your own free Cloudflare account. That allows 100,000 requests a day, **shared by everything on the account**. A busy website there could stop your forms and customer portal for the day.
- Cloudflare serves plain files [free, with no limit on visits](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/). So the website should be plain files, kept apart from the relay.

## To decide

| # | Question | Suggested |
| :--- | :--- | :--- |
| 1 | What does Biscuit CRM make? | **Plain files, with no code running in them.** They work on almost any host, and there's nothing to keep updated or break into |
| 2 | How do they get online? | **First, download the site and upload it yourself.** Then an **Update my website** button, once it's been tried on a real account. See [Getting it online](#getting-it-online) |
| 3 | How much can people change the look? | **Choose a style, colours, a font and a logo, and build pages from ready-made blocks.** No dragging things anywhere, and no pasting in code. It's harder to make a mess, and it always works on a phone |
| 4 | Counting visitors? | **None from Biscuit CRM, and no cookies.** So it needs no cookie banner. Your forms still say where enquiries came from |
| 5 | Who can publish? | **The MD, and anyone they choose.** Others can write drafts |
| 6 | Tickets for events | **Free places first. Paid tickets after that,** through your own Stripe. See [Events](#events-and-tickets) |
| 7 | A forum? | **No.** Someone has to watch it every day, and the Online Safety Act can apply |
| 8 | A public shop with a basket? | **Not in this.** It needs a design of its own. A page can show what you sell, with a link to pay or ask |

## How it goes

1. Marketing → **Website** → choose what kind of business it is. You get a draft with Home, What we do, About and Contact, filled in from your business details.
2. Change the words, add pictures, and put pages in the menu. A preview shows it at phone and computer width.
3. Press **Check it**. Biscuit CRM lists what's missing: a page with no title, a picture with no description, a link that goes nowhere, or details the law asks for.
4. Publish it. Biscuit CRM shows which pages have changed since last time, and you say yes.

**Blocks:** heading and words, picture, a few pictures together, services with prices, opening hours, questions and answers, what customers said, a button, the enquiry form, booking, latest news, coming events, and a map link.

**Joined up with the rest of Biscuit CRM:** the form, booking, help and vacancy pages you already have can go in the menu. They keep working as they do now, on your relay.

**News:** a title, a date, a picture and words. There's a page for each and a feed. A post written for social media can start as one, and the other way round.

## Getting it online

### First: upload it yourself

**Download my website** gives one ZIP file. Cloudflare Pages [takes a ZIP or folder](https://developers.cloudflare.com/pages/get-started/direct-upload/) by dragging it onto a page, up to 1,000 files of 25 MB each. Biscuit CRM will stop at 900. Most paid hosts take the same files.

Every change means doing it again. That's fine for a site that rarely changes, and a nuisance for news.

Free hosting to avoid: GitHub Pages [doesn't allow online businesses](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), and Vercel's free plan is [for non-commercial use](https://vercel.com/docs/limits/fair-use-guidelines).

### Then: one button

The danger is the key. One that can change everything on a Cloudflare account could rewrite the customer portal, and read what customers type there. **So Biscuit CRM must never hold a key like that.**

Since September 2026, Cloudflare can make a key that [works on one site only](https://developers.cloudflare.com/changelog/post/2026-09-15-granular-worker-permissions/), on free accounts too. The suggestion is:

- The website is its own Worker, separate from the relay and the portal.
- A small publishing address on it keeps that one-site key, as a secret on Cloudflare. **Biscuit CRM never has it.** Biscuit CRM has only a publishing password, which can send a new version of the website and nothing else.
- Everything else on it is plain files, so visitors never run any code.

If the publishing password is stolen, someone can change your website. They can't reach your customers, forms or portal. You change the password and publish again.

### What was tried

A small site in Cloudflare's own local test server, on 27 December 2026. It wasn't on a real account.

| Tried | What happened |
| :--- | :--- |
| Opening pages, a missing page, and an old address that moved | Right each time, and **none of them ran the code**. A flood of wrong addresses shouldn't use up the daily allowance |
| Security settings from a plain file | Sent with every page, including "not found" |
| The publishing address | The only one that ran the code |

**On a real account,** on 28 December 2026: a one-site key sent files and put them live in about 9 seconds, and only the changed file the second time. It was refused every other Worker, making a new one, and the storage. A web page can't call Cloudflare directly, so the update goes through the website's own Worker, as planned.

An address on `pages.dev` can't move to the button's kind of site. With your own web address, nobody would notice the change.

## Your own web address

- Buying one costs money every year. It's the only thing here that does.
- `www.yourbusiness.co.uk` can point at Cloudflare Pages from wherever you bought it.
- `yourbusiness.co.uk` without the `www`, or the one-button way, means moving the address's settings to Cloudflare. **That can stop your email if a record is missed.** The guide will say to write them all down first, and check email straight after.

## Events and tickets

An event has a name, date, place, description, price and number of places.

- **On the website:** a page for each, and a list. A plain page can't count, so it never says how many places are left.
- **Booking a place** is on your relay, which can count. Each booking takes a place there and then, so two people can't have the last one. When it's full, it offers a waiting list.
- **In Biscuit CRM:** who's coming, a list to tick off at the door, and an email if it's changed or cancelled. You press send.
- **Paid tickets:** the place is held for 30 minutes while they pay through your own Stripe. If they pay after that and it's full, Biscuit CRM tells you to refund them. It never refunds by itself.
- **Before paying** they see the full price, who's selling, and what happens if it's cancelled. Tickets for a set date often can't be cancelled by the buyer, and the page has to say so. The exact rules get checked when this part is built.

An event that has passed stays on the site until you next publish. Biscuit CRM reminds you.

## What the law asks for

Checked on 27 December 2026. This isn't legal advice.

- **A limited company** must show its registered name, number, where it's registered and its registered office on its website.
- **Anyone selling or advertising services online** needs their name, an address, an email address, and a VAT number if they have one. A sole trader using a business name has to give their own name too. [Guidance for business websites](https://www.nibusinessinfo.co.uk/content/business-websites-legal-requirements).
- Prices should say whether VAT is included.

Biscuit CRM puts these at the foot of every page from your business details, and won't publish until they're filled in. If a sole trader works from home, that can mean **showing a home address**, so Biscuit CRM says so before it publishes, rather than after.

- **Privacy page:** a draft that lists what your forms and booking really collect. You finish it.
- **Cookies:** the plain pages set none and store nothing on a visitor's device, so the [rules on them](https://ico.org.uk/for-organisations/guide-to-pecr/cookies-and-similar-technologies/) aren't triggered. The chat button does use code, so it stays off unless you add it, and Biscuit CRM says what changes.

## Keeping private things private

A website is public, and may be copied for ever. So:

- **Only what's typed into a page or picked for it goes out.** Nothing appears because it's in Biscuit CRM. Customers, stock numbers and costs can't be picked at all.
- What a customer said needs a tick to say they agreed, and their name is how they want it.
- Pictures are drawn again, so where and when they were taken is gone. Biscuit CRM asks if anyone in them has agreed.
- Drafts aren't in the files, even hidden.
- Before publishing, you see the list of changed pages.

## Attacks, and what's left

| Attack | Defence | What's left |
| :--- | :--- | :--- |
| Code hidden in a page, by a colleague or pasted in | All words are made safe, there's no box for code, and the site tells browsers to run none | Each page says so itself, so it works on any host. A few of the other safety settings depend on the host |
| The publishing password is stolen | It can only replace this website's files, never its code or safety settings, and it's too long to guess. Pages can't run code or send forms, whoever puts them up | They could put up a false page that links somewhere bad. Biscuit CRM says if the site isn't what it last published, but someone careful could hide that |
| Someone in the team publishes something they shouldn't | Only people the MD chose, and it's recorded | Biscuit CRM's roles tidy screens. Anyone with the publishing password on their computer could use it |
| Flooding the publishing address | It refuses early, before doing any work | It shares the daily allowance, so a big flood could still stop your forms that day. Turning the address off fixes it |
| Your web address runs out | Biscuit CRM reminds you, if you give it the date | Somebody else can buy it. That's the worst one here |

## Building it

| Part | What | Needs |
| :--- | :--- | :--- |
| 1 | Pages, menu, styles, pictures, the check, preview, and the ZIP | Nothing |
| 2 | News, and links to your forms, booking, help and vacancies | Your relay, for those |
| 3 | The **Update my website** button | Your own free Cloudflare account |
| 4 | Events with free places | Your relay |
| 5 | Paid tickets | Stripe, and part 4 |

Each is its own pull request, and useful without the next.

## Proving it before release

- A marker in every customer, stock item, draft and note: none of them is in the ZIP.
- Code typed into every box comes out as words.
- Every page checked for headings, contrast, picture descriptions and use by keyboard, and at phone width.
- Every link in the ZIP goes somewhere.
- The same site twice gives the same files, so "what's changed" can be trusted.
- 50 people booking the last place at once: one gets it.
- The ZIP put on Cloudflare Pages and on one ordinary paid host.
- The button on a real account, then the publishing password used to try to reach the portal and the relay.
- Someone who isn't technical makes a site and puts it online, with only the guide.
