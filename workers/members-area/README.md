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

1. Turn on two-factor sign-in for your Cloudflare account. Whoever controls it can change the code and read the courses, and nothing else here stops that.
2. `cp wrangler.toml.example wrangler.toml`, then `npx wrangler deploy`.
3. `bash set-keys.sh`. It makes the publishing token, and stops if Cloudflare's logs aren't turned off.
4. In Biscuit CRM, open Marketing → **Courses** and paste in the address and the token. Then delete `biscuit-members-key.txt`.

If the token gets out, delete `biscuit-members-key.txt` if it's still there and run `set-keys.sh` again. The old one stops working, and members stay signed in.

## Addresses

| Address | Who | What it does |
| :--- | :--- | :--- |
| `GET /` | A signed-in device | What they can open |
| `GET /c/<course>`, `GET /c/<course>/<lesson>` | A signed-in device, if they can open that course | The course, or a lesson |
| `POST /c/<course>/<lesson>` | The same | Marks the lesson as finished |
| `POST /sign-out` | A signed-in device | Signs it out |
| `GET, POST /new-link` | Anyone | Asks for a new link. The answer is the same whoever asks |
| `GET /in/<link>` | Anyone with an unused link | A page with one button. Opening it uses nothing up |
| `POST /in/<link>` | Anyone with an unused link | Signs the device in and uses the link up |
| `GET /api/courses` | Biscuit CRM | What's published, with a fingerprint of each to spot a change |
| `PUT, DELETE /api/courses/<id>` | Biscuit CRM | Publishes a course, or takes it down |
| `GET, DELETE /api/members/<id>` | Biscuit CRM | Someone's devices, courses and finished lessons, or removes them |
| `PUT, DELETE /api/members/<id>/access/<id>` | Biscuit CRM | Adds a link, or removes a link or device |
| `PUT, DELETE /api/members/<id>/courses/<id>` | Biscuit CRM | Lets them open a course until a time or for good, or ends it now |
| `GET, DELETE /api/inbox…` | Biscuit CRM | People asking for a new link |

Biscuit CRM's requests carry the publishing token. A member is a random ID here: no names or email addresses are kept with it.
