# Telephony

## Click to dial

**Call** turns the contact's number into international format (UK numbers
assumed: `07700 900123` becomes `+447700900123`) and opens it as a `tel:`,
`callto:` or `sip:` link, which the computer hands to its dialler or softphone
(Teams, a SIP app, a phone linked to the computer). Biscuit CRM times the call; on
**End call** it writes a call log (`callLogs`), adds a note to the contact and
updates their last-call fields. Numbers Biscuit CRM can't read are flagged on the
list rather than dialled.

To ring from the business's own number, or have Biscuit CRM answer it, see [phone-system.md](phone-system.md).

## During a call

The panel shows who it's with, what to know about them, and somewhere for notes and the next step. **Open their record**, **New quote**, **New invoice** and **Take a payment** open what you need, if you have those screens. The call and its notes are kept while you do: **Back to the call**, bottom left, returns to them. **End call and log it** saves it on the customer's record. Refreshing the page keeps the call and its notes, but stops recording and listening. Closing the tab or signing out loses them.

Biscuit CRM can't answer or hang up your phone. Do that on the phone, then end the call here.

## Incoming call pop-ups

Works with any phone system that can send a webhook when a call comes in
(4Com, RingCentral, 8x8, Twilio, a hosted PBX...):

1. Deploy the webhook relay (`workers/webhook-relay`) with an `INBOUND_TOKEN`.
2. In the phone system, send incoming-call webhooks to
   `https://<relay>/in/phone/<INBOUND_TOKEN>`.
3. In Biscuit CRM, Telephony → Incoming call pop-ups: enter the relay URL,
   `PULL_TOKEN` and `STORAGE_KEY`, then **Connect relay**.

While Biscuit CRM is open, it checks the relay every 5 seconds. It reads the
caller's number from the usual field names (`From`, `caller_number`, `cli`,
nested `from.phoneNumber` and so on), JSON or form-encoded, and matches it to a
contact by the last ten digits. A match pops **Open record**; an unknown
number offers **Add as new contact**. Calls reported as over remove their pop,
and outbound events are ignored. **Show a test pop-up** checks the screen side
without a real call.

If a call came in while Biscuit CRM was closed, it shows as a **Missed call** with
the time when you next open it, up to 7 days later. Every missed call also goes
on the ring-back list.

The relay settings are kept in this browser only.

Biscuit CRM's security policy lets it reach relays on `*.workers.dev`, the address
Cloudflare gives you. For a relay on your own domain, whoever hosts Biscuit CRM adds
that address to `NEXT_PUBLIC_CSP_CONNECT_EXTRA`; otherwise the browser blocks it
and Biscuit CRM says it can't reach the relay.

## Ringing people back

**Calls → Ring back** lists everyone who rang and didn't get through, longest wait
first. It needs the relay above. Someone who rings three times is on it once.

They come off when anyone logs a call where they spoke to them, when they ring
again and get through, or when someone presses **Dealt with**. **I'll do it** tells
colleagues you have it. **Text** and **WhatsApp** open your own app with the words
ready; you press send. The list is shared by team sync and is in the customer inbox too.

Under **Settings**, choose how many working hours you have to ring back. The hours
are the ones in Management → Business set-up, under ticket targets, or 9 to 5 on weekdays.

Biscuit CRM knows a call was missed if the phone system says so (`no-answer`, `missed`,
`voicemail`, `busy` and similar), or if it says a call ended and is one that says when
calls are answered. If it only ever says a phone is ringing, the list says it can't be sure.

In Marketing → Automations, **You miss a customer's call** can start an automation, and
**nobody has rung them back** can be checked. The ready-made one is *Never lose a missed
call*. It only starts for known customers, and only when the call was certainly missed.
**Somebody speaks to a customer on the phone** can start one too.

What the phone system said is kept, with the caller's number, until you delete Biscuit CRM's data.

## Calling campaigns

**Calls → Campaigns** is a list of people to ring, one after another. Choose who
(open leads, unanswered quotes, a group), write what to say, and share the list
between colleagues so nobody is rung twice. **Log it and ring the next** saves the call and
hands the next number to your phone. The warmest leads come first. Anyone who
doesn't answer comes back another day, up to the number of tries you set. It never rings
outside the campaign's hours, on bank holidays, or at weekends unless you allow it.

**Rules for sales calls in the UK.** You mustn't ring to sell to anyone who has asked
you not to, or to a number on the [TPS or CTPS](https://www.tpsonline.org.uk) unless
they've told you they're happy to be called ([ICO guidance](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guide-to-pecr/electronic-and-telephone-marketing/telephone-marketing/)).
In Canada, Australia and New Zealand it names that country's do-not-call list instead.
Biscuit CRM can't search the registers, so someone has to confirm the list has been checked.
It asks again after 28 days, or when people are added. Tick **They asked not to be
called again** on any call and that person is left out of every sales campaign.

There's no predictive or parallel dialling. Those ring more people than there's
someone to talk to, which causes the silent and abandoned calls that Ofcom can act against.

## Figures

**Calls → Figures** shows calls made and taken, how many got through, time talking,
missed callers and how long they waited, when people pick up, and what was invoiced
within 30 days of speaking to someone. That last one is credited to whoever spoke to
them last, and doesn't prove the call was why. People see their own calls; anyone who
manages people sees theirs as well; directors see everyone's.

## Recording

**Record call** appears on the live call console. Before it starts, the
person confirms they've told the other party the call is recorded (UK rules
require callers to be told).

The browser records the microphone and, if the person shares it, the
computer's sound (Chrome and Edge offer "Share system audio" or "Share tab
audio"). That captures both sides when the call is on a softphone or Teams on
the same computer. On a desk phone, only the microphone is heard, and the
screen says so. Recordings save to the business's own cloud: Google Drive
(`Biscuit Call Recordings` folder) or OneDrive (Biscuit CRM's app folder,
`Recordings`). If neither is connected, or the upload fails, the file
downloads to the computer instead so it isn't lost. The link goes into the
call log and the contact's notes. You're on the left of a recording and they're on
the right.

To have the call written down and marked as well, see
[call-intelligence.md](call-intelligence.md).
