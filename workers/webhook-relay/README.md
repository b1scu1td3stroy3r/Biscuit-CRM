# Biscuit CRM webhook relay

A Cloudflare Worker that gives services like Stripe or a phone provider
somewhere to send events, without Biscuit CRM running a database. Each business
deploys its own copy on its own Cloudflare account. It fits the free plan, which
allows 100,000 requests a day. Biscuit CRM checks every 5 seconds while it's on
screen, about 6,000 requests for each computer over an 8-hour day.

## What it does

- **POST `/in/<source>`** (for example `/in/stripe`): accepts an event only
  with a valid signature, `Biscuit-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`.
  Stripe's `Stripe-Signature` header uses the same scheme, so use the Stripe
  endpoint's signing secret (`whsec_...`) as `SIGNING_SECRET`.
  Timestamps older than 5 minutes, repeated signatures and bodies over 64 KB
  are refused. Accepted events are encrypted (AES-GCM) before being stored, and
  expire after 7 days if Biscuit CRM never collects them.
- **POST `/in/<source>/<INBOUND_TOKEN>`**: for phone systems and other
  senders that can't sign requests (most can't). Only works if
  `INBOUND_TOKEN` is set (32+ characters); treat the whole URL as a secret and
  change the token if it leaks. Use `/in/phone/<token>` for incoming calls.
- **`/f/<form>`**: your website forms, open to anyone. Biscuit CRM publishes them with
  `PUT /forms/<form>` and collects what's sent with `GET /submissions`, both with
  `PULL_TOKEN`. Visitors' addresses are counted to limit spam, as a keyed hash that
  expires after 10 minutes. The pages have no scripts.
- **`/help`**: your help articles, open to anyone, with a search and "Did this help?". No scripts, and searches aren't kept. Biscuit CRM
  publishes with `PUT /articles/<id>` and reads the counts with `GET /articles`, both with `PULL_TOKEN`. To take one answer a day from
  each address, a keyed hash of the address is kept for a day.
- **GET `/visits`**: how often each form and booking page was opened, with `PULL_TOKEN`. It's a total for each day and
  each place people came from (a name in the link, or the website that linked), kept 190 days. Nothing about the visitor is kept.
  When two versions of a form are being tried, there's also a total for each version. No cookies are set.
- **`/b/<form>`**: meeting booking, for forms that have it on. No scripts. Biscuit CRM sends the calendar's busy
  times with `PUT /forms/<form>/busy` and `PULL_TOKEN`. A booking's time is kept until a day after it, so it
  can't go twice; who booked goes to `/submissions` like a form.
- **`/m/<subscription>/<link>`**: a person's own page to subscribe, then see or end it. No scripts. Biscuit CRM offers one with
  `PUT /subscriptions/<id>` and asks what's happened with `GET /subscriptions`, both with `PULL_TOKEN`. When someone subscribed and
  ended it is kept for good, so a cancellation can't run out. The customer's name isn't kept here.
- **`/go/<funnel>/<page>`**: pages people go through in order. No scripts or cookies. Biscuit CRM publishes them with
  `PUT /funnels/<funnel>` and `PULL_TOKEN`. Each page's openings join `/visits`, and a form in one goes to `/submissions`
  as usual. `/go/<funnel>/out` counts the last button, then sends people to the address you published, and nowhere else.
- **`/s/<survey>/<link>`**: customer surveys. No scripts. Biscuit CRM publishes them with `PUT /surveys/<survey>`
  and `PULL_TOKEN`, and signs each customer's link with `STORAGE_KEY`. Opening a link does nothing, as email
  scanners do that; the first answers sent are kept, and join `/submissions`.
- **`/c/<form>`**: live chat, for forms that have it on. `/c/<form>/widget.js` is the button for your
  website, and costs one request each time a page with it is opened. Visitors and Biscuit CRM each keep a
  WebSocket open, which costs nothing while it's quiet. Biscuit CRM gets a one-use pass for its own from
  `POST /chats/ticket`, with `PULL_TOKEN`. When a chat ends it joins `/submissions`. If the form has automatic replies on,
  your help articles answer first, here on the relay. Nothing's sent to anyone else.
