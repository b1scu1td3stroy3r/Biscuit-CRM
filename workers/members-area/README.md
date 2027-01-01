# Members' area

**Experimental.** Nobody outside the project has tried to break in yet. How to use it is in [courses-for-customers.md](../../docs/courses-for-customers.md). The design, and what it does and doesn't protect against, is in [customer-courses.md](../../docs/customer-courses.md).

A Cloudflare Worker, separate from the webhook relay and the customer portal, that shows people the courses they've been given or have bought.

## Try it on your own computer

Nothing goes to Cloudflare.

```bash
cd workers/members-area
cp wrangler.toml.example wrangler.toml
echo "PUBLISH_TOKEN=$(openssl rand -hex 32)" > .dev.vars
npx wrangler dev
```

## Deploy

You need [Node.js](https://nodejs.org) 22 or later.

1. Turn on two-factor sign-in for your Cloudflare account. Whoever controls it can change the code and read the courses, and nothing else here stops that.
2. `cp wrangler.toml.example wrangler.toml`, then `npx wrangler deploy`.
3. `bash set-keys.sh`. It makes the publishing token, and stops if Cloudflare's logs aren't turned off.
4. In Biscuit CRM, open Marketing → **Courses** and paste in the address and the token. Then delete `biscuit-members-key.txt`.
5. To try selling a course, add Stripe's signing secret: [the steps](../../docs/courses-for-customers.md#selling-a-course).

If the token gets out, delete `biscuit-members-key.txt` if it's still there and run `set-keys.sh` again. The old one stops working, and members stay signed in.

## Addresses

| Address | Who | What it does |
| :--- | :--- | :--- |
| `GET /` | A signed-in device | What they can open |
| `GET /c/<course>`, `GET /c/<course>/<lesson>` | A signed-in device, if they can open that course | The course, or a lesson |
| `POST /c/<course>/<lesson>` | The same | Marks the lesson as finished |
| `GET /c/<course>/<lesson>/f/<file>` | The same, if it's in that lesson | A picture, or a file to download |
| `POST /ask/<course>/<lesson>` | The same | Sends the business a question, locked |
| `GET, POST /certificate/<course>` | The same, once every lesson's done | A certificate with the name they type, which isn't kept |
| `POST /sign-out` | A signed-in device | Signs it out |
| `GET, POST /new-link` | Anyone | Asks for a new link. The answer is the same whoever asks |
| `GET /in/<link>` | Anyone with an unused link | A page with one button. Opening it uses nothing up |
| `POST /in/<link>` | Anyone with an unused link | Signs the device in and uses the link up |
| `GET /buy/<course>` | Anyone, if it's for sale | What's in it, what it costs, and a form to order it |
| `POST /buy/<course>` | The same | Makes an order. It opens nothing |
| `GET /pay/<order>` | The browser that ordered it | The total, and a link to Stripe's page |
| `GET /bought` | Anyone | Where Stripe sends people afterwards. It proves nothing |
| `POST /refund/<order>` | The browser that ordered it | Asks the business for the money back |
| `POST /stripe` | Stripe, signed | Says an order has been paid. The only thing that opens a course somebody's bought |
| `GET /api/courses` | Biscuit CRM | What's published, with a fingerprint of each to spot a change |
| `PUT, DELETE /api/courses/<id>` | Biscuit CRM | Publishes a course, or takes it down |
| `GET /api/courses/<id>/files`, `PUT, DELETE /api/courses/<id>/files/<id>` | Biscuit CRM | Its pictures and files, each named by the fingerprint of what's in it |
| `GET, DELETE /api/questions…` | Biscuit CRM | What people have asked about lessons |
| `GET, DELETE /api/members/<id>` | Biscuit CRM | Someone's devices, courses and finished lessons, or removes them |
| `PUT, DELETE /api/members/<id>/access/<id>` | Biscuit CRM | Adds a link, or removes a link or device |
| `PUT, DELETE /api/members/<id>/courses/<id>` | Biscuit CRM | Lets them open a course until a time or for good, or ends it now |
| `GET /api/stripe` | Biscuit CRM | Whether it can hear from Stripe |
| `PUT /api/paid` | Biscuit CRM | A payment Stripe couldn't tell it about |
| `GET, DELETE /api/sales…` | Biscuit CRM | What's been sold since last time |
| `PUT /api/members/<id>/orders/<id>` | Biscuit CRM | Notes that it has the buyer's name (which is then deleted), has sent their confirmation, or has refunded them |
| `GET, DELETE /api/inbox…` | Biscuit CRM | People asking for a new link |

Biscuit CRM's requests carry the publishing token. A member is a random ID here: no names or email addresses are kept with it, apart from a buyer's, which is locked until Biscuit CRM collects it and then deleted.
