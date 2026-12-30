# Marketing

Tools → **Marketing & Campaigns**. This replaces the Mailchimp connector. Campaigns go out from the business's own Gmail or Outlook, so there's no subscription.

## Campaigns

- Write a subject and message with merge fields (`{{firstName|there}}`, `{{company}}` and more). Biscuit CRM adds a footer with the business name, address and an unsubscribe option.
- Choose who gets it by pipeline stage and lead source. The audience count shows who is left out and why.
- **Send me a test**, then **Send**. Biscuit CRM sends one email at a time and saves progress after each, so you can pause, close the tab and carry on later. Nobody gets a second copy.
- Sending stops before your mailbox's daily limit: about 400 a day for personal Gmail, 1,500 for Google Workspace and 5,000 for Microsoft 365. It also pauses if the provider asks it to slow down.

## Customer groups

**Groups** saves the kind of customer you want to reach. Biscuit CRM works out who's in a group each time you look, so it's never out of date.

- **Rules:** when they last bought, how much they've paid, how often and what they've bought, what they owe, a quote to answer, stage, lead source, lead score, when they were added, where they are, and what they said in their last survey. Use up to 10, and choose whether people need to match every one or any one.
- **Using one:** see who's in it, start a campaign to them, download the list, or pick it in the Customers list in the simple view.
- **Consent still applies.** Being in a group doesn't let you email someone who has unsubscribed or hasn't agreed. The campaign says who's left out and why.
- **Who gets a campaign** is fixed when you press Send. People who join the group afterwards don't get it.
- **If a group is deleted or has something wrong with it, nobody's in it.** A campaign to it goes to nobody.
- **Customers can see a campaign's lead code** in links to your forms, so don't use one that says what you think of them.

How things are counted: a purchase is an invoice you've issued, on its invoice date. One that was voided, or taken back in full with a credit note, doesn't count. "Paid" is money received, including VAT, on the day it came in. "What they bought" looks for your words in the invoice lines. Customers from before December 2026, and imported ones, have no date they were added, so they count as added long ago.

Under UK data protection law people can object to being picked out for marketing this way, as well as to the emails. If someone does, set them to **Unsubscribed** under Audience & consent.

## Website forms

**Website forms** makes an enquiry form for your website. Each one is also a page of its own, with a heading, an introduction and reasons to get in touch, so you can link to it from an advert or a social media profile.

