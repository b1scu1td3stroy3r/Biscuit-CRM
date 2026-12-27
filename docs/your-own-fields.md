# Your own fields

For anything you need to keep that Biscuit doesn't ask for: a renewal date, a gate code, a meter reading. Directors and the MD choose them in **Management → Business set-up → Your own fields**. Everyone then sees them on the record.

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
- **Importing customers:** a column with the same name as a field fills it in. Anything that doesn't fit is left empty, and Biscuit tells you.
- **Downloading a group** includes them.

### A reminder before a renewal

1. Add a date field called **Renewal date** to customers.
2. Marketing → Groups: **Renewal date is in the next 30 days**.
3. Marketing → Automations: when **someone comes into a group**, add a task to ring them.

## Who can see them

Everyone you share Biscuit with, through team sync, unless you lock one for a group of people in **Management → Who can see what** ([guide](field-permissions.md)). A locked field can't be used in groups, automations, sales steps, website forms, imports or downloads. Don't put health details, passwords or card numbers in one. They aren't shown in the customer portal.

If two people change one customer before either has synced, and they changed different fields, Biscuit keeps both. If they changed the same field, it asks which version to keep. On any other kind of record it always asks.

**Not yet:** fields on quotes, invoices and staff, putting one in an email or a PDF, and showing them as columns in lists. For whole new kinds of record, use [boards](boards-and-workload.md).
