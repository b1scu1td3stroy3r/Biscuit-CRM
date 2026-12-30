# Courses for customers

Write a course or a guide, choose which customers can open it, and see how far each of them has got. It's under Marketing → **Courses**.

**Experimental.** Nobody outside the project has tried to break in yet. Until they have, don't put anything in a course that would matter if it got out. You can't charge for a course here yet.

## Setting it up

You can write courses straight away. To let customers read them, you need a **members' area**: a small program on your own free Cloudflare account. Nothing goes through Biscuit CRM's own servers.

It takes someone who's comfortable with a command line about 15 minutes, following [these steps](../workers/members-area/README.md). Then open Marketing → **Courses**, and paste in its address and publishing token.

Keep the token to yourself. Anyone who has it can change your courses and who can open them. If you need help, don't paste it into a chat, a screenshot or an email.

## Writing a course

1. Press **New course**, or choose one under **Start from a staff course**. That makes a copy of the words: pictures and questions don't come across, and changing one never changes the other.
2. Give it a title and add lessons. What customers will see is shown beside it as you type.
3. Leave **Each lesson opens when they've finished the one before** ticked if the order matters.
4. Press **Publish**. It lists what will change first. **Save for later** keeps it to your team.

Everyone who has the course sees the same words, so don't put a customer's details in one.

**Video** has to live somewhere else, such as an unlisted video on YouTube. Anyone who's sent that link can watch it, whether or not they have the course.

## Letting someone in

Press **Who has it** on the course, choose a customer, say how long they can have it, and press **Let them in**. They're emailed a link, at the address on their record.

- The link works once, within 7 days. It signs in the device they open it on, so there's no password.
- If they're already signed in, the email just tells them there's something new.
- They can have 5 links and devices. A device is signed out 30 days after it was last used, or after 90 days.
- If they need another, press **Send another link**, or they can ask for one on the page. You'll see that request here, and the link only ever goes to the address on their record.

**Change how long** and **Take it away** work straight away, even if they have the page open. When their time runs out it stops by itself, whether or not Biscuit CRM is open.

If you change a customer's email address or delete them, their devices are signed out when Biscuit CRM is next open and connected.

## How far they've got

You see which lessons each person has marked as finished. It's looked up once an hour, or when you press **Check now**. You can't see when they read something or for how long, and their page tells them what you can see.

## If something doesn't match

Biscuit CRM compares the members' area with your own records. If a course has been changed, or someone can open something you didn't give them, it says so in red with a button to put it right.

If a colleague didn't just do it, somebody else may have your token. [Change it](../workers/members-area/README.md#deploy).

## What it doesn't do

- Take payment. That's [the next part](customer-courses.md#building-it).
- Pictures and files in lessons, questions or certificates. Those come later.
- Stop copying. Anyone who can read a lesson can copy it.
- Hide lessons from whoever controls your Cloudflare account. Customers' names and email addresses are never sent there, unless they type one in to ask for a link. That's locked so only Biscuit CRM can read it.
