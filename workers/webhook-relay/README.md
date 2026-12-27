# Biscuit webhook relay

A Cloudflare Worker that gives services like Stripe or a phone provider
somewhere to send events, without Biscuit running a database. Each business
deploys its own copy on its own Cloudflare account; the free tier covers
100,000 requests a day.

## What it does

- **POST `/in/<source>`** (for example `/in/stripe`): accepts an event only
  with a valid signature, `Biscuit-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`.
  Stripe's `Stripe-Signature` header uses the same scheme, so use the Stripe
  endpoint's signing secret (`whsec_...`) as `SIGNING_SECRET`.
  Timestamps older than 5 minutes, repeated signatures and bodies over 64 KB
  are refused. Accepted events are encrypted (AES-GCM) before being stored, and
  expire after 7 days if Biscuit never collects them.
- **POST `/in/<source>/<INBOUND_TOKEN>`**: for phone systems and other
  senders that can't sign requests (most can't). Only works if
  `INBOUND_TOKEN` is set (32+ characters); treat the whole URL as a secret and
  change the token if it leaks. Use `/in/phone/<token>` for incoming calls.
- **GET `/events`** and **DELETE `/events/<id>`**: Biscuit collects and
  acknowledges events with `Authorization: Bearer <PULL_TOKEN>`. Deleting is
  how an event is marked handled.

## Secrets

| Secret | What it is |
| --- | --- |
| `SIGNING_SECRET` | Shared with the sender. For Stripe, the endpoint's `whsec_...` secret. |
| `PULL_TOKEN` | A long random string Biscuit uses to collect events. |
| `STORAGE_KEY` | 32 random bytes, base64 (`openssl rand -base64 32`). Biscuit needs the same key to read events. |
| `INBOUND_TOKEN` | Optional. 32+ random characters (`openssl rand -hex 24`), for senders that can't sign. |

Keep `PULL_TOKEN` and `STORAGE_KEY` out of chat and email; enter them once in
Biscuit's settings.

## Deploy

See `wrangler.toml.example`. The code and its tests are in
`packages/storage/src/edgeWorkerRelay.ts` and `tests/edgeWorkerRelay.test.ts`.


## Unsubscribe links (marketing)

The relay also serves `GET/POST /u?c=<campaign>&e=<email>&t=<tag>` for one-click unsubscribe links in Biscuit campaigns. Opening the link shows a confirm page, and the POST stores an `unsubscribe` event for Biscuit to collect. Biscuit checks the tag with the campaign's own key before suppressing the address, so forged requests are ignored. Links also carry a signature (`s`) made with `STORAGE_KEY`, which the relay checks before storing anything; links without one, sent before 27 December 2026, are taken up to 100 a week. You don't need any extra settings for this. Redeploy the relay after updating Biscuit.
