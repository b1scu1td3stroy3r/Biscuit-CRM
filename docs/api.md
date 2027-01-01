# The API: connecting your own apps

For your own code, or a tool such as Zapier or Make. Look up customers, quotes, invoices and stock, and add customers, notes and tasks. To be told when something happens, use [webhooks](webhooks.md) instead of asking again and again.

It's free, and there's no app store: you make a key, and your code uses it.

## How it works

```
your code  →  your relay (your Cloudflare account)  ⇄  Biscuit, open on your computer
```

There's no Biscuit CRM server holding your records, so Biscuit CRM itself answers. **It has to be open, and past its passcode, on the computer the key was made on.** With Biscuit CRM on screen, an answer usually takes a few seconds. In a tab you're not looking at, browsers slow it down, so it can take a minute. If Biscuit CRM is closed, your request waits up to a day and is done when it's next opened.

## Setting it up

1. Connect your [relay](../workers/webhook-relay/README.md). If you set it up before the API was added, deploy it again.
2. Biscuit CRM: **Marketing → Automations → Let other apps in → New key**. The MD or IT can.
3. Say which app it's for, tick only what it needs, and copy the key. It's shown once.

Make a key for each app, so you can remove one without breaking the rest. **Treat a key like a password.** Keep it on a server or in your automation tool's secret store, never in a web page or on GitHub. Browsers are refused on purpose.

## Your first request

```bash
curl https://biscuit-relay.example.workers.dev/api/v1/customers?limit=2 \
  -H "Authorization: Bearer $BISCUIT_KEY"
```

```json
{
  "data": [{ "id": "01a2…", "account_number": "ACC-7F3K", "name": "Sam Example", "company": "Example Ltd", "company_number": null,
             "stage": "Lead", "source": "Website", "deal_value": 500, "account_manager": "Ann",
             "created_at": "2027-01-04T09:00:00.000Z", "updated_at": "2027-01-05T10:00:00.000Z" }],
  "has_more": true,
  "next_after": "01a2…"
}
```

## What you can do

| Request | Needs | |
| :--- | :--- | :--- |
| `GET /api/v1/customers` | `customers:read` | Filter: `stage` |
| `GET /api/v1/customers/<id>` | `customers:read` | |
| `POST /api/v1/customers` | `customers:write` | `name` or `company`, and any of `email`, `phone`, `website`, `address`, `source`, `note`. They start as a Lead |
| `PATCH /api/v1/customers/<id>` | `customers:write` | Any of `name`, `company`, `email`, `phone`, `website`, `address` |
| `POST /api/v1/customers/<id>/notes` | `customers:write` | `text` |
| `GET /api/v1/quotes`, `/quotes/<id>` | `quotes:read` | Filter: `status`. One quote has its `lines` |
| `GET /api/v1/invoices`, `/invoices/<id>` | `invoices:read` | Filter: `status`. One invoice has its `lines` and `payments` |
| `GET /api/v1/stock`, `/stock/<id>` | `stock:read` | Filter: `sku` |
| `POST /api/v1/tasks` | `tasks:write` | `title`, and any of `due_date`, `customer_id`, `priority` (Low, Medium, High, Critical) |

- **Invoice statuses:** `draft`, `issued`, `sent`, `part_paid`, `paid`, `void`. **Quote statuses:** `draft`, `awaiting_approval`, `approved`, `sent`, `accepted`, `declined`, `converted`, `superseded`.
- **Money** is a number in the currency given. `total` includes VAT.
- **Contact details** (email, phone, website, address, marketing consent) only come if the key was made with them.
- **Never sent:** costs, margins, notes, your own fields, and anything locked.
- **A key sees every record of the kinds you ticked,** not only yours.
- **An email address that's already there can't be changed,** because invoices go to it. A person has to do that in Biscuit CRM.
- **Nothing can be deleted,** and quotes, invoices and stock can't be changed.

New fields may be added, so ignore any you don't know.

## Lists

`limit` is 1 to 100, and 50 if you leave it out. For the next page, send `after` with the `next_after` you were given, until `has_more` is false. `updated_since=2027-01-31T09:00:00Z` gives only what's changed since then. Records that have never been changed since they were imported may have no date, and aren't included.