- **POST `/out`**: passes one of Biscuit CRM's webhooks on to the address you chose ([docs/webhooks.md](../../docs/webhooks.md)),
  with `PULL_TOKEN`. Only to public `https://` addresses, without following redirects. Nothing is stored, and Biscuit CRM
  is told only the other app's status number.
- **`/team/…`**: quicker messages and calls for your team ([docs/messages.md](../../docs/messages.md)). `GET /team/key` gives Biscuit CRM
  the team's key, with `PULL_TOKEN`; colleagues get it through your shared space. It opens only a WebSocket that says "there's something
  new" and passes on call set-up, and `POST /team/turn`, below. It can't read enquiries, calls or anything else here. Nothing is kept.
- **POST `/bot/<id>`**: lets one of your programs post in Messages, with that bot's own token. Biscuit CRM collects the posts from
  `/botposts` with `PULL_TOKEN`. They're encrypted while waiting, and go after 7 days.
- **`/api/v1/…`**: lets your other apps look things up in Biscuit CRM and add to it ([docs/api.md](../../docs/api.md)), each with a key of its
  own. The relay keeps a fingerprint of each key, never the key. Biscuit CRM adds and removes them at `/apikeys/<id>`, and collects and answers
  requests at `/apirequests`, with `PULL_TOKEN`. Requests are encrypted, and wait up to a day for Biscuit CRM; answers go after an hour.
- **`/phone/…`**: the phone system ([docs/phone-system.md](../../docs/phone-system.md)). Twilio asks what to do with each call and text, and each request has to be
  signed with your account's auth token. Biscuit CRM saves the plan with `PUT /phone/plan`, sends texts, starts calls and fetches voicemails, with `PULL_TOKEN`.
- **GET `/events`** and **DELETE `/events/<id>`**: Biscuit CRM collects and
  acknowledges events with `Authorization: Bearer <PULL_TOKEN>`. Deleting is
  how an event is marked handled.

## Secrets

