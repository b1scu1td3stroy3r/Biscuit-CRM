# Events people can book

Marketing → **Events**. For open days, classes and talks with a set number of free places. People book on a page of your own, and you see who's coming.

It needs your [relay](../workers/webhook-relay/README.md#deploy) at its latest version. If you set yours up before 28 December 2026, **deploy it again**.

## Set one up

1. **New event.** Say what it is, when, where, and how many places there are. Times are UK time.
2. Choose the most places one person can book, and when booking stops.
3. **Save and put it on the web**, then share its link. **Coming events** on [your website](website.md) lists it too.

If you change the day, time or place, everyone's page changes, but **nobody is told by itself**. Write to them.

You can't set fewer places than are booked already.

## Bookings

- Each person gets a page of their own, with a calendar file and a button to cancel. Tell them to keep its address, or send it with **Write to people**.
- Your relay counts the places, so the last one can't go twice.
- Biscuit copies the list every minute while it's open. **Check for bookings** does it now.
- Someone who rings can be added by hand. The relay checks there's room.

People who book aren't added to your customers, and booking doesn't mean they've agreed to marketing.

## When it's full

With a waiting list, people can ask for a place. **You decide who gets one:** press **Give them the place**, then tell them. While anyone's waiting, new people join the back of the list, even if a place is free.

## On the day

Tick people off as they arrive. It works with no signal, and a colleague's Biscuit gets the ticks through team sync. Or print the list.

## Writing to people

Choose who, and start from a message: booked in, a reminder, a change, or cancelled. You see one before you send. Everyone gets their own email from your own mailbox, with their own link, and nobody gets the same message twice.

Anyone with no email address is named, so you can ring them.

## Cancelling

**Cancel the event** changes its page and everyone's own page straight away. It can't be undone. Then write to people, because they may not look.

## Names, and how long they're kept

- On your relay, names and answers are locked. How many places each booking has isn't. It's all deleted 30 days after the event.
- In Biscuit, the guest list is deleted 1, 3, 6 or 12 months after, whichever you choose. How many booked and came is kept.
- Your team can see the list through team sync.
- People may tell you about their health or access needs under **Anything we should know?** Treat that with care, and don't copy it anywhere else.

## Limits

- 50 events on the web at once, 1,000 places each, 10 places for one booking, and 200 waiting.
- 5 bookings in 10 minutes from one internet connection. People sharing Wi-Fi may have to wait. 3 a day from one email address for each event.
- Event pages use your relay's daily allowance, which your forms and customer portal share. A very popular event could use it up.
- Free places only. There are no tickets to pay for yet, and no automatic emails.
- Results doesn't count visits to event pages.
