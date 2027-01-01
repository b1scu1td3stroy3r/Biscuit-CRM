# Signing a contract from the customer's own device: security design

**Status, 27 December 2026: built, and experimental.** It adds to the [customer portal](customer-portal.md). The whole journey has passed in Chrome with the portal on Cloudflare's runtime, run locally. It passed on a real Cloudflare account on 1 January 2027, and the project's own attempts to forge a signature failed. Nobody outside the project has attacked it yet. Until somebody has, don't rely on it for anything that matters.

A contract can also be signed on your own screen, or on paper. This lets a customer read a locked contract in their portal and sign it there, for free, with nothing hosted by Biscuit CRM.

## Decisions

Agreed on 27 December 2026.

| # | Question | Decided |
| :--- | :--- | :--- |
| 1 | How do they sign? | **Type their name, tick "I've read this and I agree", and press Sign.** Drawing needs a script, and the portal has none |
| 2 | Is being signed in to the portal enough? | **Not by itself. A code is given another way,** by phone or in person. Whoever is asking can turn it off for one contract, and the record says so |
| 3 | Does signing take effect in Biscuit CRM by itself? | **No.** It arrives as "Pat Jones has signed", and a person confirms it |
| 4 | Which contracts can go there? | **Only ones someone picks, one at a time.** Never staff contracts, or any kept on one computer |
| 5 | Do we record their internet address? | **No.** It's weak proof of who someone is, it's personal data, and the portal keeps no logs |

## What the law needs

Checked on 27 December 2026. This isn't legal advice.