| Secret | What it is |
| --- | --- |
| `SIGNING_SECRET` | Shared with the sender. For Stripe, the endpoint's `whsec_...` secret. |
| `PULL_TOKEN` | A long random string Biscuit CRM uses to collect events. |
| `STORAGE_KEY` | 32 random bytes, base64 (`openssl rand -base64 32`). Biscuit CRM needs the same key to read events. |
| `INBOUND_TOKEN` | Optional. 32+ random characters (`openssl rand -hex 24`), for senders that can't sign. |
| `STRIPE_WEBHOOK_SECRET` | Optional. From Stripe, for a webhook sent to `/stripe`, to sell places at [events](../../docs/events.md#taking-payment). |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | Optional. From your Twilio account, for the [phone system](../../docs/phone-system.md). |
| `TURN_KEY_ID`, `TURN_KEY_API_TOKEN` | Optional. A Cloudflare TURN key, for calls between networks that block direct ones. |

Keep `PULL_TOKEN` and `STORAGE_KEY` out of chat and email; enter them once in
Biscuit CRM's settings.

## Deploy

You need a free Cloudflare account, Node.js 22 or later, and a copy of this
repository. In `workers/webhook-relay`:

1. `cp wrangler.toml.example wrangler.toml`
2. `npx wrangler login`
3. **Check your public name first.** Your relay's address ends in a name for your
   whole Cloudflare account, and it's in the link of every form you share.
   Cloudflare can make it from your email address. In the dashboard, open
   Compute → Workers & Pages and look at **Subdomain** under Account details. Change it
   there if you don't want it seen. It's easiest now, because changing it later
   breaks links you've shared.
4. `npx wrangler deploy`. It prints your relay's address, ending in `.workers.dev`.
5. `bash set-keys.sh`, or `bash set-keys.sh --phone` if a phone system will use it too
   (Git Bash on Windows). It makes the keys, gives them to Cloudflare and saves the
   ones you need in `biscuit-relay-keys.txt` in your home folder.
   For Stripe, then run `npx wrangler secret put SIGNING_SECRET` and paste its `whsec_...`.
6. In Biscuit CRM, Marketing → Website forms (or Telephony → Incoming call pop-ups):
   enter the address, `PULL_TOKEN` and `STORAGE_KEY`, then **Connect**. One is enough
   for both.
7. Delete `biscuit-relay-keys.txt`.

**Deployed one before 27 December 2026?** Browsers couldn't read it, and it kept
events in Workers KV. Copy `wrangler.toml.example` again and deploy; your
secrets stay. You can then delete the old KV namespace.

**Deployed one before 29 December 2026?** Deploy it again to take bookings and payment for [events](../../docs/events.md), and for the [API](../../docs/api.md) and the [phone system](../../docs/phone-system.md).

**Turn Cloudflare's logs off if you deployed one before this was added.** Your `wrangler.toml` is your
own copy, so it won't change by itself. Add this to the end and deploy again:

```toml
[observability]
enabled = false
```

Then open the Worker's **Observability** page in the dashboard and check nothing new appears. Anything
already logged goes within 7 days.

## A call relay (optional)

Only needed if calls in Messages say they couldn't connect.

1. In the Cloudflare dashboard, open **Realtime → TURN Server** and create a key. Save its ID and secret: the secret is only shown once.
2. `npx wrangler secret put TURN_KEY_ID`, and paste the ID.
3. `npx wrangler secret put TURN_KEY_API_TOKEN`, and paste the secret.

Biscuit CRM asks for a pass that lasts 12 hours at the start of each call, up to 500 a day. Cloudflare includes 1,000 GB a month, then
charges $0.05 a GB (checked 27 December 2026). It needs a payment method if you go over, so set a billing alert.

## What Cloudflare keeps

- **Logs:** Cloudflare can log each request's address and the visitor's IP address for up to 7 days. Unsubscribe links
  have the customer's email in the address, and booking, survey and `/in/` links have a secret in it.
  Cloudflare hides some of these, but says not to rely on it. The settings above turn the logs off, and
  `set-keys.sh` won't make keys until they are.
- **Deleted data:** Cloudflare can restore this kind of storage to any point in the past 30 days. So
  something Biscuit CRM has collected, or that ran out, can still be recovered by whoever controls your
  Cloudflare account for up to 30 days more. There's no setting to turn that off.
- **What's readable in storage:** enquiries, bookings' details, survey answers, chats, bots' posts, calls, payment events,
  unsubscribes and busy times are encrypted with `STORAGE_KEY`, which isn't kept with them. Your published forms,
  surveys and help articles, the times that are booked, and daily counts aren't.
- Whoever controls the Cloudflare account can change the relay's code, so turn on two-factor sign-in.

Events wait in a SQLite-backed Durable Object, encrypted. The code and its tests
are in `packages/storage/src/edgeWorkerRelay.ts`, `formRelay.ts`, `chatRelay.ts`, `bookingRelay.ts`, `surveyRelay.ts`, `funnelRelay.ts`, `helpRelay.ts`, `teamRelay.ts`, `relayStore.ts` and
`tests/edgeWorkerRelay.test.ts`, `tests/webForms.test.ts`, `tests/liveChat.test.ts`, `tests/bookings.test.ts`, `tests/surveys.test.ts`, `tests/funnels.test.ts`, `tests/teamRelay.test.ts`, `tests/relayStore.test.ts`.


## Unsubscribe links (marketing)

The relay also serves `GET/POST /u?c=<campaign>&e=<email>&t=<tag>` for one-click unsubscribe links in Biscuit CRM campaigns. Opening the link shows a confirm page, and the POST stores an `unsubscribe` event for Biscuit CRM to collect. Biscuit CRM checks the tag with the campaign's own key before suppressing the address, so forged requests are ignored. Links also carry a signature (`s`) made with `STORAGE_KEY`, which the relay checks before storing anything; links without one, sent before 27 December 2026, are taken up to 100 a week. You don't need any extra settings for this. Redeploy the relay after updating Biscuit CRM.
