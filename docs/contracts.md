# Contracts

Write a contract, have it signed, and know when to act on it. **Contracts** is under **Tools & Analytics**, or **More** in the simple view, for the MD, Finance and managers. It costs nothing to run: everything happens in the browser.

## Add one you already have

Often the most useful place to start, since a supplier's contract that renews by itself is easy to miss.

1. **New contract:** who it's with, what it's worth, its last day, whether it renews by itself, and the notice it needs. Leave the words empty.
2. Save it, then **Add a signed copy**: a photo, or a PDF under 1.5 MB.

From 60 days before the last day to give notice, Biscuit CRM shows a message on every screen until it's hidden, and puts the contract at the top of the list. It only shows while Biscuit CRM is open. It doesn't send an email.

## Write one

1. **Write it** in your own words, or from clauses you've kept. Select some words and choose **Keep selected words as a clause** to use them again. Lines starting with `#` are headings, and Biscuit CRM numbers them.
2. **Fill in for me** adds gaps such as `{{them}}`, `{{value}}` and `{{start}}`, filled in from the terms when it's locked.
3. **Lock it for signing.** The words are fixed and get a version number. It won't lock with a gap left in it, or with letters the PDF can't show.
4. **Email it** as a PDF from your own mailbox, or **Sign on this screen** together. If they sign on paper, add the signed copy.

To change it, unlock it. That removes any signature, because they agreed to the old words. The next lock is a new version, and **What changed between versions** shows the difference in the words.

**Biscuit CRM doesn't write contracts, check them or give legal advice.** Use your own wording, or have a solicitor look at it.

## Ask a customer to sign on their own device

**Experimental.** For a customer who has access to your [customer portal](customer-portal.md).

1. Lock the contract, then **Ask them to sign in their portal**. Say who should sign and by when, and look at what they'll see.
2. Ring them on a number you already have and give them the code. **Email them to say it's there** sends the address of their page, and never the code.
3. They read it, type their name and the code, and press **Sign**. Or they say what they'd like changed.
4. Within about a minute it's on the contract and in the customer inbox. Check who signed, then **Confirm the signature**.
5. Sign it yourself, then **Email it**, so they have the signed PDF.

**Don't use it for a deed, or anything that needs a witness:** the witness has to be in the room. A typed name doesn't prove who typed it, so sign anything large in person. What it does and doesn't protect against is in [the design](contract-signing.md).

## Dates

| | How it's worked out |
| :--- | :--- |
| Last day of a term | The first term's last day, then the renewal length again and again from the day after. One ending on 28 February that renews monthly next ends on 31 March |
| Last day to give notice | The term's last day, less the days' notice |
| Last day after notice | The end of the first term with enough days left. You can change it |

Contracts count notice in different ways: working days, "in writing", or from when it's received. Check the contract itself before relying on a date. **Record notice** keeps a note of it. It doesn't send anything.

## What a signature shows

A drawing, a name and a time, sealed (SHA-256) over the exact words, terms and version. If any of them is changed afterwards, the contract says so in red.

One made in the portal has no drawing. It has the name they typed, which address their link went to, whether the code was right, and who checked it, all sealed too.

It shows that someone signed on that screen, and whether the record still matches. It doesn't prove who they were, and someone who can edit Biscuit CRM's own database could make a new seal as well. Email everyone their signed PDF, so there's a copy that isn't only yours.

## Who can see them

- The screen is for the MD, Finance and managers. That hides it; it isn't a security boundary, because team sync shares records with everyone in the space.
- **Staff contracts never leave the computer** they're written on, except in its backups.
- Any other can be kept on one computer too: tick **Keep it on this computer** before it's been shared. It can't be taken back afterwards, because colleagues already have it.
- A contract that's been locked or signed can't be deleted, so there's always a record.

**Not yet:** making a repeat invoice from a contract, reminders by email, and contracts in other currencies.
