# Courses for customers

Write a course or a guide, choose which customers can open it, and see how far each of them has got. It's under Marketing → **Courses**.

**Experimental.** Nobody outside the project has tried to break in yet. Until they have, don't put anything in a course that would matter if it got out. You can try [selling a course](#selling-a-course), but only with Stripe's test payments for now.

## Setting it up

You can write courses straight away. To let customers read them, you need a **members' area**: a small program on your own free Cloudflare account. Nothing goes through Biscuit CRM's own servers.

It takes someone who's comfortable with a command line about 15 minutes, following [these steps](../workers/members-area/README.md). Then open Marketing → **Courses**, and paste in its address and publishing token.

Keep the token to yourself. Anyone who has it can change your courses and who can open them. If you need help, don't paste it into a chat, a screenshot or an email.

## Writing a course

1. Press **New course**, or choose one under **Start from a staff course**. That makes a copy: changing one never changes the other. A quiz at the end doesn't come across.
2. Give it a title and add lessons. What customers will see is shown beside it as you type.
3. Leave **Each lesson opens when they've finished the one before** ticked if the order matters.
4. Press **Publish**. It lists what will change first. **Save for later** keeps it to your team.

Everyone who has the course sees the same words, so don't put a customer's details in one.

**Video** has to live somewhere else, such as an unlisted video on YouTube. Anyone who's sent that link can watch it, whether or not they have the course.

**Pictures and files.** Each lesson can have a picture and up to 5 files of up to 5 MB each, such as a PDF or a spreadsheet, and a course can have 60 in all. Say what's in each picture, for people who can't see it. Biscuit CRM checks that a file is what its name says, but not for viruses, and files keep any names or notes hidden inside them, such as who wrote a Word document.

**A question before moving on.** The lesson only counts as finished when they get it right. They can have as many goes as they like. It's marked in your members' area, so the answer isn't in the page until then.

**A certificate.** Tick **They can make a certificate at the end** and, once every lesson's done, they can type their name and print one. It says it isn't a qualification. The name is whatever they type, so if somebody shows you one, check it under **Who has it**. You can print one there too, with the name from your records.

## Questions from customers

There's a box under each lesson to ask you about it. Each question becomes a support ticket, on their record and in your customer inbox, when Biscuit CRM is next open. Answer it by email, like any other. Nobody else taking the course can see it.

## Letting someone in

Press **Who has it** on the course, choose a customer, say how long they can have it, and press **Let them in**. They're emailed a link, at the address on their record.

- The link works once, within 7 days. It signs in the device they open it on, so there's no password.
- If they're already signed in, the email just tells them there's something new.
- They can have 5 links and devices. A device is signed out 30 days after it was last used, or after 90 days.
- If they need another, press **Send another link**, or they can ask for one on the page. You'll see that request here, and the link only ever goes to the address on their record.

**Change how long** and **Take it away** work straight away, even if they have the page open. When their time runs out it stops by itself, whether or not Biscuit CRM is open.

If you change a customer's email address or delete them, their devices are signed out when Biscuit CRM is next open and connected.

## Selling a course

**Test payments only, for now.** Real ones stay switched off until a lawyer has checked the refund wording and an accountant has checked the tax ([why](customer-courses.md#before-real-money)). Biscuit CRM and the members' area both refuse Stripe's live mode until then.

People pay you directly, by card, through your own Stripe account. Biscuit CRM takes no fee.

**Set it up once:**

1. Connect Stripe's **test mode** under Finance. Its key needs **Payment Links: Write** and **Checkout Sessions: Read** ([card payments](card-payments.md)).
2. Deploy your members' area again, so it's the latest version.
3. In Stripe, still in test mode, add a webhook for the event `checkout.session.completed`. Send it to your members' area's address with `/stripe` on the end.
4. Stripe shows a signing secret for it, starting `whsec_`. In `workers/members-area`, run `npx wrangler secret put STRIPE_WEBHOOK_SECRET` and paste it there. Don't use the one for event tickets: each webhook has its own.
5. Fill in your address and email in your business details. Buyers have to see them.

**Put one on sale:** edit the course, choose **Anyone who buys it**, set a price and how long they have it, then publish. Its link is on the Courses page, to put on your website, in a post or at the end of a [funnel](marketing.md#funnels).

**When somebody buys:**

1. They see what's in it, the full price, who's selling and your refund terms. They say they're an adult in your country and want to start straight away.
2. They pay on Stripe's page and come back to lesson 1. **This works with Biscuit CRM closed.**
3. When Biscuit CRM is next open and connected, they become a customer, and get a confirmation by email with a link for another device. If this computer can't send email, it's listed for you to send. **Send it promptly:** the law asks for it, and their 14 days don't start until it goes.

Buying doesn't sign anybody up for marketing.

**Refunds:** buyers can have all their money back if they ask within 14 days of the confirmation, whatever they've read. They can ask on their page. Biscuit CRM never refunds anyone: it lists who should have their money back and opens the payment in Stripe. You refund it there, then tick it off, which closes the course for them. Money is listed when:

- they ask for it in time
- they already had the course, or it had been taken down
- a payment doesn't match any order.

**Your books:** press **Put them in the books**. Each sale counts on the day it was paid, with no name on it, and waits under Stripe Balance for the payout. Test payments never go in.

**If Stripe can't reach your members' area**, a payment won't show. **Check for sales** asks Stripe directly, on a computer with Stripe connected.

If you change the price, anyone part way through paying keeps the old one.

## How far they've got

You see which lessons each person has marked as finished. It's looked up once an hour, or when you press **Check now**. You can't see when they read something or for how long, and their page tells them what you can see.

## If something doesn't match

Biscuit CRM compares the members' area with your own records. If a course has been changed, or someone can open something you didn't give them, it says so in red with a button to put it right.

If a colleague didn't just do it, somebody else may have your token. [Change it](../workers/members-area/README.md#deploy).

## What it doesn't do

- Take real payments yet, monthly payments, or discount codes.
- Sell to people in other countries. Tax can be due there. If a card is from abroad, it says so.
- Play video in the lesson, or let people talk to each other.
- Stop copying. Anyone who can read a lesson can copy it.
- Hide lessons from whoever controls your Cloudflare account. Customers' names and email addresses are never sent there, unless they type one in to ask for a link. That's locked so only Biscuit CRM can read it.
