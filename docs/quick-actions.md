# Quick actions

Type `/` and a word in almost any box in Biscuit CRM, press Enter, and it writes the text for you with the customer's details in it. **More → Quick actions**, or **Tools & Analytics → Quick actions**, is where you change them and add your own.

It works in customers' and deals' notes, emails, call notes, tickets, quotes, invoices, website chat, purchase order emails and anywhere else you write. Where there's no keyboard, press **Quick actions** beside the note or email box. The arrow keys move through the list and Escape closes it.

Biscuit CRM comes with seven: `/followup`, `/thanks`, `/intro`, `/chase`, `/call`, `/visit` and `/sorry`. Change or delete any of them.

## Emails and notes

- **Emails:** open a customer or deal and press **Write an email**. It goes from your own Gmail or Outlook once you've allowed that, and otherwise opens in your mail app. Their notes then say who it went to and its subject.
- **Notes:** quick actions work in the note box on the same panel.
- A quick action can also add a note or a task, such as calling in three days. You can untick either each time. In an email they wait until it's sent, so one you throw away leaves nothing behind.

## Writing one

| | |
| :--- | :--- |
| Something Biscuit CRM knows | `{{first name}}`, `{{quote total}}`, `{{invoice due}}`. Pick from the list under the text |
| If it might not be there | `{{first name \| there}}` |
| A question | Add it under **What it asks you**, then use its name: `{{delivery date}}` |
| Only say it if… | `{{if deal value > 1000}} … {{else if stage = "Lead"}} … {{else}} … {{end}}` |
| A sum | `{{quantity * price}}`, `{{total * 20%}}`, `{{today + 7}}`, `{{days(quote sent, today)}}` |
| Stop someone using it | `{{stop if discount > 20: Ask a manager first}}` |

Compare with `=`, `!=`, `<`, `>`, `<=`, `>=` and `contains`, joined by `and`, `or` and `not`. In sums you can use `money`, `round`, `min`, `max`, `upper`, `lower` and `days`.

**It never guesses.** If Biscuit CRM doesn't have something, it asks you for it before anything goes in. An email with something still in `[square brackets]` asks before it's sent.

"Quote" means the customer's latest one that's been approved, sent or accepted. "Invoice" means their oldest unpaid one, and only for people who can see Finance. Everyone else is asked to type those in.

### Filling in a form

Under **Fill in other boxes on the form**, give each box's label and what goes in it. Biscuit CRM fills in the ones that are empty and tells you which it couldn't. It leaves boxes for passwords, card numbers and bank details alone, and **never presses a button**: you check it and save.

### Lists

A table of prices, areas, answers or policies for a quick action to offer as a choice. It can then use any column of the row that's picked: `{{area.price}}`. Paste one in from a spreadsheet, up to 12 columns and 1,000 rows. **Stock items** is always there, with your current prices.

### Help with the wording

In a browser with its own AI (recent Chrome on a capable computer), it can draft a quick action or an email, or make one shorter, warmer or firmer. It runs on your computer and nothing is sent anywhere. A rewording that changes a figure or loses a blank is refused. Read what it writes before you use it.

## The team

- **Just me** stays on this computer. **The whole team** is shared through team sync, in folders.
- Managers, directors and the MD change the team's. Anyone else can put one forward, and nobody's offered it until a manager agrees. That's what the screens allow, not a security boundary: everyone in a shared space can write to it.
- **What's used** shows managers how often each has been used over three months, and how often it was rewritten before it was emailed. It never records who.

## On other websites

The extension for Chrome and Edge uses your quick actions in Gmail, Outlook on the web, a supplier's order form or anywhere else. **Quick actions → On other websites** has the download and the steps. It isn't in the Chrome Web Store, so it's loaded by hand and doesn't update itself.

- It starts with access to no websites. You say yes to each one, and can take it back.
- Press its button in Biscuit CRM to give it your quick actions and, if you have one open, that one customer. It never has your customer list. The customer is kept in memory and goes when the browser closes.
- A page can't set it off: it takes real key presses. But a website you use it on can read whatever you put into its boxes, as it could if you typed it.
- Notes and tasks are only added when you're in Biscuit CRM.

To change it, edit [`extension/`](../extension) and run `node scripts/build-extension.mjs`. It shares its rules with Biscuit CRM (`quickActions.ts`, `quickFill.ts`).

**Not yet:** pressing buttons or moving between pages, formatted text and pictures, attaching files to an email, and other browsers.
