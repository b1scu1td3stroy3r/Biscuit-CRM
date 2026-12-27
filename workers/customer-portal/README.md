# Customer portal

**Experimental, and not ready to use.** Biscuit can't publish to it yet, so there's nothing for a customer to see. Don't put real
customers on it. The design, and what it does and doesn't protect against, is in [customer-portal.md](../../docs/customer-portal.md).

A Cloudflare Worker, separate from the webhook relay, that will show a customer their own quotes, invoices and visits. This first part has
the sign-in links, devices and keys, and a page with the business's contact details.

## Try it on your own computer

Nothing goes to Cloudflare.

```bash
cd workers/customer-portal
cp wrangler.toml.example wrangler.toml
echo "PUBLISH_TOKEN=$(openssl rand -hex 32)" > .dev.vars
npx wrangler dev
```

## Deploy

1. Turn on two-factor sign-in for your Cloudflare account. Whoever controls it can change the portal's code, and nothing else here stops that.
2. `cp wrangler.toml.example wrangler.toml`, then `npx wrangler deploy`.
3. `bash set-keys.sh`. It makes the publishing token, and stops if Cloudflare's logs aren't turned off.
4. Open the Worker's **Observability** page in the dashboard and check nothing appears there after you visit the portal.

If the token gets out, delete `biscuit-portal-key.txt` and run `set-keys.sh` again. The old one stops working, and customers stay signed in.

## Addresses

| Address | Who | What it does |
| :--- | :--- | :--- |
| `GET /` | A signed-in device | The customer's page |
| `POST /sign-out` | A signed-in device | Signs it out |
| `GET /in/<link>` | Anyone with an unused link | A page with one button. Opening it uses nothing up |
| `POST /in/<link>` | Anyone with an unused link | Signs the device in and uses the link up |
| `GET, DELETE /api/customers/<id>` | Biscuit | Lists links and devices, or removes the customer |
| `PUT, DELETE /api/customers/<id>/access/<id>` | Biscuit | Adds a link, or removes a link or device |
| `PUT /api/customers/<id>/access/<id>/copy` | Biscuit | Replaces the locked copy for one link or device |

Biscuit's requests carry the publishing token. It can't read a copy or open a link.
