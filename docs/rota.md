# Rota

Employee Hub → **Rota**: who's working when, a week at a time.

## Writing one

Team leaders and above write it for the people they manage. Directors and the MD write it for everyone.

- Press **+** on someone's day to add a shift, with its times, break and where or what it is. A shift that ends before it starts runs into the next day.
- **Nobody yet** holds shifts that still need someone.
- **Copy the week before** adds last week's shifts to this one as drafts. It leaves out anyone who has left, is on leave, or is already working then, and says who. Copying twice adds nothing.
- **Publish** when you're happy. Drafts stay on your computer until then. After that, changes reach the team by themselves the next time team sync runs.
- **Print** makes a page for the wall, with published shifts only.

Everyone sees the published rota, and their own next shifts at the top. Biscuit CRM doesn't email or text anyone when it changes.

## What it checks

Biscuit CRM won't put one person in two places at once. Everything else is a warning you can go past, because there are exceptions it can't know about:

- They're on leave, or have asked for it.
- More than 6 hours' work with less than a 20-minute break.
- Less than 11 hours between finishing one day and starting the next. Two shifts on the same day are fine.
- No 24 hours clear in the week. Two days off in a fortnight can be allowed instead.
- More than 48 hours in the week. The limit is an average, normally over 17 weeks, and people can choose to opt out.

These are the usual limits for people over 18, checked against GOV.UK on 27 December 2026: [rest breaks](https://www.gov.uk/rest-breaks-work) and [weekly hours](https://www.gov.uk/maximum-weekly-working-hours). Biscuit CRM doesn't know anyone's age. Under-18s have stricter limits, including 8 hours a day and 40 a week. It isn't legal advice.

Hours are worked out on [your business's clock](countries.md#time-zones), so a night when the clocks change comes out an hour longer or shorter.

## Who can see it

Published shifts are shared in your team's space: the name, times, break, and where or what. Anyone who can open the space can read them, so don't put anything private in a shift's note.

## Swapping shifts

Under **Your next shifts**, press **Ask to swap a shift** and choose anybody, or one person. A colleague can just do it, or give one of theirs in return. Whoever writes both people's rota then agrees it, after seeing the same warnings as above.

- **The rota doesn't change until it's agreed.** Either of them can change their mind before that.
- If either shift changes after they've said yes, it can't be agreed. They have to ask again.
- Nobody agrees a swap they're part of, unless there's nobody else who could.
- The reason is optional, and your team can read it, so don't put anything private in it.
- Nobody's emailed. It shows on the Rota tab, once team sync has run.

## Clocking in

Employee Hub → **Clock in**. Press it when you start, for a break, and when you finish.

- **Forgot?** After 16 hours Biscuit CRM asks when you really finished. It never guesses.
- **Mistakes:** change the times, or add ones that were never clocked, with a reason. What it said before is kept, with who changed it.
- **Managers** see everybody's week against the rota, put things right, and press **Check**. After that only a manager can change it, and it has to be checked again. Nobody checks their own hours, unless there's nobody else who could.
- **For payroll** downloads the week, including anything that hasn't been checked, which it says. Biscuit CRM doesn't work out pay.

It says how far from the rota somebody started or finished once it's more than 5 minutes. It doesn't score anybody.

**Good to know**

- It keeps times and nothing else: no location, no pictures. It can't tell where somebody was, or that it was them who pressed it.
- Times come from that computer's own clock. If the clock's wrong, so are they.
- Breaks are taken off the hours. Add them back in payroll if you pay for them.
- Clocked times are shared with your team, like the rota. Tell people before you start using it, and say what it's for.

The rules are in `clock.ts` and `shiftSwaps.ts` in `packages/storage/src` (db v74).

**Not yet:** one shared screen for everybody to clock in on, people saying when they're free, wages worked out from the rota, or a check of the 48-hour average over 17 weeks.
