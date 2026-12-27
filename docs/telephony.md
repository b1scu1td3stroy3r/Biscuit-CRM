# Telephony

## Click to dial

**Call** turns the contact's number into international format (UK numbers
assumed: `07700 900123` becomes `+447700900123`) and opens it as a `tel:`,
`callto:` or `sip:` link, which the computer hands to its dialler or softphone
(Teams, a SIP app, a phone linked to the computer). Biscuit times the call; on
**End call** it writes a call log (`callLogs`), adds a note to the contact and
updates their last-call fields. Numbers Biscuit can't read are flagged on the
list rather than dialled.

## Incoming call pop-ups

Works with any phone system that can send a webhook when a call comes in
(4Com, RingCentral, 8x8, Twilio, a hosted PBX...):

1. Deploy the webhook relay (`workers/webhook-relay`) with an `INBOUND_TOKEN`.
2. In the phone system, send incoming-call webhooks to
   `https://<relay>/in/phone/<INBOUND_TOKEN>`.
3. In Biscuit, Telephony → Incoming call pop-ups: enter the relay URL,
   `PULL_TOKEN` and `STORAGE_KEY`, then **Connect relay**.

While Biscuit is open, it checks the relay every 5 seconds. It reads the
caller's number from the usual field names (`From`, `caller_number`, `cli`,
nested `from.phoneNumber` and so on), JSON or form-encoded, and matches it to a
contact by the last ten digits. A match pops **Open record**; an unknown
number offers **Add as new contact**. Calls reported as over remove their pop,
and outbound events are ignored. **Show a test pop-up** checks the screen side
without a real call.

If a call came in while Biscuit was closed, it shows as a **Missed call** with
the time when you next open it, up to 7 days later.

The relay settings are kept in this browser only.

Biscuit's security policy lets it reach relays on `*.workers.dev`, the address
Cloudflare gives you. For a relay on your own domain, whoever hosts Biscuit adds
that address to `NEXT_PUBLIC_CSP_CONNECT_EXTRA`; otherwise the browser blocks it
and Biscuit says it can't reach the relay.

## Recording

**Record call** appears on the live call console. Before it starts, the
person confirms they've told the other party the call is recorded (UK rules
require callers to be told).

The browser records the microphone and, if the person shares it, the
computer's sound (Chrome and Edge offer "Share system audio" or "Share tab
audio"). That captures both sides when the call is on a softphone or Teams on
the same computer. On a desk phone, only the microphone is heard, and the
screen says so. Recordings save to the business's own cloud: Google Drive
(`Biscuit Call Recordings` folder) or OneDrive (Biscuit's app folder,
`Recordings`). If neither is connected, or the upload fails, the file
downloads to the computer instead so it isn't lost. The link goes into the
call log and the contact's notes. You're on the left of a recording and they're on
the right.

To have the call written down and marked as well, see
[call-intelligence.md](call-intelligence.md).
