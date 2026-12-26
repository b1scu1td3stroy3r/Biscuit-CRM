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

Announcements, wins, level-ups and promotions from the last 14 days. Biscuit posts wins, level-ups and promotions itself. Team leaders and assistant managers can announce to their team, managers also to their department, directors to the whole company. Announcements can be pinned to the front for a day, a week or 30 days.

## Training (Employee Hub → Training)

- Managers, directors and HR write modules: the material itself or a link to an outside course, minutes, XP, renewal period, an optional quiz with a pass mark, and who gets it automatically (everyone, departments, positions).
- Team leaders and above assign modules to their team with a due date and see a progress grid.
- Completing one records a training compliance entry, so renewals show up in HR's compliance reminders.

## Management (team leaders and above)

Scope: team leaders and assistant managers see the people who report to them; managers see their department plus anyone below them; directors see everyone.

- **Team overview:** who's in or on leave today, open and overdue tasks, training, compliance, last 1:1, goals, and a "needs your attention" list.
- **1:1s, goals and XP:** 1:1 notes with actions, goals with progress, XP awards.
- **Approvals:** quotes and purchase orders over the business's limits, plus leave waiting for you.
- **Announcements:** post to the ticker; remove your own.
- **KPIs and targets:** the existing targets screen.
- **Business set-up (directors):** see below.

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
