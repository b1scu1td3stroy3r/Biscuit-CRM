# Messages

Talk to your team inside Biscuit, about the customers, invoices and jobs you're working on. **Messages** is in the menu for everyone, and in the top bar with how many are waiting for you.

It needs [team sync](sync-and-access.md) to reach anyone else. Without it, open channels only exist on your computer, and private ones can't be made.

## What it does

- **Channels:** General is there to start with. Add one for each department, project or subject. Everyone in your team can read an open channel.
- **Private channels and direct messages:** encrypted, so only the people in them can read them. For HR, pay and anything sensitive.
- **Links to records:** press **Link a record** to attach a customer, invoice, quote, job, ticket or purchase order. The link shows how the record stands now, such as what's still owed or who's on the job, and opens it. Amounts only show to people who can see Finance.
- **Messages about this:** customers, invoices, jobs and customer tickets show everything said about them, with a box to say more. It's the same message in both places.
- **Replies, mentions and reactions:** write `@` and a name to point someone out. Edit or delete your own messages.
- **For you:** mentions, direct messages, and replies in conversations you're part of.
- **Decisions and tasks:** mark a message as decided, or turn it into a task with a name and a date.
- **Catch up:** what was decided, the questions nobody's answered, and the records that came up, for the last day, week or month. That part has no AI. Where Chrome has its own AI on the computer, it can also write a summary, and nothing is sent anywhere.
- **Search:** by word, person, channel, date, or what kind of record it was about. Customer names work too. The quick search (⌘K or Ctrl K) finds messages as well.
- **Pop-ups:** press **Tell me on this computer**, then choose for each channel: everything, mentions and replies, or nothing. They only appear while Biscuit is open. A private message's pop-up doesn't say what it says.

## How quickly messages arrive

Messages travel through your own Google Drive, SharePoint, folder or server, not a chat service. With Messages open, Biscuit sends about 2 seconds after you press Send and checks for new ones every 12 seconds, so expect 5 to 20 seconds. On other screens it checks once a minute. If Biscuit isn't open, they wait until it is.

That's quick enough to sort out an order, but it isn't a phone call.

## How private channels work

Your shared folder lets everyone in the team read every file in it. So hiding a channel on screen would protect nothing, and Biscuit encrypts it instead.

1. Each browser makes its own key pair. The private half can't be copied out of it.
2. Whoever makes a private channel makes a random key for it, and locks a copy for each computer of each person they add.
3. Messages, reactions, links, names and the channel's own name are encrypted with that key before they're stored or shared.

**Who's really who.** On Google and Microsoft, a person's computer is let in only if it writes from the account you saw when you added them. Changing the team list later lets nobody in. Folders and your own server don't have accounts, so Biscuit shows a 20-digit code to check with your colleague, by phone or in person, before they're let in.

**Joining and leaving.** Only whoever made a channel can change who's in it. Someone you add can read everything said so far. When you take someone out, a new key is used from then on. They keep what they'd already received.

**When someone leaves the business,** take them out of private channels yourself. Removing them from the shared folder stops them receiving anything new either way.

### What it doesn't hide

- That a private channel exists, how many computers are in it, and which account sent something and when.
- Anything from someone who can use your unlocked computer.
- A task made from a private message. Tasks are shared with the team, and Biscuit says so first.

### If a browser is cleared or a computer is lost

The keys are only in browsers, and are left out of backups on purpose. If someone else in the channel still has it, the owner's Biscuit lets the person's new browser back in by itself, or after a code check. **If the owner's browsers are all gone, nobody can add or let in anyone else, so make a new channel. If everyone's are gone, the messages can't be read again, by you or by us.** Keep anything you must have on record, such as an HR decision, somewhere else as well.

## If a message says it came from someone else's account

Anyone who can write to your shared folder could, with some effort, put a message there with a colleague's name on it. On Google and Microsoft, Biscuit compares the name with the account that really saved it, and warns you if they don't match. Check with them before acting on it. A folder or your own server has no accounts to compare.

Someone could delete a colleague's message the same way. Don't use Messages as your only record of something important.

## Limits

- 4,000 characters a message. No files, voice or video yet: link a file in your own Drive or SharePoint instead.
- Messages stay until they're deleted. In a test, a check with nothing new took half a second with 20,000 messages, before the time to reach your storage. There's no automatic clearing of old ones yet.
- Customers and suppliers can't join a channel. Customers can write to you through [their own page](customer-portal.md).
- Quotes and purchase orders can be linked to, but don't show their messages on their own screens yet.

## For developers

| Piece | File |
|---|---|
| What a message is, threads, unread, search, catch-up | `packages/storage/src/messages.ts` |
| Saving, opening private ones, following them through sync | `packages/storage/src/messageStore.ts` |
| Keys, grants and encryption | `packages/storage/src/sync/privateChannels.ts` |
| Screens | `components/Messages.tsx`, `MessageParts.tsx`, `RecordTalk.tsx` |
| Tests | `tests/messages.test.ts`, `tests/privateChannels.test.ts` |

ECDH P-256 between computers, HKDF-SHA-256, and AES-256-GCM with the channel, record and key bound in as additional data. A channel is known by its owner's account and its ID together, so a grant from anyone else is a different channel and can't replace a key. There is no forward secrecy: someone who gets a channel's key can read everything sent with it.