- In England and Wales, an electronic signature can be valid, even where the law asks for a signature, if the person **means it as their signature**. The [Law Commission](https://lawcom.gov.uk/document/electronic-execution-of-documents) lists a typed name and an "I accept" tick box among those that have been accepted. So a drawing adds nothing the law asks for.
- **Deeds are different.** They need a witness who is physically there. The portal can't do that, so Biscuit CRM will say not to use it for deeds, or for anything that needs a witness, such as a will. It can't tell from the words, so it asks the person sending it.
- **Scotland** gives more weight to stronger kinds of electronic signature. The guide will say to check first.
- Consumers often have rights to cancel after signing. Biscuit CRM won't check that the contract mentions them.

**Other countries haven't been looked at.** Outside the UK the screen says to check that signing online counts where you and your customer are.

A court would look at evidence. So the design is about being able to show **what** was agreed, **who** probably agreed it, and that it **hasn't changed**.

## How it goes

1. Someone locks a contract, then presses **Ask them to sign in their portal**. Biscuit CRM asks who should sign, by when (14 days unless changed), and whether it's a deed or needs a witness. If it does, it stops there.
2. Biscuit CRM shows exactly what the customer will see, drawn by the same code as the portal, and a code to give them.
3. The customer signs in as usual, opens the contract, reads it, types their name and the code, ticks the box and presses **Sign**. Or they press **I'd like something changed**, and say what.
4. Their page says it's been sent, when, and a reference to keep.
5. In Biscuit CRM, a person sees the name, the time, whether the code matched, and whether the name is the one expected. They confirm it or set it aside.
6. Once both sides have signed, Biscuit CRM offers to email the customer the signed PDF. That matters most: it's the only copy that isn't yours.

If your side signed first, the customer's signature may make the contract binding before anyone confirms it. The screen will say so, and suggest signing second.

## What they sign is what's sealed

- The fingerprint covers the same things as a signature on your own screen: the contract, its version, title, both names, every word, what it's worth, the dates, renewal and notice. It's SHA-256, not shortened, and includes the customer's portal ID.
- The page shows **every one** of those things. Nothing is sealed that they couldn't see.
- **Nothing is ever cut to fit.** The portal shortens long text on quotes. For a contract, anything too long or changed in any way by cleaning means it isn't shown at all, and Biscuit CRM says so before asking. The limit is 60,000 characters and 3 waiting at once.
- When a signature arrives, Biscuit CRM works the fingerprint out again from its own record. If the contract was unlocked, changed or withdrawn since, even to the same words, it's refused.
- Hidden or reversing letters can't be used to make words look different, because a contract already can't be locked with letters its PDF can't show. That's checked again before it's shared.

## The code

The likeliest attack is someone in the customer's mailbox. They'd get the portal link, and could sign. The code comes by another route, so the mailbox isn't enough.

- Six random digits, and a seventh that catches a typing mistake.
- **The portal never knows it.** What they type goes to Biscuit CRM, locked, with the signature. The page can say "check the digits" for a slip, but never whether a code is right, so there's nothing to guess against.
- One answer for each version of a contract. If the code is wrong, a person sees that, and has to ring them before letting them try again.
- Biscuit CRM never puts the code in an email it writes, and says why.

It proves they spoke to you, not who they are. If someone asks you for the code by email, ring the number you already have.

## What's kept

With the signature, and sealed with it: the name typed, the time by the portal's clock, the fingerprint, which access link was used and the address it was sent to, whether a code was used and matched, and who confirmed it and when. The PDF shows all of it in place of a drawing. Signatures already made on your own screen keep their seals.

The contract's history records it being asked for, answered, set aside, withdrawn and confirmed.

The contract leaves the portal when it's withdrawn or unlocked, or 30 days after it's confirmed. One that runs out can't be signed after its date, and leaves 30 days later. Like everything else there, it's locked for each device and can't be read from the portal's storage.

## Attacks, and what's left

| Attack | Defence | What's left |
| :--- | :--- | :--- |
| Someone in the customer's mailbox signs | The code, given another way | If you turn the code off, or give it to the wrong person, it works |
| Words changed after signing | The seal, checked every time it's opened | Someone who can edit Biscuit CRM's own database could make a new seal. The emailed PDF is the answer to that |
| Shown one thing, signs another | Same code draws the preview and the page; every sealed field is shown; nothing is cut | Someone who controls your Cloudflare account can change the page itself |
| An old signature used for a new version | The version is in the fingerprint, and Biscuit CRM checks its own record | None known |
| Another customer signs it | Separate storage for each customer, and the portal ID is in the fingerprint | A coding mistake, so it's tested |
| Another website presses Sign for them | Exact `Origin`, and a token that works once | None known |
| A stolen publishing token | It can't open a contract, or make up a signature: the key for replies is only inside the customer's locked copy | It can remove their access |
| "I never signed that" | Name, time, code and address, and the signed PDF in their mailbox | A typed name isn't proof of who typed it. For something large, sign in person or use a paid service that checks identity |
| "You made it up" | The PDF was emailed at the time, so both mail providers have a date for it | All of Biscuit CRM's own evidence is held by you, so by itself it proves little |
| Someone at the customer without the authority to sign | Biscuit CRM shows if the name isn't the one expected | You have to know who can sign for a company |

## Proving it

Everything here but the last line is an automated test, or has been done in Chrome.

- Every field that's sealed is on the page, checked by a test that adds a marker to each one.
- A contract one letter over the limit, or changed by cleaning in any way, is never shown.
- Signing after it's been unlocked, relocked with the same words, withdrawn or run out; twice; from two devices at once; and with another customer's reference, token and cookie.
- A marker in a staff contract, one kept on a single computer, a draft, and one nobody has picked: none of them reaches the portal.
- The portal's answer is the same for a right and a wrong code.
- Every signature made before this still matches its seal.
- On a real Cloudflare account, on 1 January 2027: a normal signing, and a wrong code, changed words, hidden characters, one too long and a private contract all refused. Six kinds of tampering afterwards each gave a warning.
- **Still to do:** somebody outside the project trying to forge a signature.

## Before you use it

If your portal was deployed before this, deploy it again: Biscuit CRM says so if it's too old. Self-hosted copies of Biscuit CRM need updating before a team uses this. An older copy would show the contract without the customer's signature.

Not planned: deeds, witnesses, more than one signer for the customer, drawing, checking identity documents, or suppliers and staff signing.
