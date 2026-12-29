# People, management, quotes and the whiteboard

## Positions and levels

Every person on the roster has a position (Org Roster → Position): Staff, Team Leader, Assistant Manager, Manager or Director. It decides their XP ladder and what management tools they see.

| Ladder | Who | Levels | XP to reach each level |
| --- | --- | --- | --- |
| Staff | Staff | 10 | 0, 100, 250, 450, 700, 1000, 1350, 1750, 2200, 2700 |
| Leads | Team leaders and assistant managers | 5 | 0, 300, 750, 1350, 2100 |
| Managers | Managers | 5 | 0, 400, 1000, 1800, 2800 |
| Directors | Directors | 5 | 0, 500, 1250, 2250, 3500 |

A promotion to a different ladder starts it at level 1 and goes on the ticker. Lifetime XP is kept.

### Where XP comes from

Only real work, training and awards. Each piece of work pays once.

| Source | XP | Who gets it |
| --- | --- | --- |
| Deal won (moved to Customer Service) | 100 | Whoever moved it |
| Invoice paid in full | 40 | The customer's account owner, if set |
| Task done on the project board | 15 | The assignee (or whoever finished it) |
| Ticket resolved (IT or customer services) | 15 | Whoever resolved it |
| Order dispatched | 15 | Whoever dispatched it |
| Training completed | set per module (0–200) | The learner, once per renewal |
| Award | up to 50 / 100 / 200 | From a team leader / manager / director, to someone in their team, with a reason |

Posting on the ticker, reacting, sticky notes, phone calls and moving a deal between stages earn nothing.

## The ticker

Announcements, wins, level-ups and promotions from the last 14 days. Biscuit CRM posts wins, level-ups and promotions itself. Team leaders and assistant managers can announce to their team, managers also to their department, directors to the whole company. Announcements can be pinned to the front for a day, a week or 30 days.

## Training (Employee Hub → Training)

For courses made of several lessons, and the ready-made ones, see [Courses for staff](courses.md).

- Managers, directors and HR write modules: the material itself or a link to an outside course, minutes, XP, renewal period, an optional quiz with a pass mark, and who gets it automatically (everyone, departments, positions).
- Team leaders and above assign modules to their team with a due date and see a progress grid.
- Completing one records a training compliance entry, so renewals show up in HR's compliance reminders.

## Management (team leaders and above)

Scope: team leaders and assistant managers see the people who report to them; managers see their department plus anyone below them; directors see everyone.

- **Team overview:** who's in or on leave today, open and overdue tasks, training, compliance, last 1:1, goals, and a "needs your attention" list.
- **1:1s, goals and XP:** 1:1 notes with actions, goals with progress, XP awards. With team sync on, anyone who can open the shared space can read these.
- **Appraisals:** see below. These are never shared.
- **Approvals:** quotes and purchase orders over the business's limits, plus leave waiting for you.
- **Announcements:** post to the ticker; remove your own.
- **KPIs and targets:** see [Targets](#targets).
- **Business set-up (directors):** see below.

## Appraisals

Management → **Appraisals**, for the people in your team. Nobody can open their own.

- **Start one** and it covers the time since the last. Whatever was agreed then is listed to look back on; the first one uses their goals. It saves as you type.
- **Finish it** once you've talked it through. After that you can add notes, but not change it.
- **Their copy** makes a PDF with everything in it and a line for each of you to sign. There's nowhere to write something they wouldn't see. Letters outside Western European alphabets come out as question marks in it.
- A goal goes on their list in Biscuit CRM only if you choose **Add to their goals**.
- Whoever's most overdue is at the top. Biscuit CRM doesn't send reminders.

### Where they're kept

On your computer and in your own backups. Team sync never shares them, because everyone who can open the shared space can read what's in it. That means:

- A director sees only what's on their own computer, not what other managers have written.
- Anyone who can open your backups can read them, so [encrypt your backups](encrypted-backups.md).
- When someone moves to a new manager, use **Hand them to a new manager**. It saves their finished appraisals in a locked file and shows a code. Send the two separately. The new manager chooses **Open ones handed to you**. Then delete your copies.

What's written about someone is their personal data, so they can ask for a copy. Leave out health details, and delete old ones you no longer need. Deleted ones stay in older backups until those are gone.

## Business set-up

Management → Business set-up picks the shape of the business and suggests rules to match:

| Shape | Suggested approvals |
| --- | --- |
| Sole trader or freelancer | None |
| Small team | Quote discount over 15% and purchase orders over £2,500 need a director |
| Teams and managers, Matrix, Several sites | Discount over 10% → team leader; over 20% → manager; margin under 20% → manager; quote over £25,000 → director; PO over £1,000 → manager; over £10,000 → director |

Every rule can be changed, and so can [who approves leave](hr-leave.md#who-can-approve). With team sync on, everyone gets the set-up a director or the MD last saved. Anyone at or above the required level approves their own. If nobody that senior is on the roster, the most senior people approve, so small businesses are never stuck.

Also set here: quote number prefix, validity, usual deposit and terms; which kinds of order you take (on account, pay up front, made to order, recurring, collection); whether to send part orders; and sites for multi-site businesses.

## Quotes

The Quotes screen replaces the old CPQ pop-up, which wasn't reachable and only showed an alert.

Draft → submit (approved at once, or waits for an approver) → send (print or save as PDF) → customer accepts or declines → make a draft invoice or a sales order (stock reserved, shortfalls on back order). Revising keeps the number and makes a new version. Expired quotes can only be revised.

## Whiteboard (Employee Hub → Whiteboard)

A canvas per team, department, the whole company or just you: sticky notes, boxes, circles, text, connectors that follow what they join, and freehand drawing. Drag, resize, multi-select, undo and redo, duplicate, zoom and pan. It saves as you go, and if a colleague saved first you see their version rather than overwriting it. Earlier sticky notes moved onto a "Team whiteboard" company board.

## Importing

Import data takes four CSV files, in this order: staff (name, job title, department, position, email, manager), customers (account managers are linked to staff), suppliers, and quotes (one row per line; rows with the same quote number make one quote, matched to customers by company name). Importing the same file again skips what's already there. Sent, accepted and declined quotes come in as they were, without being approved again.

## Targets

**Management → KPIs & targets → New target.** Choose who it's for (a person, a department or, for directors, the whole business), what to count, and whether it's each day, week or month. It starts again each time. People see theirs in **Employee Hub**, and monthly sales targets show above the pipeline.

What's counted:

- **Sales won:** each sale once, on the day the quote was accepted, the order was raised or, if there was neither, the invoice was sent. Cancelled orders and jobs, repeat invoices, and anything brought in from another system don't count. Editing a customer never does.
- **Value of sales won:** the same sales, before VAT. Refunds given later aren't taken off.
- **Calls:** from the call log, by whoever made them.
- **Tickets sorted out:** customers' and IT tickets, on the day they were resolved.

A sale is credited to the customer's account manager, or whoever wrote the quote if there isn't one. Every sale counts for the sales team. If an order is invoiced without linking the two, it can count twice, so make the invoice from the order.

"Behind" compares what's done with how much of the period has passed, in finished working days, leaving out bank holidays.

With team sync on, everyone who can open the shared space can see targets.
