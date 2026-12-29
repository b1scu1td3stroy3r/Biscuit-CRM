# Sharing out new leads

Decide who gets a new lead by what it's about or worth, how soon they should reply, and what happens if they don't. It's off until a director or the MD sets it up in **Management → Business set-up → Sharing out new leads**. With team sync on, everyone gets the same rules.

## Who gets a lead

For leads from your website and imports, Biscuit CRM looks in this order:

1. **Lead rules**, from the top. A rule can look for words in what they asked, a value, or both. It names the people who get them, and can include anyone with a skill from the Skills list.
2. **[Territories](territories.md)**, by area.
3. **Who gets everyone else.**

If some of a rule's people also cover the lead's area, it goes to one of them.

When several people could have it, you choose: whoever has the **fewest open leads**, or **each in turn**. Anyone on approved leave or marked as on leave is passed over. If everybody in a rule is off, the next step is tried. If everybody at every step is off, it goes to someone anyway, so it isn't left with nobody.

Customers you add by hand stay with you, and an enquiry from an existing customer never changes who looks after them.

## Replying in time

Set a number of working hours. It uses the hours in your [ticket targets](ticket-targets.md), or Monday to Friday, 9 to 5, and skips bank holidays.

**Quotes → New leads** then shows who's waiting for a first reply, when it's due, and how quickly leads from the last 30 days were answered. Managers see everyone's. Other people see their own, and leads nobody has.

These count as a reply:

- a call from you, even if nobody answered, or one of theirs where you spoke
- an email sent from their record in Biscuit CRM
- an answer in the Customer inbox or live chat
- a quote sent to them

Automated emails don't count. Emails sent from outside Biscuit CRM can't be seen: note the reply in the Customer inbox, or mark the enquiry as dealt with.

## Passing leads on

Two switches, both off to start with:

- **Whoever has it is off** today, and nobody has replied.
- **They're in, but haven't replied in time.**

Biscuit CRM gives the lead to somebody else under the same rules, and notes it in the audit log. The new person gets the full time to reply. The lead's own clock keeps running from when it came in, so the figures show how long the customer really waited.

It won't move a lead if:

- somebody has replied
- a person has chosen who has it
- it was imported, because there's no telling who's been in touch
- everyone who could have it has had it already

One computer does this, about every five minutes while Biscuit CRM is open on it. It's the one it was switched on from, and you can change it. If it's off, nothing is passed on.

## Limits

- Website leads have no value when they arrive, so a rule with a value only fits imports that include one.
- People are matched by the name on the roster. If someone's name changes, tick them again.
- Nobody is sent an alert when they're given a lead. It shows in **New leads** and on their customer list.