- **Where it runs:** on your own webhook relay, a small program on your own free Cloudflare account ([set-up](../workers/webhook-relay/README.md#deploy)). You can design a form and see it before setting that up.
- **Where answers go:** they wait on your relay, encrypted, until Biscuit CRM is next open on a computer connected to it. It checks every minute. Anything not collected within 7 days is deleted.
- **What an enquiry does:** someone new becomes a lead, with the lead source you chose, so campaign results and automations pick them up. If the email, or the name and phone number, match a customer you have, nothing about them changes: the enquiry is shown against them, because anyone can type someone else's details.
- **Marketing:** add your own wording for a tick box, which starts unticked. A new person who ticks it is recorded as opted in, with that wording and the date. Someone who has unsubscribed stays unsubscribed.
- **Spam:** a hidden box catches simple bots, the page has to be opened before it can be sent, each address can send 5 in 10 minutes and each form takes 200 a day. Marking an enquiry as spam also removes the lead it made, if nobody has done anything with them.
- **Automatic emails:** if an automation emails new leads, it will email whatever address was typed. Keep **Let me check each email before it goes** on if that worries you.

There's no picture puzzle for bots, no file uploads, and no way to change the page's layout. Someone determined could still use up a form's 200 a day.

## Quizzes and calculators

**Website forms → New quiz** or **New calculator** makes a form that gives people something back: a result, or an estimate. They see it after they press the button, and it comes to you with their enquiry.

- **A quiz:** give each choice some points, then write up to six results and how many points each one starts from. People never see the points.
- **A calculator:** a starting price, a price for each one of a number they type (such as square metres), and what each choice adds in money or as a percentage. Money is added up first, then the percentages. Figures are shown to the nearest whole pound, or your own currency, and can be a range.
- **Try it** in the editor uses the same sums as the live page.
- **Anybody can work your prices out** by trying different answers, so don't put in any you'd keep to yourself.
- **Say what an estimate is.** You have to write something under it. If you sell to the public, the price has to include VAT. Biscuit CRM can't check that what you've written is fair or true.
- **On your page and in funnels:** both work. In a funnel, people see the result, then press **Carry on**.
- A quiz or calculator can't have live chat, bookings or a second version as well.

It needs the latest relay: [deploy it again](../workers/webhook-relay/README.md#deploy) first. Biscuit CRM won't publish one to an older relay, because people would answer and never be told the result.

## Trying two versions of a form

Tick **Try two versions** on a website form to find out which brings in more enquiries. Version B starts as a copy: change its heading, introduction, reasons or button, or leave out a question. Then publish.

- **Who sees what:** about half the visitors get each. There are no cookies and nothing is kept about who saw which, so someone who comes back may see the other one, and counts as another opening.
- **On your website:** only the questions and the button show there, so only those are tried. The rest is tried on the form's own page.
- **How it's going:** each form shows the openings, enquiries and rate for both. Someone who writes twice counts once, and spam doesn't count.
- **When it's sure:** Biscuit CRM waits for 100 openings of each and 20 enquiries, then only names a winner when the gap is much bigger than chance usually makes. You can look as often as you like. In simulations, two identical pages were given a winner about 3 times in 100.
- **If it's quiet:** a small gap needs thousands of openings to settle, which a small business may never get. Try a big change, such as leaving out questions, rather than a different word.
- **Ending it:** **Keep version A** or **Keep version B** shows that one to everyone. How it went stays under **Finished tests**.
- **Changing either version** starts the count again, so results never mix two different pages. A test can run for up to 190 days.

It needs your relay to be the latest version: [deploy it again](../workers/webhook-relay/README.md#deploy) first. It's for form pages, not campaign emails, booking pages or the rest of your website.

## Funnels

**Marketing → Funnels** joins pages into steps, so people see one thing at a time: an offer, one of your forms, then a page to pay or book. It runs on your webhook relay; if you have one, [deploy it again](../workers/webhook-relay/README.md#deploy) first.

- **Pages:** up to 8. Each is words and a button, or one of your live forms. The last can send people somewhere else, such as a Payment Link in your own Stripe account or your booking page.
- **Enquiries** arrive as they do from the form's own page, and become leads. The next page tells people theirs arrived.
- **Where people stop:** Biscuit CRM shows how often each page was opened and points out the one that loses the biggest share. Percentages appear after 30 openings.
- **What it brought in:** the enquiries, who's bought since, and what they've paid on their invoices. Biscuit CRM can't tell whether somebody paid on a Payment Link, only that they pressed the button.
- **Openings, not people:** there are no cookies, and nobody's followed from page to page. Someone who comes back, or reloads, counts twice, so take the percentages as a guide.
- **Adverts and posts:** use **Link for an advert or post** to give each its own link. Leads from it say which.
- **Two versions:** a form that's being tried two ways only shows version A in a funnel.
- **Taking down a form** that's in a live funnel is refused, because the funnel would stop there.

If you ask for money, say the full price, including VAT, before the button. Selling to the public online has [other rules](https://www.gov.uk/online-and-distance-selling-for-businesses) too, such as the right to cancel.

## Meeting booking

Tick **Let people book a meeting** on a website form, choose your hours and publish it. **Copy the booking link** gives you a page to link to from your website, emails or social media.

- **What they see:** the days and times still free, on [your business's clock](countries.md#time-zones). They choose one and leave their name and email. Then they get a page with the details, a file for their own calendar, and a button to cancel.
- **What you get:** an enquiry with the time on it, and someone new becomes a lead. If they cancel, it comes back as new so you notice. To cancel it yourself, use **change or cancel** on the enquiry.
- **Your calendar:** if you're signed in with Google or Microsoft, Biscuit CRM can leave out times you're busy and add bookings for you. Only the times go to your relay, never what you're doing. It keeps up while Biscuit CRM is open on the computer you set it up on: every 10 minutes for busy times, every minute for new bookings. Something you've just added to your calendar can still be booked over until then. After 7 days without an update the page stops offering times.
- **Invitations:** you can have your calendar invite them too. It goes to whatever email they typed, so it's off unless you choose it. Without it, Biscuit CRM doesn't email them.
- **Days you're closed:** bank holidays for your part of the UK are left out, and you can add other days. Publish again each year to pick up new bank holidays.
- **Limits:** each time goes once. 3 bookings a day from one email address, plus the forms' own limits.

One page is one person's time. For two people, make two forms.

## Live chat

Tick **Live chat too** on a website form, publish it, then **Copy the chat button code** and paste that line into your website, just before `</body>`. It works on most sites. One with a strict Content-Security-Policy needs your relay's address allowed for scripts and frames.

- **Being here:** Biscuit CRM has no server, so somebody has to have it open. Press **Chat: off** at the bottom left, then **I'm away** to change it to **I'm here**. Until then, the button on your website says **Send us a message** and opens your form.
- **Answering:** a chime sounds and the chat opens on whichever screen you're on. If you allow notifications, you'll see one when Biscuit CRM is behind another window. Visitors see the name you choose. Several people can be here at once, and all of them see every chat.
- **If nobody answers:** after 90 seconds the visitor is told you can reply by email instead. After 3 minutes Biscuit CRM switches you to away.
- **Dropped connections:** visitors can move around your website or lose signal without losing the chat. So can you.
- **When it ends:** it joins your enquiries with everything that was said, and someone new becomes a lead. A chat ends when either of you ends it, about 5 minutes after the visitor leaves, or after half an hour of silence.
- **Who they are:** anyone can type any name and email. If they match a customer you have, Biscuit CRM says so, but check before you share anything private.
- **Limits:** 30 chats at once, 200 messages in each, 1,000 characters a message, and 20 messages a minute from a visitor. Chats and forms share the limits on how many can be sent.

There are no files or typing signals.

### Automatic replies

Tick **Answer from your help articles first**, under **Live chat too**, and publish the form. You need at least one [help article](help-articles.md) live, and your relay [deployed again](../workers/webhook-relay/README.md#deploy).

- **Even when nobody's here:** the button on your website says **Ask us a question**, and visitors get an answer from your articles straight away.
- **It isn't AI.** It looks for matching words, so it only ever says what you've written. When one article clearly fits, it gives the answer. When several might, it offers up to three to read. It can still pick the wrong one, because it doesn't know what words mean.
- **It always says what it is:** each one is marked **Automatic reply**.
- **Passing people on:** it stops when they press **I need a person**, ask for one, complain or say something that sounds urgent, when nothing matches, and after 8 replies. If you're here, you'll hear a chime. If not, they're told you'll reply by email.
- **When you answer,** the automatic replies stop for the rest of that chat.
- **Afterwards:** if they press **That answered it**, the enquiry goes under **Dealt with**. Anyone who leaves without saying so stays in your inbox to answer. Either way, someone new becomes a lead.
- **Good titles matter most.** Use the question as a customer would ask it, such as "What are your opening hours?".

Don't rely on it for anything where a delay could hurt someone. It tells people to ring the emergency services if they use words such as "gas leak", but it can't spot every emergency.

## Automations

**Automations** does follow-ups by itself: when something happens to a customer, it works through your steps.

- **What starts it:** a customer is added, someone moves to a stage, a lead becomes hot, a quote is sent or accepted, an invoice is paid or goes overdue, a customer ticket is resolved, or someone comes into one of your groups. Or nothing does, and you choose who with **Start for…**. Only things that happen after you switch it on count, and customers imported from a file don't.
- **Steps:** wait, check (carry on only if…), email, add a task, move stage, split, finish.
- **Splits** send people two ways, depending on a check or on what they do: accept a quote or turn it down, pay an invoice, buy, or get in touch. Tick **Wait for it, up to** and they go the **yes** way as soon as it happens, or the **no** way when the time is up. Both then carry on with the steps below, unless they reach a **Finish**. You can put splits inside splits, up to 3 deep.
- **What a split goes by:** if a quote or an overdue invoice set it off, it asks about that one. Otherwise it's anything since they started. If the quote was deleted or replaced by a newer version, it stops instead of taking that for a no. It can't see whether someone opened an email, clicked a link or replied.
- **Start for…** takes a group or one customer. It shows who'll start and who's left out: anyone part-way through it, anyone who started it in the last 30 days and, unless you say otherwise, anyone part-way through another follow-up. People who can't be emailed only get the other steps.
- **Groups:** people already in a group when you switch it on aren't started, only those who come in later. If you change the group's rules, Biscuit CRM asks before starting anyone that brings in.
- **Stopping early:** tick **they buy** (they accept a quote, or you issue an invoice) or **they get in touch** (a website form, booking or chat, a ticket, or a call you've logged where you spoke). It's checked every minute while Biscuit CRM is open, and again before each email. A sale that set the automation off doesn't count.
- **Where it runs:** on the computer that switched it on, while Biscuit CRM is open there and you're signed in. Closed for the weekend? It catches up when you next open it. Automations aren't shared through team sync, so two computers can't both email the same person unless you set the same one up on both.
- **Checking emails:** each email waits for you to press Send, until you untick **Let me check each email before it goes**. When several people are waiting for the same one, **Send all** approves the lot, so read one or two first.
- **Consent:** marketing emails follow the rules below, checked again right before sending, and carry an unsubscribe line. Tick **not marketing** only for emails about something the person bought or asked for.
- **A flood:** if more than 25 things set it off at once, nobody is contacted until you decide.
- **Never twice:** if Biscuit CRM closes while an email is going, it stops and asks you to check your Sent folder. Restoring a backup switches every automation off, because the backup doesn't know what's been sent since.
- **Replies:** Biscuit CRM can't read your mailbox, so it doesn't know if someone writes back. Stop their follow-ups by hand.

## Lead scores

Everyone in Prospect, Lead, Callback or Winback is hot, warm or cold. Open the customer to see why.

**Hot** means you're about 95% sure of the sale: they've had the price, said they'll order and have no objections, and just haven't bought yet. No amount of points gets someone there. It takes one of:

- **They'll order** pressed on the customer's panel, or chosen as the next step after a call
- an accepted quote

It stops if they change their mind, turn down a quote or 30 days pass without an order.

**Warm or cold** comes from points. Everyone starts at 25, 35 is warm, and points stop at 90. These are Biscuit CRM's points. A director can change them, and add rules about your own fields: see [scoring leads your way](your-own-fields.md#scoring-leads-your-way).

| What | Points |
| :--- | ---: |
| Said they'd order over 30 days ago, but hasn't | +15 |
| Has a quote to answer | +25 |
| You spoke to them in the last 30 days | +20 |
| They rang you in the last 30 days | +15 |
| Bought before, or someone recommended you | +15 each |
| Came through your website, or met at an event | +10 |
| Added in the last week | +10 |
| Deal value recorded | +5 |
| Unsubscribed from marketing | -5 |
| Latest quote ran out | -10 |
| Three or more calls without getting through | -15 |
| Nothing for over 30 days, or over 90 | -15, or -25 |
| Turned down your latest quote | -20 |
| No email or phone number | -20 |

It's a set of rules, not a prediction, and it only knows what's in Biscuit CRM: it can't see emails you've had from them, or whether they opened yours. Scores are worked out as you look and never saved or shared.

## Surveys

**Marketing → Surveys** asks customers how it went: a score from 1 to 5 and up to six more questions, which they can skip. It needs the webhook relay; if you have one, deploy it again.

- **Who to ask:** customers with a job finished or an order sent out in the last 30 days, or anyone you pick. Nobody is asked more than once in 30 days, and people who've unsubscribed or asked not to be emailed are left out. You press **Ask**; nothing goes by itself.
- **Their link** belongs to one customer, works for 60 days and takes one set of answers. It has no name or email in it. Anyone they forward it to could answer for them. The page tells them you'll see the answers are theirs.
- **Replies** come back to Surveys and show on the customer's panel. A score of 1 or 2 is flagged for a call until someone marks it dealt with or opens a ticket.
- **Keep it to asking how it went.** Adding an offer or a promotion makes it marketing, which needs their consent.

## Reviews

**Marketing → Reviews** asks customers for a public review on Google, Trustpilot or anywhere else with a page for it. It needs no relay and no account with anybody.

- **Set it up:** press **Add a review page** and paste the link where people write one. The email's already written.
- **Who to ask:** customers with a job finished or an order sent out in the last 30 days, or anyone you pick. Nobody is asked more than once in 90 days, and people who've unsubscribed or asked not to be emailed are left out. You press **Ask**; nothing goes by itself.
- **Ask everyone.** Google doesn't allow asking only happy customers, or offering anything for a review. So the list takes no notice of what people said in a survey, and you're warned if the email looks as if it does either. It's a check for certain words, so read it yourself too.
- **What's been said:** Biscuit CRM can't read review sites. Copy a review in when you get one, and it stays on the list until you've answered it or said it doesn't need an answer. You post the answer on the site yourself.
- **The average** is of the reviews you've added, not your rating on the site.
- **Is it marketing?** It could be seen that way, because reviews promote your business. If you're unsure, only ask people who've agreed to hear from you, and always stop when someone asks.

The rules: [Google's on reviews](https://support.google.com/contributionpolicy/answer/7400114) and the [CMA's guidance on fake reviews](https://www.gov.uk/government/publications/fake-reviews-cma208).

## Partners

**Marketing → Partners** is for people you pay a share of what the customers they send go on to pay you. For a one-off thank-you to a customer, use [Referrals](competitors-and-referrals.md).

- **Their link:** each partner has one for every live website form. Somebody new who fills the form in through it is theirs. Somebody you already know never changes, because anybody can open a link. It counts the link they used to send the form, so if they look, leave and come back another way, choose the partner on the customer's panel yourself.
- **What counts:** what those customers have paid, before VAT, from the day they came, for as many months as you've agreed. Refunds come off whenever they happen. Payments cleared by a credit note, and invoices brought in from another system, don't count.
- **Each month:** once it's over, a director agrees it. After that it never changes. Late payments and refunds go in the next one. If refunds come to more than they've earned, the rest comes off next time.
- **Their statement** says how much and for how many customers, never who, because those are your customers' details.
- **Paying them:** Biscuit CRM moves no money and puts nothing in your books. When they send you an invoice, add it as a bill.
- **Stop** a partner and their link brings them nobody new. What their customers pay still counts.
- **Once you've agreed a month**, the number of months can go up but not down.
- A customer can be down to a partner or a referral, not both, so you don't pay twice.

Partners have to make it plain that they're paid for recommending you, and can't email people on your behalf who haven't agreed to it. Everybody on your team can see partners and what they're paid.

## Consent (UK PECR and GDPR)

- Personal addresses (Gmail, Hotmail and so on) only get campaigns with recorded opt-in, or the soft opt-in for existing customers.
- Company addresses can be included with **Include business addresses with no consent recorded**, because UK rules allow B2B marketing unless the person objects.
- **Audience & consent** shows and records each contact's consent, where it came from, and their lead source.
- The **unsubscribe list** blocks an address for good, even if the contact is deleted and added again. Everyone on it is checked again just before each email is sent.

## Unsubscribing

- **With the webhook relay deployed** (see workers/webhook-relay), each email carries a one-click unsubscribe link, including the header mail apps use for their own unsubscribe button. A plain link click shows a confirm button, because email scanners open links by themselves. The unsubscribe comes back to Biscuit CRM through the relay, and Biscuit CRM checks its signature before suppressing the address.
- **Without the relay**, emails ask people to reply "unsubscribe". Record those replies under Audience.

## Adverts

**Experimental.** The files it's been tested with were made to match what Google and Meta say theirs look like. Real downloads haven't been tried yet.

**Marketing → Adverts** shows what each advert campaign cost, next to the leads and customers it brought in. Biscuit CRM doesn't connect to Google or Meta and can't change your adverts: you download a file and choose it.

1. **Tag the advert's link.** On a website form, press **Link for an advert or post** and give it a name, then use that link in the advert. If the name is the campaign's own, with dashes for spaces, they match by themselves.
2. **Download the cost.** In Google Ads, open Campaigns, add the segment **Day**, and download a CSV. In Meta Ads Manager, add the breakdown **Day**, and export the table as a CSV. Don't open it in Excel first: that can change the dates.
3. **Add a file**, check what it says, and press **Add it**.
4. **Match what's left.** For each campaign, choose the link or the lead source its leads came with. A lead source suits adverts that make people ring: ask callers where they heard of you.

**What to know**

- **The same days are never counted twice.** Adding them again replaces them. If two files overlap and can't be untangled, Biscuit CRM refuses and says why.
- **VAT is left out of both sides.** Google and Meta report cost before VAT, so it's compared with what customers paid before VAT. That's why these figures are lower than under Results, which includes it.
- **Leads count from the first day the advert cost anything.** What they've paid since counts too, so a recent period will still grow.
- **Campaigns that share a link or lead source are added together**, because their leads can't be told apart.
- **What comes back isn't profit.** The work or goods cost you something too.
- **A few leads prove little.** Under ten, one sale either way changes everything, and Biscuit CRM says so.
- **Their figures won't match these.** Google and Meta count results their own way, and take credit for people who only saw an advert.
- **By day is better.** A file with one figure for a month only counts in a period that covers the whole month.
- **Another currency is refused**, not converted.
- **It doesn't go in your books.** Record the bill as you would any other.
- Files from other places work if they have a campaign column and a cost column.

## Results

- Give leads a source: a campaign's code (such as `SPRINGOFFE`) or Website, Referral, Event and so on. Do it when adding the contact or under Audience.
- **Results** follows people from opening a page, to enquiring, to a quote, to buying, to paid, over 30 days, 90 days or all time. Leads count in the period they were added, and everything they've bought since counts too, so a recent period will still grow.
- **Where they came from:** press **Link for an advert or post** on a website form, give it a name such as `van-sign`, and use that link. In campaign emails, links to your own form and booking pages say which campaign they're from by themselves, and an enquiry through one becomes a lead for that campaign. They never say who the email went to. A link from another website shows as that website, if the visitor's browser says so. Many don't.
- **Openings, not people:** your relay adds one to a daily total each time a form or booking page is opened. There are no cookies, IDs or addresses, so someone who comes back counts twice. A form inside your website counts each time that page is opened. The chat button isn't counted, though its enquiries are. Totals are kept for 190 days, up to 5,000 openings a form a day.
- **Percentages** appear after 30 openings.
- **Only your form and booking pages:** Biscuit CRM doesn't count the rest of your website, and doesn't track who opens an email.
- **By campaign** traces each one from emailed, to leads, to customers, to invoiced and paid, with the return per £1 when you enter what it cost. Credit notes don't count as paid.
- Invoices made from a deal carry its lead source, so revenue is attributed even when the customer pays later.

## Sales forecast

**Quotes → Sales forecast** adds up sales still to come this month and the next two, before VAT. It gives three figures, each including the one before:

| Figure | What's in it |
| --- | --- |
| Agreed | Accepted quotes, jobs and orders not invoiced yet, draft invoices, and repeat invoices due |
| Likely | Agreed, plus people who've said they'll order at 95%, plus open quotes at the rate your own quotes are accepted |
| At most | All of it, if every open quote is accepted |

- **Your own rate, or none.** The rate comes from quotes sent in the last year. One that ran out without an answer counts as a no. Until ten have been answered there's no likely figure for a month with open quotes in it, because a guess would look as sure as a real one. Biscuit CRM also shows how far out the rate could be.
- **When.** Open quotes go in the month they'd usually be accepted, going by how long past customers took, or the month they run out until ten have been accepted. Everything else goes by its own date, and anything overdue is in this month.
- **Once each.** A sale is counted from its quote, job, order or draft, whichever it has got to, and moves to **Already invoiced** when it's issued.
- **Not counted.** Leads with a value but no quote, orders paid for up front, and visits after the next one on a repeating job.
- **Who sees it.** Someone who can open Quotes but not Finance sees quotes and people who've said yes, without the business's jobs, orders or invoices.

It's an estimate from what's recorded, so it can't see a sale nobody has quoted for.
