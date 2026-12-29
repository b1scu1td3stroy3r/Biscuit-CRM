# Webhooks: telling other apps

When something happens in Biscuit CRM, send a message to Zapier, Make, or your own code. For example: add each paid invoice to a spreadsheet, or post to a chat when a quote is accepted.

Marketing → Automations → **Tell other apps**. The MD or IT can set them up.

## Setting one up

1. Connect your [webhook relay](../workers/webhook-relay/README.md). If you set it up before webhooks were added, deploy it again.
2. In the other app, make a webhook trigger and copy its address. In Zapier it's **Webhooks by Zapier → Catch Hook**; in Make, **Webhooks → Custom webhook**.
3. In Biscuit CRM, choose **New webhook**, paste the address and tick what to send. You see an example of each message.
4. **Send a test**. It has `"test": true` and made-up details.
5. **Switch on**. Only what happens from then on is sent.

It runs on the computer that switched it on, while Biscuit CRM is open there, and catches up when it's opened again. If more than 25 things happen at once, such as after an import, nothing goes until you say so.

## What's in a message

```json
{
  "id": "78c5c4de-fe94-415b-9560-7820592a9455",
  "event": "invoice.paid",
  "created": "2026-12-27T15:36:24.169Z",
  "data": {
    "invoice_id": "…", "number": "INV-0003", "customer_id": "…", "customer_name": "Willow Nursery",
    "currency": "GBP", "total": 556.8, "vat": 92.8, "owed": 0,
    "issue_date": "2026-11-19", "due_date": "2026-12-03", "paid_date": "2026-12-27"
  }
}
```

| Event | When |
|---|---|
| `customer.added` | A customer or lead is added |
| `quote.sent`, `quote.accepted` | Each version of a quote counts |
| `invoice.issued`, `invoice.paid`, `invoice.overdue` | Not drafts, void invoices, or ones moved in from another system |
| `ticket.opened`, `ticket.resolved` | A customer ticket |

Email addresses and phone numbers are only included if you tick the box. Notes, addresses, what was bought and what a customer wrote in a ticket are never sent. New fields may be added, so ignore any you don't know.

## For developers

Each message is a `POST` with JSON, and these headers:

- `Biscuit-Event`: the event's name
- `Biscuit-Delivery`: the message's ID, the same as `id`
- `Biscuit-Signature`: `t=<unix seconds>,v1=<hex>`, where `v1` is the HMAC-SHA256 of `<t>.<body>` with your signing secret. **Copy the signing secret** is under the webhook.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function fromBiscuit(rawBody, header, secret) {
  const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? '') ?? [];
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const good = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return timingSafeEqual(Buffer.from(good), Buffer.from(v1));
}
```

Check it against the raw body, before parsing. Answer with any 2xx within 10 seconds. **The same message can arrive twice**, so remember each `id` and ignore repeats. They can also arrive out of order.

If there's no answer, or it's 408, 425, 429 or 5xx, Biscuit CRM tries again after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours. Any other answer stops that message until someone presses **Try again**. `410` switches the webhook off.

## Why through the relay?

Biscuit CRM's pages aren't allowed to send to other sites, so that a script that got into a page couldn't take data out. The relay runs on the business's own Cloudflare account. It passes each message on and stores nothing.

The address and signing secret are kept on that one computer. They aren't in backups or shared through team sync.

The code is in `packages/storage/src`: `webhooks.ts`, `webhookSender.ts` and `outRelay.ts`.

## The other way round

To look things up in Biscuit CRM, or add customers, notes and tasks, use the [API](api.md).
