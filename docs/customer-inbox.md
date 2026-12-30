# Customer inbox

**Customer service → Inbox** has everything customers are waiting on in one list, longest wait first: emails from customers if you use Outlook, WhatsApp and Messenger chats you add, website enquiries, live chats, meeting bookings, tickets, answers from the customer portal, and surveys scored 1 or 2.

- **Who's on it:** choose a person under **With**. Your first reply puts your name on it if nobody else's is. **Mine** shows what's down to you.
- **Replying:** the email goes from your own Gmail or Outlook, and what you said is kept with the enquiry or ticket. If Biscuit CRM isn't allowed to send email, it opens your mail app instead; press **I've sent it** afterwards so it's kept.
- **When they write back:** with Outlook, their emails can [come in by themselves](#emails-from-your-outlook). Otherwise their answer arrives in your mailbox and not here. **Add what they wrote back** puts it with the rest and moves them back to **To answer**.
- **Two people at once:** if a colleague has replied since you opened it, Biscuit CRM stops and tells you before yours goes. With team sync, that depends on their reply having reached your computer.
- **Who they are:** a reply to an enquiry goes to the address typed on the form. If that isn't the address on the customer it matches, you're warned, because anyone can type someone's name or number. A reply to a ticket only goes to the address on the customer's record.
- **Earlier with them:** other enquiries, tickets, calls and survey answers for the same customer.
- **Finishing:** press **Dealt with**, or resolve a ticket under Support Tickets.

## Emails from your Outlook

For anyone signed in with Microsoft. It's off until you press **Set it up** at the top of the Inbox.

- **Every couple of minutes**, while Biscuit CRM is open, it looks for new emails to or from the addresses on your customer list. It starts with the last 30 days.
- **An answer to something you replied to** goes with that enquiry or ticket, where your colleagues can see it. You can turn this off.
- **Any other email from a customer** is an item of its own. Only you can see those. Emails from before you switched it on are kept with the customer, but aren't put on the list to answer.
- **Your reply** joins the same conversation in Outlook. It goes to the address on the customer's email, even if that email asked for replies to go somewhere else.
- **On a customer's record**, **Your emails with them** has everything both ways, including what you sent from Outlook itself. **Look for older ones** finds up to 50 more.
- **Never read these** stops it reading that address and removes what it had, for a friend who's also a customer, say.

### What it reads and keeps

- Microsoft's permission is for **your whole mailbox**, because it has no smaller one that includes what an email says. Keeping to customers is something Biscuit CRM does, not something Microsoft makes it do.
- For each new email it's given who it's to and from, the date and the subject. It opens the ones with a customer. Nothing about the rest is kept.
- Your browser reads them straight from Microsoft. They don't pass through a Biscuit CRM server.
- They're kept on this computer. They aren't in backups or team sync, except for answers put with an enquiry or ticket. **Stop, and remove them** takes them off; they stay in Outlook.
- If a customer is deleted or their email address changes, the emails with the old address come off this computer too.
- Junk, drafts and deleted emails are left out. So are attachments and pictures: open those in Outlook. Only the first 5,000 characters of an email are kept.
- The "from" on an email can be faked. If one asks for money or changes bank details, ring them on a number you already have.

### If Microsoft asks for an admin

Many businesses' Microsoft 365 lets only an administrator allow an app to read email. If you see **Need admin approval**, send this to whoever runs yours:

> Please allow Biscuit CRM to read my email. It's the delegated Microsoft Graph permission `Mail.Read`, so it only covers people who sign in and switch it on, and each person's own mailbox. In the Microsoft Entra admin centre, go to Enterprise applications → Biscuit CRM → Permissions → Grant admin consent.

Personal Outlook.com accounts don't have an administrator, so you allow it yourself.

### Gmail

Not yet. Google puts reading a mailbox in its strictest group of permissions, and Biscuit CRM would need Google's approval first.

### Running your own copy

In Entra ID → App registrations → your app → API permissions, add Microsoft Graph → Delegated → `Mail.Read`, next to `Mail.Send`.

## WhatsApp and Messenger

Free, and without Meta's paid business service. The catch is that **Biscuit CRM can't see either app**: you press send there, and paste in what comes back.

**A customer messages you first.** Press **Add it here** at the top of the Inbox, say who it's from, and paste what they said. If they're new, it can add them as a lead. It's then in the Inbox for the whole team, with an owner.

**Answering:**

- **WhatsApp** opens their chat with your words already in it. Press send there, then **I've sent it** in Biscuit CRM so it's kept.
- **Messenger** copies your words and opens your Facebook Page's inbox. Find their chat, paste and send, then press **I've sent it**. Meta has no link that opens one customer's chat with your Page.
- Meta limits how long after a customer's last message a Page can write to them. It's usually 24 hours, so answer Messenger first.

Both are there for enquiries and tickets too, and on a customer's record.

**Pasting a whole WhatsApp chat.** On a computer, select the messages in WhatsApp and copy them. Biscuit CRM works out who said what and when, and asks which person is the customer if it can't tell. Paste the same chat again later and only the new messages are added. An exported chat works too. Messenger doesn't copy names and times, so paste one message at a time.

**Worth knowing:**

- WhatsApp opens on whichever account that computer or phone is signed in to. For a business, use a business number with the free WhatsApp Business app.
- Pasted words are shared with your team if you use team sync, and go in backups. Leave out anything they don't need to see.
- If the number typed on a form isn't the one on the customer's record, you're warned before you write to it.
- Marketing by WhatsApp or Messenger needs the same permission as marketing by email. Answering a question doesn't.
- Pictures, files and voice notes stay in the app.

## Help with answering

**In any browser**, from fixed rules:

- **They asked** lists the questions they've sent since you last answered. Each gets a tick once your reply mentions it. That's a reminder, not a check that the answer's right.
- **They'd like you to** lists things such as "could you send me the brochure by Friday?". **Make a task** puts one on the task board, due on the day they said or the next working day.
- Older emails quoted under a pasted one are left out, so old questions don't come back.

**If your browser has its own AI** (some versions of Chrome and Edge, after a large download):

- **Sum it up:** up to six points on this conversation and what came before it. A point with a figure nobody mentioned is left out.
- **Suggest a reply:** a first draft that tries to answer each question. Once you've started writing, it can reword yours instead.

It runs on your computer and nothing is sent anywhere. It never sends or saves anything itself.

What keeps it honest:

- It's only given this conversation, names, and the customer's latest quote. It isn't given your notes, their address or what they owe.
- If the address they typed isn't the one on their record, it isn't given the quote either. Anyone can type somebody's name.
- Prices, dates and links it wasn't given become gaps, such as **[check: £450]**. Biscuit CRM asks before sending a reply with a gap in it.
- It can still get things wrong in words, such as saying yes when the answer's no. Read it before you send it.

## Where it comes from

It isn't a separate copy. Emails stay in Outlook. WhatsApp and Messenger chats are only here and on the customer's record. Enquiries still show under Marketing and tickets under Support Tickets, and finishing one there takes it off this list.
