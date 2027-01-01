# Customer portal

**Experimental.** Nobody outside the project has tried to break in yet, so use made-up customers only. The design, and what it does and doesn't protect against, is in [customer-portal.md](../../docs/customer-portal.md).

A Cloudflare Worker, separate from the webhook relay, that shows a customer their own quotes, invoices and visits, and holds a conversation with them. Suppliers can have a page with their purchase orders.

## Try it on your own computer

Nothing goes to Cloudflare.

```bash
cd workers/customer-portal
cp wrangler.toml.example wrangler.toml
echo "PUBLISH_TOKEN=$(openssl rand -hex 32)" > .dev.vars
npx wrangler dev
```

## Deploy

You need [Node.js](https://nodejs.org) 22 or later.

1. Turn on two-factor sign-in for your Cloudflare account. Whoever controls it can change the portal's code, and nothing else here stops that.
2. `cp wrangler.toml.example wrangler.toml`, then `npx wrangler deploy`.
3. `bash set-keys.sh`. It makes the publishing token, and stops if Cloudflare's logs aren't turned off.
4. In Biscuit CRM, go to Customer Services → Customer portal. Paste the portal's address and the token from `biscuit-portal-key.txt`, press **Connect**, then delete that file. Do the same on each computer that should keep pages up to date.
5. Open the Worker's **Observability** page in the dashboard and check nothing appears there after you visit the portal.

If the token gets out, delete `biscuit-portal-key.txt` if it's still there, run `set-keys.sh` again, and connect Biscuit CRM with the new one. The old one stops working, and customers stay signed in.

## Addresses

| Address | Who | What it does |
| :--- | :--- | :--- |
| `GET /` | A signed-in device | The customer's page |
| `POST /sign-out` | A signed-in device | Signs it out |
| `POST /answer`, `POST /message` | A signed-in device | Says yes or no to a quote, or sends a message |
| `POST /order/check`, `POST /order` | A signed-in device | Shows what an order comes to, then sends it. Only for customers you've let order |
| `POST /talk` | A signed-in device | Writes in the conversation, with a file if there is one |
| `GET /file/<id>` | A signed-in device | Downloads a file that's in that device's own copy |
| `GET, POST /new-link` | Anyone | Asks for a new link. The answer is the same whoever asks |
| `GET /in/<link>` | Anyone with an unused link | A page with one button. Opening it uses nothing up |
| `POST /in/<link>` | Anyone with an unused link | Signs the device in and uses the link up |
| `GET, DELETE /api/customers/<id>` | Biscuit CRM | Lists links and devices, or removes the customer |
| `PUT, DELETE /api/customers/<id>/access/<id>` | Biscuit CRM | Adds a link, or removes a link or device |
| `PUT /api/customers/<id>/access/<id>/copy` | Biscuit CRM | Replaces the locked copy for one link or device |
| `GET /api/customers/<id>/files`, `GET, PUT, DELETE …/files/<id>` | Biscuit CRM | Puts locked files there, collects the customer's, or removes one |
| `GET, DELETE /api/customers/<id>/talks…` | Biscuit CRM | Collects what a customer wrote in a conversation |
| `GET, DELETE /api/customers/<id>/sends…`, `DELETE …/answers/<quote>` | Biscuit CRM | Collects what a customer sent, or lets them answer a quote again |
| `GET, DELETE /api/customers/<id>/orders…` | Biscuit CRM | Collects orders. Separate, so an older Biscuit CRM can't delete one it doesn't understand |
| `GET, DELETE /api/inbox…` | Biscuit CRM | Which customers have sent something, and requests for new links |

Biscuit CRM's requests carry the publishing token. It can't read a copy or open a link.
