# Messages

Talk to your team inside Biscuit CRM, about the customers, invoices and jobs you're working on. **Messages** is in the menu for everyone, and in the top bar with how many are waiting for you.

It needs [team sync](sync-and-access.md) to reach anyone else. Without it, open channels only exist on your computer, and private ones can't be made.

## What it does

- **Channels:** General is there to start with. Add one for each department, project or subject. Everyone in your team can read an open channel.
- **Private channels and direct messages:** encrypted, so only the people in them can read them. For HR, pay and anything sensitive.
- **Customers and suppliers:** a channel shared with one of them, on [their own page](customer-portal.md). Experimental, like the portal itself.
- **Links to records:** press **Link a record** to attach a customer, invoice, quote, job, ticket, sales order, purchase order, or something waiting to be agreed. The link shows how the record stands now, such as what's still owed or who's on the job, and opens it. Amounts only show to people who can see Finance.
- **Messages about this:** customers, invoices, quotes, jobs, orders, purchase orders and customer tickets show everything said about them, with a box to say more. It's the same message in both places.
- **Replies, mentions and reactions:** write `@` and a name to point someone out. Edit or delete your own messages.
- **For you:** mentions, direct messages, and replies in conversations you're part of.
- **Calls:** talk, use cameras or share a screen with up to 6 people, from any channel or direct message.
- **Files and clips:** attach or paste files, or record your voice, a video or your screen for up to 3 minutes.
- **Documents:** write notes or a plan together in a channel, with what people say about it alongside. Two people can change it at once.
- **Commands:** type `/` to ask Biscuit CRM things such as who's off today or how an invoice stands.
- **Automations and bots:** for managers. Post when an invoice is paid, make a task when someone says "refund", or let your website post in a channel.
- **Decisions and tasks:** mark a message as decided, or turn it into a task with a name and a date.
- **Catch up:** what was decided, the questions nobody's answered, the things people said they'd do, and the records that came up, for the last day, week or month. That part has no AI. Where Chrome has its own AI on the computer, it can also write a summary, and nothing is sent anywhere.
- **Search:** by word (in messages, documents and file names), person, channel, date, or what kind of record it was about. Customer names work too.
- **One search for everything:** the quick search (⌘K or Ctrl K) finds customers, invoices, quotes, jobs, orders, tickets, documents and messages together. You only see what your role can open.
- **Pop-ups:** press **Tell me on this computer**, then choose for each channel: everything, mentions and replies, or nothing. They only appear while Biscuit CRM is open. A private message's pop-up doesn't say what it says.

## Channels with customers and suppliers

**Experimental.** They use the [customer portal](customer-portal.md), which nobody outside the project has tried to break into yet. Try it with made-up customers first. If your portal's already set up, [deploy it again](../workers/customer-portal/README.md#deploy), and reload Biscuit CRM on every computer.

Go to **New channel or message** and choose a customer or supplier, or press **Message them on their page** on a customer. Then press **Their page** and send them a link.

- They read it and write back on a private page, with no app or password. They can send a file at a time, up to 5 MB.
- **They see everything written in that channel, with the name of whoever wrote it.** Reactions, decisions and tasks stay with your team. Everyone in your team can read it too.
- A linked record shows them only its number, and only if it's already on their page. A supplier's page has their purchase orders and nothing else.
- They aren't told by themselves. Press **Email them to say there's a message**. The email doesn't say what it is.
- Biscuit CRM collects what they send about every 12 seconds with the channel open, or once a minute on other screens. A computer connected to the portal has to be open.
- No calls, documents, replies in a thread, bots or automations. Nothing is sent to them unless a person writes it.
- **Close channel** takes the conversation off their page. If a customer writes after that, it becomes a ticket. If a supplier does, the channel opens again.

A name on their messages means it came from a device signed in with a link you sent, not that it's that person typing. If they ask for money or new bank details, ring them on a number you already have.

## Things people said they'd do

**Catch up** lists sentences that sound like a promise or a request, such as "I'll send it Friday" or "Sam, can you ring them?", with who and when. Press **Make a task** to check it and add it. Nothing is added by itself. It goes by the wording, with no AI, so it misses some and picks up some that aren't.

## How long messages are kept

For good, until a manager chooses otherwise in **Automations and bots → How long messages are kept**: 30 or 90 days, 6 months, or 1, 2 or 6 years, for every channel or one at a time. Biscuit CRM says how many would go before you agree.

- Older messages and their files are deleted for everyone, about once an hour while someone has Biscuit CRM open. Documents and tasks stay.
- A private channel is cleared by the computers of the people in it, because nobody else's can read it.
- **Old copies can remain.** Your shared folder keeps the files Biscuit CRM used to send each change, so someone with access to it could still find deleted words from channels that aren't private. So could anyone with an old backup. To clear the folder, move to a new space and delete the old one.

## How quickly messages arrive

