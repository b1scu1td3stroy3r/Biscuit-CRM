# Courses and a members' area for customers: design

**Status, 30 December 2026: agreed, all seven decisions as suggested. Parts 1 and 2 are built: [the program](../workers/members-area/README.md) that lets people in, and [writing courses, adding people and seeing how far they've got](courses-for-customers.md). Part 3, selling them, is built and [switched off for real money](#before-real-money). Part 4, pictures, files, questions and certificates, is built too.** Facts about Cloudflare, tax and the law were checked on that date. This isn't legal or tax advice.

A business writes a course in Biscuit CRM and sells it, or gives it to customers. They read it on a private page of their own, tick off lessons and pick up where they left off. A **members' area** is the same page, with everything one person can open: courses, guides and files.

## What's there already

| Already in Biscuit CRM | What it gives this |
| :--- | :--- |
| [Staff courses](courses.md): lessons, pictures, a question to get right, quizzes, a certificate | The editor, and how lessons are kept in order |
| [Customer portal](customer-portal.md): a single-use link by email, then a cookie on that device | How people get in, with no passwords |
| [Event tickets](events.md#taking-payment): paid through the business's own Stripe, and confirmed with Biscuit CRM closed | How somebody can buy at 2am and start reading |
| [Funnels](marketing.md#funnels) and [your own website](website.md) | Where the course is advertised |

What's missing is somewhere safe to keep the lessons, and something to decide who can open them.

## Decisions

Agreed on 30 December 2026.

| # | Question | Decided |
| :--- | :--- | :--- |
| 1 | Where does it live? | **A program of its own on the business's Cloudflare account,** apart from the forms and the customer portal. See [Where it lives](#where-it-lives) |
| 2 | What can be in a lesson? | **Words, pictures, files up to 5 MB, a question, and links to video kept elsewhere.** Hosting video costs money. See [Video](#video) |
| 3 | How do people pay? | **Once, for a set time or for good.** Monthly memberships come later, if at all. See [Monthly memberships](#monthly-memberships) |
| 4 | Can they change their mind? | **Yes: 14 days, money back, whatever they've read.** It's more than the law asks, and far simpler. See [The law](#what-the-law-asks-for) |
| 5 | A forum or comments? | **No.** People can ask the business a question under a lesson, privately. That's the same answer as for [the website](website-builder.md#to-decide) |
| 6 | Who can buy? | **Adults in the same country as the business, to begin with.** See [Tax](#tax) |
| 7 | Can the business see how far each person has got? | **Yes, lesson by lesson, and the page tells people so.** Not when they read, or for how long |

## How it goes

**The business**

1. Marketing → **Courses** → **New course**, or start from one written for staff. Staff courses are never shown to customers unless somebody copies one across.
2. Write the lessons. Mark any that anyone can read for free, as a taster.
3. Set a price, or choose **Only people I add**.
4. **See it as they will**, then **Publish**. The list of changes is shown first.

**Somebody buying**

1. They read what's in it and what it costs on its own page, and press **Buy**.
2. They type their name and email, see the full price and refund terms, and tick that they want to start now.
3. They pay on Stripe's page and come back to lesson 1. **This works with Biscuit CRM closed.**
4. When Biscuit CRM is next open, it emails their confirmation, and a link for their other devices.

**Somebody added by hand** gets the link by email, as with the customer portal.

## Where it lives

| Where | For | Against |
| :--- | :--- | :--- |
| With the forms, on the relay | Nothing more to set up | The relay takes input from the whole internet, and its chat page runs a script on the same address |
| In the customer portal | People have one place to go | Someone who only bought a £10 course would be a step away from where invoices are kept. The portal is still experimental |
| **On its own** | A fault here can't reach invoices, enquiries or chats | One more thing to set up, about 15 minutes |

Nothing is hosted by Biscuit CRM. The free plan allows [5 GB of storage](https://developers.cloudflare.com/durable-objects/platform/pricing/) and 100,000 requests a day **for everything on the account**. Opening a lesson takes one or two requests, so a busy course could use up what the forms need that day. Biscuit CRM should show how close it is.

## Who can open what

This is what decides whether people get what they paid for, and only that.

- **Everyone has storage of their own,** as in the portal. It holds what they can open, until when, and which lessons they've done. There's no shared list to ask with somebody else's number.
- **The cookie says who, and nothing else.** It's `<random ID>.<secret>`. Their own storage checks the secret, then says yes or no to one course. Nothing in the address, the form or the cookie can say what they've bought.
- **One place decides.** Every lesson, picture and file goes through the same check, and there's no other way to reach them. The list of addresses is written down, and a new one fails the tests until it has an attack written for it.
- **"Not bought", "run out", "taken away" and "doesn't exist" give the same answer.**
- **Only fields the program knows are kept.** Anything else sent with a course, such as a note or a quiz answer, is dropped. When quizzes are added, they'll be marked there and the answers will never go in the page.
- **If the storage can't answer, nobody gets in.** That includes when the account's daily allowance has run out.
- **Drafts are never sent.** Only published lessons leave Biscuit CRM.

### Getting in

| When | How |
| :--- | :--- |
| Straight after paying | Pressing **Buy** gives that browser a cookie that opens nothing. Stripe then tells the program, with a signed message, that this person has paid, and the same cookie opens the course. Coming back from Stripe proves nothing by itself, because anyone can type that address |
| On another device | A single-use link by email, for 7 days, sent by Biscuit CRM when it's next open |
| Lost it | They type their email, and always get the same answer. Biscuit CRM sends a link to the address already on record, never to the one typed |

Up to 5 devices each, listed in Biscuit CRM with a button to remove one. A device stays signed in for 30 days after its last visit, and 90 at most.

### When access ends

At the end of the time they paid for, when the business takes it away, or when a refund is ticked off. It's checked each time a page is opened, so it ends then, whether or not Biscuit CRM is open.

## What's kept there

| Kept | How |
| :--- | :--- |
| Published lessons, pictures and files | As they are. Someone who controls the business's Cloudflare account can read them |
| A buyer's name and email | Locked with a key that Biscuit CRM has too, until it collects them. Then deleted |
| What each person can open, and lessons done | Under a random ID, with no name beside it |
| Card details | Never. Stripe has those |

**Unlike the portal, lessons aren't locked separately for each person.** They're the same for everyone, and nothing in them is about a customer. Biscuit CRM warns before publishing that customers' details don't belong in a lesson.

Someone's record goes 90 days after they can't open anything any more. Cloudflare can restore deleted storage for up to 30 days after that, and the privacy notice must say so.

## Video

| Way | Cost | Who can watch |
| :--- | :--- | :--- |
| Cloudflare's video service | From $5 a month for 1,000 minutes kept | Only people who've bought it |
| Cloudflare's file storage (R2) | Free up to 10 GB, but it has to be [added as a subscription](https://developers.cloudflare.com/r2/get-started/), and going over is charged | Only people who've bought it |
| **A link to an unlisted video, on YouTube for example** | Free | **Anyone who's sent the link** |

The last keeps Biscuit CRM's rule that nothing costs the business anything. The honest catch is that a buyer can pass the link on, and the editor says so beside the box. It opens in a new tab, because playing it inside the lesson would bring in the video site's scripts and cookies.

File storage would be a good addition later, for a business that chooses to pay.

## What the law asks for

- **Changing their mind.** For something digital that's bought online, the seller [mustn't supply it in the first 14 days](https://www.legislation.gov.uk/uksi/2013/3134/regulation/37) unless the buyer agrees to start, and accepts that they lose the right to cancel. The seller also has to send a confirmation. If any of that is missed, they can cancel and pay nothing.
- **Why offer 14 days anyway.** With Biscuit CRM closed, the confirmation could go late, and the business would be in the wrong without knowing. Promising the money back means nobody loses out if it does. The tick box and the confirmation are still there, because the law asks for them.
- **A course with a teacher** may count as a service rather than something digital, and [different rules](https://www.gov.uk/online-and-distance-selling-for-businesses) apply. This design is for courses people read by themselves.
- **The full price first,** with VAT in it, who's selling and how to complain.
- **People talking to each other.** The Online Safety Act covers services where users can see what other users post. [Comments on the business's own content are left out](https://www.legislation.gov.uk/ukpga/2023/50/schedule/1/paragraph/4), but a forum isn't. A private question to the business is neither.
- **Children.** Online services likely to be used by children have more duties. Until those are looked at, courses are for adults, and the page says so.
- **Certificates** say what somebody finished, and that it isn't a qualification.

**To be checked by somebody qualified before anyone sells with it:** the tick box, the confirmation and the refund wording.

## Before real money

`LIVE_SALES` in `packages/storage/src/courseSale.ts` is off. While it is, Biscuit CRM won't make a live payment page, and the members' area won't publish a course that has one. Both have to be deployed again to change it.

| Who | What to check | Where |
| :--- | :--- | :--- |
| Somebody legally qualified | The tick box, the refund promise, what's shown before paying, and the confirmation email | `agreement`, `refundWords` and `buyHtml` in `courseSale.ts`; `confirmationFor` and `sayAskedBack` in `courseMoney.ts` |
| An accountant | Counting the whole price on the day it's paid, for access that lasts a year, and how VAT is taken out of it | `cardSale` in `ticketStore.ts` |
| Somebody outside the project | Getting a course without paying | [The attacks below](#attacks-and-whats-left) |
| Anybody | A whole purchase and refund on a real phone, in Stripe's test mode, on real Cloudflare | [The guide](courses-for-customers.md#selling-a-course) |

**The 14 days run from the confirmation, not the payment.** If the confirmation goes late, or never, buyers don't lose out. That's more than the law asks.

## Tax

A course that runs by itself is a [digital service](https://www.gov.uk/hmrc-internal-manuals/vat-place-of-supply-services/vatposs13550). Sold to a person in another country, it can be [taxed there instead of here](https://www.gov.uk/guidance/the-vat-rules-if-you-supply-digital-services-to-private-consumers), and the business may have to register there. One sale could be enough.

So buyers have to say they live in the same country as the business, and Biscuit CRM points out any payment from a card issued somewhere else. Selling abroad waits until an accountant has looked at it.

Each sale goes in the books once, on the day it was paid, like a ticket. Whether a course that lasts a year should be counted all at once is another question for the accountant.

## Monthly memberships

Left out for now, for two reasons:

- From 1 January 2027 there are [new rules for subscriptions sold to people](subscriptions-for-people.md). What Biscuit CRM has now is for services only, and leaves out anything read or watched online, because that has more rules.
- They need a card charged every month, and access that stops when a payment fails, with Biscuit CRM closed. That's a different and harder thing to get right.

**For now:** sell access for a set time, such as a year, with no automatic renewal.

## Attacks, and what's left

| Attack | Defence | What's left |
| :--- | :--- | :--- |
| Opening a lesson by its address, without paying | Every address goes through the one check | A coding mistake, so it's tested as below |
| Pretending to have paid | Only Stripe's signed message counts, for the right amount and currency, once | None known |
| Paying for a cheap course and opening a dear one | The payment page belongs to one course, and the message is checked against it | None known |
| Changing the ID in a cookie | Separate storage, which has never seen that secret | None known |
| Sharing a login | 5 devices, listed and removable. A link works once | Two people sharing a laptop |
| Copying the lessons | **Nothing stops it.** Anyone who can read a page can copy it | Say so plainly, and don't pretend otherwise |
| Buying, reading it all and asking for the money back | Biscuit CRM shows how far they got | The business has promised a refund, so it pays |
| Card testing, with lots of small payments | Stripe's own checks, and a limit on new buyers from each address | Watch for it in Stripe |
| Code hidden in a lesson | All words are made safe, and pages run no scripts | None known |
| A harmful file, put in a lesson by the business | Files are only ever downloaded, and have to be what their names say | Nobody checks them for viruses |
| Opening a file by its address | It's asked for through its lesson, so it goes through the same check, and it has to be in that lesson | None known |
| Swapping a file for another | Its name is the fingerprint of what's in it, and the members' area checks | None known |
| Finding the answer to a question in the page | It's marked in the members' area, and the answer isn't sent until they've got it right | They can keep guessing |
| A made-up certificate | It says who can confirm it, and Biscuit CRM knows who's finished | Anyone can type any name, or draw their own |
| Stolen publishing token | It can change lessons and who can open them. It can't read names or emails | Changed lessons, until the token's changed. Biscuit CRM says if what's there isn't what it published |
| Flooding | Turned away early, before any work | It shares the account's daily limit with the forms |

## Building it

| Part | What | Needs |
| :--- | :--- | :--- |
| 1 | The program: getting in, who can open what, and an empty course. **All the attacks first** | A Cloudflare account |
| 2 | Writing and publishing courses, adding people by hand, and how far they've got | Part 1 |
| 3 | Selling them: Stripe, the confirmation, refunds and the books | Stripe, part 2, and the wording checked |
| 4 | Files, questions to the business, certificates, and several courses in one members' area | Part 2 |

Each is its own pull request. Part 2 is useful without selling anything: a guide for existing customers, say, or instructions after a job. All of it is marked experimental until somebody outside the project has tried to break in.

## Proving it before release

- **Every address, tried by** somebody with no cookie, with another person's, with a removed device, with access that's run out, with a different course, and with one they've had refunded.
- Coming back from Stripe without paying, a payment message with a wrong signature, one sent twice, one for a different amount, and one that arrives before the buyer does.
- A marker in every draft, quiz answer and private field: none of them reaches the program or a page.
- 50 people opening lessons at once, and how much of the day's allowance it used.
- Access ending while somebody is on the page, and with Biscuit CRM closed.
- Every page by keyboard, by screen reader and at phone width.
- Buying and starting on a real phone, in Stripe's test mode, with Biscuit CRM closed.
- A business that isn't technical sets it up with only the guide.