## If Biscuit CRM doesn't answer in 20 seconds

You get `202` and an address to ask later:

```json
{ "request_id": "…", "status": "waiting", "url": "https://…/api/v1/requests/…", "message": "…" }
```

`GET` that address with the same key. It's `202` until Biscuit CRM has answered, then you get the answer exactly as it would have been, with its own status. Answers are kept for an hour. **A `202` for a `POST` or `PATCH` means it will be done, so don't send it again.**

## Sending something twice

If your connection drops, you can't tell whether a customer was added. Put an `Idempotency-Key` on anything that changes a record, such as an order number, and send it again safely: you get the first answer back and nothing's done twice. Keys are remembered for two days, for the last 500 changes.

```python
import json, os, time, urllib.request

BASE = os.environ["BISCUIT_RELAY"] + "/api/v1"

def ask(method, path, body=None, once=None):
    req = urllib.request.Request(path if path.startswith("https://") else f"{BASE}/{path}", method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {os.environ['BISCUIT_KEY']}", "Content-Type": "application/json", "User-Agent": "my-shop/1"})
    if once: req.add_header("Idempotency-Key", once)
    with urllib.request.urlopen(req, timeout=40) as res:   # raises HTTPError for 4xx and 5xx
        answer = json.load(res)
        waiting = res.status == 202
    if waiting:
        time.sleep(60)
        return ask("GET", answer["url"])
    return answer

customer = ask("POST", "customers", {"name": "Sam Example", "email": "sam@example.com", "source": "Shop"}, once="order-10042")
ask("POST", "tasks", {"title": "Ring about their order", "customer_id": customer["id"]}, once="order-10042-task")
```

```js
const ask = (path, options = {}) => fetch(`${process.env.BISCUIT_RELAY}/api/v1/${path}`, {
  ...options,
  headers: { Authorization: `Bearer ${process.env.BISCUIT_KEY}`, 'Content-Type': 'application/json', ...options.headers },
});

let after = '';
do {
  const res = await ask(`invoices?status=issued&limit=100${after && `&after=${after}`}`);
  if (res.status !== 200) throw new Error(`${res.status}: ${await res.text()}`);
  const page = await res.json();
  for (const i of page.data) console.log(i.number, i.customer_name, i.owed);
  after = page.next_after;
} while (after);
```

## When something's wrong

```json
{ "error": { "code": "bad_field", "message": "\"stage\" can't be set. You can send: …" } }
```

| Status | Why |
| :--- | :--- |
| 400 | The address, filter or JSON can't be read |
| 401 | The key's missing, wrong or removed |
| 403 | This key isn't allowed to do that, or it was a browser |
| 404 | There's nothing there |
| 409 | `already_there`: a customer has that email address, and `customer_id` says who. `email_kept`: see above. `key_reused`: that Idempotency-Key was for something else |
| 413 | Over 16 KB sent, or too much for one answer |
| 422 | A field is missing, isn't one you can set, or has something in it that doesn't fit |
| 429 | Over 60 a minute or 5,000 a day for this key |
| 503 | 50 requests are already waiting. Biscuit CRM is busy, or isn't open on the computer that answers. Try again in a minute |

## Zapier and Make

Neither has a ready-made Biscuit CRM app. In Zapier use **Webhooks by Zapier → Custom Request**, which needs a paid Zapier plan; in Make use **HTTP → Make a request**. Put in the address, the method, the `Authorization` header and the JSON.

## What's kept where

- **The key:** a SHA-256 fingerprint on your relay. The key itself isn't kept anywhere, so if it's lost, make another.
- **On the relay:** requests and answers on their way, encrypted. Requests go once answered or after a day, and answers after an hour. Cloudflare can restore deleted data for up to 30 days, still encrypted.
- **On the computer that answers:** the list of keys, the last 100 requests, and recent answers to changes. They aren't in backups or shared through team sync. On a new computer, make new keys and remove the old ones.
- **With the other app:** whatever you let it have. You're responsible for people's details once they're there.

The code is in `packages/storage/src`: `apiRelay.ts` for the relay's side and `apiDesk.ts` for Biscuit CRM's.
