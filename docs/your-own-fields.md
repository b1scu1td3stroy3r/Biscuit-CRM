# Your own fields

For anything you need to keep that Biscuit CRM doesn't ask for: a renewal date, a gate code, a meter reading. Directors and the MD choose them in **Management → Business set-up → Your own fields**. Everyone then sees them on the record.

| On | Where you fill them in |
| :--- | :--- |
| Customers | The customer's panel, under **Your own fields** |
| Jobs | The job. Tick **Needed to finish a job** and it can't be finished until it's filled in |
| Stock | Live Stock Levels → **Edit** |
| Suppliers | **More**, beside the supplier's name |

Each can be short text, long text, a number, money, a date, yes or no, one of a list, or a web link. Up to 30 on each.

- **Kind:** fixed once it's saved, because what's already on records wouldn't fit. Add a new field instead.
- **Renaming** a field or a choice is fine. Records keep up.
- **Taking one away** hides it and keeps what's on records. **Bring back** returns it.

## What customers' fields can do

- **Groups:** for example, everyone with a renewal date in the next 30 days. A group whose field has been taken away means nobody, never everybody.
- **Automations:** start when someone comes into a group like that, and use **Fill in a field** to put something in one. For a date, say how many days from then.
- **Sales steps:** a field has to be filled in before a customer moves on.
- **Website forms:** add one as a question, and the answer goes on a new lead. Dates, yes or no, and links can't be asked. A form never changes a customer you already have, because anyone can type someone else's email address. Their answer is still in the enquiry.
- **Importing customers:** a column with the same name as a field fills it in. Anything that doesn't fit is left empty, and Biscuit CRM tells you.
- **Downloading a group** includes them.

### A reminder before a renewal

1. Add a date field called **Renewal date** to customers.
2. Marketing → Groups: **Renewal date is in the next 30 days**.
3. Marketing → Automations: when **someone comes into a group**, add a task to ring them.

## Fields that work themselves out

**Management → Business set-up → Fields that work themselves out.** Write a formula once and Biscuit CRM shows the answer on every customer, job, stock item or supplier. Up to 20 on each. While you write one, it's tried on a few of your real records, and tells you in words if something's wrong.

| To get | Write |
| :--- | :--- |
| An area | `[Width] * [Height]` |
| A commission | `[Deal value] * 5%` |
| Days until a renewal | `[Renewal date] - today` |
| The date 30 days before | `[Renewal date] - 30` |
| A year after something | `addmonths([Start date], 12)` |
| One price or another | `if([Size] = "Large", 200, 120)` |
| Yes or no | `[Staff] > 50 and not [Has a contract]` |
| Something when a field's empty | `[Price] - ifempty([Discount], 0)` |

You can use `+ - * /`, brackets, `= <> < > <= >=`, `and`, `or`, `not`, `if`, `ifempty`, `round`, `roundup`, `rounddown`, `min`, `max`, `addmonths`, `today`, `yes`, `no` and `nothing`. As well as your own fields, there's Deal value and Date added for customers; Job date, Fixed price, Hours planned and Hours taken for jobs; and Selling price, Cost price, On hand and Reserved for stock. One formula can use another.

- **They're never saved on a record,** so they're always up to date and can't be typed over. Days until something changes by itself each day.
- **If a field it needs is empty,** it says which one it's waiting for.
- **Renaming a field** is fine. If you rename a choice that a formula mentions, Biscuit CRM asks you to put the formula right before you can save.
- **Customers' ones** work in groups, automations that start from a group, lead scores and group downloads. They can't be filled in by an automation, asked on a website form or used as a sales step.
- **Locked fields** can't be used in one, so a formula can't give one away. If cost prices are hidden from someone, a formula that uses Cost price has no answer for them.
- Nothing in a formula is run as code.

## Scoring leads your way

**Management → Business set-up → Scoring leads.** Out of the box Biscuit CRM gives every lead a score from its calls, quotes and what you know about them. Here you can:

- change the points for each of those things, or put 0 to leave one out
- change what everyone starts on, and where warm begins
- add rules about your own fields and formulas, such as 15 points if Size is Large
- add a number straight to the score, up to 50 either way. With a formula, that can be any sum you like, such as `[Staff] / 10`

Before you save, it says how many leads would be hot, warm and cold, and who'd move. Every point still shows on the customer, with the reason.

**Hot can't be bought with points.** It means someone's said they'll order, or accepted a quote. Everyone else stops at 90.

Everyone on the team needs the latest version of Biscuit CRM before you use formulas or your own scoring. An older one won't show them, and saving the set-up from it would take them away.

## Who can see them

Everyone you share Biscuit CRM with, through team sync, unless you lock one for a group of people in **Management → Who can see what** ([guide](field-permissions.md)). A locked field can't be used in groups, automations, sales steps, website forms, imports or downloads. Don't put health details, passwords or card numbers in one. They aren't shown in the customer portal.

If two people change one customer before either has synced, and they changed different fields, Biscuit CRM keeps both. If they changed the same field, it asks which version to keep. On any other kind of record it always asks.

**Not yet:** fields on quotes, invoices and staff, putting one in an email or a PDF, and showing them as columns in lists. For whole new kinds of record, use [boards](boards-and-workload.md).