Messages travel through your own Google Drive, SharePoint, folder or server, not a chat service. With Messages open, Biscuit CRM sends about 2 seconds after you press Send and checks for new ones every 12 seconds, so expect 5 to 20 seconds. On other screens it checks once a minute. If Biscuit CRM isn't open, they wait until it is.

**To make it a second or two,** connect your free [webhook relay](../workers/webhook-relay/README.md), then a manager opens **Messages → Automations and bots** and presses **Switch on for the team**. If you set the relay up before Messages was added, deploy it again first. The relay only says "there's something new"; the messages still go through your own storage. If it's down, Messages goes back to its usual speed.

## Calls

Press **Call** in a channel or direct message. A direct message rings on the other person's screen, on whatever screen of Biscuit CRM they're on. A channel shows **Join the call**, and rings only for people who've chosen to hear about everything there. The call carries on while you work on something else.

- Sound, cameras and screens go straight between your computers, encrypted by the browser. They're never recorded or kept.
- Without a relay, it can take 10 to 20 seconds to ring and as long again to connect. With one it's a second or two.
- Up to 6 people. Each person sends to every other, so more would need a server in the middle.
- Phones and tablets can join from a browser, but can't share their screen.
- Biscuit CRM has to be open to ring. It isn't a phone line, so don't rely on it for emergencies.

**If a call says it couldn't connect,** one of the networks is blocking direct calls. Some offices and mobile networks do. Another network often works, such as a phone's hotspot. To fix it for everyone, add a call relay to your webhook relay: Cloudflare's TURN service, which passes on the encrypted call. It includes 1,000 GB a month free, then costs $0.05 a GB (checked 27 December 2026), so set a billing alert. The steps are in [the relay's guide](../workers/webhook-relay/README.md#a-call-relay-optional).

**What others can see:** people in a call can see each other's IP address, as with most direct calls. So can Cloudflare, whose free service tells each computer its own public address. Colleagues who can open your shared folder can see that a private call happened and when, but not who was in it by name or what was said.

## Files and clips

Up to 20 MB each, 5 to a message. Each is encrypted with its own key, which is in the message. So a file in a private channel can only be opened by the people in it, and one in an open channel by anyone in your team. They're kept in your own storage, and count towards its space.

Deleting the message deletes the shared copy too, moving it to the bin in Google Drive or SharePoint. Someone who's already opened it may still have it.

Biscuit CRM doesn't check files for viruses. Pictures and clips show in Biscuit CRM; everything else is only ever downloaded.

## Documents in a channel

Press **Documents** in a channel. Start with a blank page or a template. It saves as you go, and each paragraph is saved separately, so people can work on different parts without getting in each other's way. If two people change the same paragraph at once, Biscuit CRM keeps both changes, on separate lines where it can't join them.

It isn't Google Docs: you see each other's changes every few seconds, not letter by letter, and there are no tables, pictures or old versions. For insurance, certificates and forms, use [Documents](documents-and-handbook.md) in Tools & Analytics instead.

## Commands

Type `/` in any message box. Only you see the answer, until you press **Share**. You're only offered what your role can see.

| Type | For |
|---|---|
| `/owed` or `/owed Hughes` | What you're owed, and who by |
| `/invoice 1042` | How an invoice stands |
| `/customer Hughes` | Their phone, email and stage |
| `/jobs`, `/jobs tomorrow` or `/jobs Sam` | Who's where |
| `/stock boiler` | How many are free to sell |
| `/ticket 12` | How a customer's problem stands |
| `/off` | Who's on leave today |
| `/task Ring the supplier` | Adds a task for you, due in a week |

Your [quick actions](quick-actions.md) work here too, such as `/thanks`. If a command and a quick action start the same way, the command comes first at the start of a message, and the quick action anywhere else in it.

## Automations

**Messages → Automations and bots**, for managers. Each has one thing that sets it off and one thing it does.

- **When:** something happens in the business (an invoice is paid or overdue, a quote is accepted, a job is finished, stock runs low and others), it's a set time, someone says certain words, or something's marked as decided.
- **Then:** post a message or add a task.

**Any computer in your team can run them,** as long as one has Biscuit CRM open. The one that switched it on goes first. If it's closed, another takes over within about 10 minutes. If they're all closed, it catches up when one opens, and posts one line if a lot happened. The same thing is never posted twice: if two computers do it at once, they make one message.

An automation that uses a private channel only runs on the computer that switched it on, so its words stay private.

Amounts posted in an open channel can be read by everyone in the team, and Biscuit CRM says so.

## Bots, for your own programs

A bot lets another program post in one open channel, through your own relay. Bots can't be in private channels, and can't read anything. Make one under **Automations and bots**; **How to use it** gives you its address and token.

```bash
curl -X POST 'https://your-relay.workers.dev/bot/BOT_ID' \
  -H 'Authorization: Bearer YOUR_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"text":"New order from the website"}'
```

It answers `202` once the message is waiting. A computer that's connected to the relay collects it, usually in a second or two if Biscuit CRM is open. The most is 4,000 characters, 30 posts a minute and 1,000 a day.

**Commands.** Give the bot a command, such as `/deploy`, and an `https://` address. When someone types it in the bot's channel, Biscuit CRM sends this, [signed the same way as webhooks](webhooks.md):

```json
{ "id": "…", "event": "message.command", "created": "2026-12-27T10:00:00.000Z",
  "data": { "command": "deploy", "text": "the site", "message_id": "…", "channel": "General", "from": "Sam Smith" } }
```

Post back with `"reply_to": "<message_id>"` to answer underneath. The name is whoever typed it, but anyone who can write to your shared folder could fake one, so don't let a command do anything dangerous by itself.

**If a token leaks,** press **Change the token**. The bot's address changes too (it gains `?v=2`), so copy both into your program: the new token doesn't work at the old address. The relay may still answer `202` to the old one, but Biscuit CRM throws those posts away.

## How private channels work

Your shared folder lets everyone in the team read every file in it. So hiding a channel on screen would protect nothing, and Biscuit CRM encrypts it instead.

1. Each browser makes its own key pair. The private half can't be copied out of it.
2. Whoever makes a private channel makes a random key for it, and locks a copy for each computer of each person they add.
3. Messages, reactions, links, names and the channel's own name are encrypted with that key before they're stored or shared.

**Who's really who.** On Google and Microsoft, a person's computer is let in only if it writes from the account you saw when you added them. Changing the team list later lets nobody in. Folders and your own server don't have accounts, so Biscuit CRM shows a 20-digit code to check with your colleague, by phone or in person, before they're let in.

**Joining and leaving.** Only whoever made a channel can change who's in it. Someone you add can read everything said so far. When you take someone out, a new key is used from then on. They keep what they'd already received.

**When someone leaves the business,** take them out of private channels yourself. Removing them from the shared folder stops them receiving anything new either way.

### What it doesn't hide

- That a private channel, call, file or document exists, how many computers are in it, and which account sent something and when.
- Anything from someone who can use your unlocked computer.
- A task made from a private message. Tasks are shared with the team, and Biscuit CRM says so first.

### If a browser is cleared or a computer is lost

The keys are only in browsers, and are left out of backups on purpose. If someone else in the channel still has it, the owner's Biscuit CRM lets the person's new browser back in by itself, or after a code check. **If the owner's browsers are all gone, nobody can add or let in anyone else, so make a new channel. If everyone's are gone, the messages can't be read again, by you or by us.** Keep anything you must have on record, such as an HR decision, somewhere else as well.

## If a message says it came from someone else's account

Anyone who can write to your shared folder could, with some effort, put a message there with a colleague's name on it. On Google and Microsoft, Biscuit CRM compares the name with the account that really saved it, and warns you if they don't match. Check with them before acting on it. A folder or your own server has no accounts to compare.

Someone could delete a colleague's message the same way. Don't use Messages as your only record of something important.

## Limits

- 4,000 characters a message. Files up to 20 MB: link to bigger ones in your own Drive or SharePoint.
- Messages stay until they're deleted, or for as long as you've [chosen](#how-long-messages-are-kept). In a test, a check with nothing new took half a second with 20,000 messages, before the time to reach your storage.
- With a customer or supplier: 100 messages and 20 files a day from each. Their page shows the latest 100 messages, and holds 40 files.

## For developers

| Piece | File |
|---|---|
| What a message is, threads, unread, search, catch-up | `packages/storage/src/messages.ts` |
| Saving, opening private ones, following them through sync | `packages/storage/src/messageStore.ts` |
| Keys, grants and encryption | `packages/storage/src/sync/privateChannels.ts` |
| Files, and documents with two people's changes put together | `chatFiles.ts`, `chatDocs.ts` in `packages/storage/src` |
| Calls: who's in one, connecting, and the one this computer's in | `calls.ts`, `callHub.ts` |
| Channels with customers and suppliers | `outsideChat.ts`, and the `portal*.ts` files |
| Things people said they'd do, how long messages are kept, one search | `actionPoints.ts`, `chatKeep.ts`, `findAll.ts` |
| Commands, automations, bots | `chatCommands.ts`, `chatRules.ts`, `chatBots.ts` |
| The relay's side: the bell, call set-up, bots' posts | `teamRelay.ts` |
| Screens | `components/Messages.tsx`, `MessageParts.tsx`, `RecordTalk.tsx`, `CallBar.tsx`, `ChatDocs.tsx`, `ChatMedia.tsx`, `ChatSetup.tsx` |
| Tests | `tests/messages.test.ts`, `privateChannels.test.ts`, `chatExtras.test.ts`, `chatGaps.test.ts`, `outsideChat.test.ts`, `calls.test.ts`, `teamRelay.test.ts` |

ECDH P-256 between computers, HKDF-SHA-256, and AES-256-GCM with the channel, record and key bound in as additional data. A channel is known by its owner's account and its ID together, so a grant from anyone else is a different channel and can't replace a key. There is no forward secrecy: someone who gets a channel's key can read everything sent with it.
