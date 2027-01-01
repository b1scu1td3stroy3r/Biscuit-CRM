# Your own website

Marketing → **Website**. Make a website in Biscuit CRM, then put it on your own hosting, with one button or by uploading it. It's yours, and it's free apart from your own web address. Biscuit CRM doesn't host it.

The full plan is in the [design](website-builder.md), and all of it is built, with [events](events.md), free or paid for.

## Make it

1. Say what kind of business it is, and what it is legally. You get a home page and four more.
2. **Fill in** what it asks for. Each answer goes everywhere it's needed. If one doesn't apply, open the page and take that line out.
3. Open a page to change it. Add words, pictures, services and prices, opening hours, questions, what customers said, a button, or where you are. The preview shows it on a computer and a phone.
4. **How it looks:** a style, letters, your colour and a logo.
5. **Business details:** what goes at the foot of every page. The law asks for most of it.

A **draft** page isn't in the website at all, even hidden.

If you change a page's address after publishing, the old one sends people to the new one.

## News

**News** → **Write some news**. Each piece has a title, a date and a page of its own. The first one adds a News page to your menu. Move, rename or delete that like any other page.

- **Latest news** can go on any page. It shows the newest 3, 6 or all of them, and fills itself in.
- **It waits for its day.** News dated next Friday isn't in the website before then. Plain files can't change by themselves, so publish it again on or after that day.
- **From a social post:** open the post and press **Make it website news**. It comes across as a draft. Its pictures come only if you say that anyone in them agreed to your website too.
- **To a social post:** press **Make a social post**. It's put under Social posts as an idea, with a link if your website has an address.
- Once your website has an address, there's a feed at `/news/feed.xml` for people who follow sites that way.

There's room for 200 pieces.

## Your forms, booking, help and jobs

Pages you've already put on the web from Biscuit CRM can be part of the menu.

- **Add a link to the menu**, then choose a form, booking page, event, your help articles, a job, or any other address. A button can go to the same places.
- **Coming events** lists the [events](events.md) people can book, with a link to each one's page on your relay. Ones that are over come off the next time you publish.
- **Jobs going** lists the jobs you have on the web, with their closing dates. A job that has closed comes off the next time you publish.
- They still run on your own relay. The website only links to them.
- Marketing → Results counts people who come this way under **website**.

If you take one down, Biscuit CRM won't let you publish a website that still links to it.

## Check and publish

Biscuit CRM lists what has to be put right, such as a button that goes nowhere or a picture with no description, and what's worth a look. Then it shows what's changed since last time.

Only the MD, and anyone they choose under Business details, can publish it.

**Publishing** means either pressing **Update my website**, once that's set up, or downloading **biscuit-website.zip** and uploading it yourself.

## Update it with one button

Your website can run on your own free Cloudflare account, and Biscuit CRM can update it there. Setting it up takes about 20 minutes, once: follow the [set-up guide](../workers/website/README.md). Connect each computer that should be able to do it.

1. Open **Check and publish**, look at what's changed, and tick that you're happy.
2. Press **Update my website** and keep Biscuit CRM open. Only what's changed is sent.

- **It changes all at once.** If it stops part way, visitors keep seeing the old one. Press it again.
- **If the website isn't what Biscuit CRM last put there,** it stops and says so. A colleague may have just updated it. You choose whether to replace it.
- **Biscuit CRM never has your Cloudflare key.** It has a publishing token, which can change the website and nothing else.
- News and jobs still wait until someone presses it. It doesn't update by itself.

- **If it doesn't get an answer,** it tries once more, then stops and says so. Press it again: it carries on from where it got to.
- For a few seconds after an update, some visitors may still get the old page, or miss a new picture.

It was run on a real Cloudflare account on 1 January 2027, with a made-up business. An update took 6 to 12 seconds, and up to ten new pictures went at once. It hasn't been used by a real business yet.

## Or upload it yourself

**Cloudflare, free:**

1. Make a free account at Cloudflare. In the dashboard, open **Workers & Pages**.
2. Choose **Create application**, then **Get started**, then **Drag and drop your files**.
3. Give it a name, drop the ZIP in, and choose **Deploy site**. Its address ends in `.pages.dev`.
4. Next time, open the same project and choose **Create a new deployment**.

These steps come from [Cloudflare's guide](https://developers.cloudflare.com/pages/get-started/direct-upload/), read on 27 December 2026. They haven't been tried with a Biscuit CRM website on a real account yet.

**Another host:** unzip it and upload everything inside to the folder they give you, often called `public_html`.

GitHub Pages doesn't allow online businesses, and Vercel's free plan is for non-commercial use.

## Your own web address

You buy this, every year, from any company that sells them. Put it in Business details and publish again, so search engines get it right.

- `www.yourbusiness.co.uk` can point to Cloudflare from wherever you bought it.
- `yourbusiness.co.uk` without the `www` means moving the address's settings to Cloudflare. **This can stop your email.** First write down every record you have now. Afterwards, check they're all there, and send yourself an email.

Put the date it runs out in your calendar. If it lapses, somebody else can buy it.

## Your address will be public

If you work from home, the law can mean showing where you live. Biscuit CRM asks you to say yes to that first. A website can be copied, so taking it down later may not undo it. Some businesses use an accountant's address, or a paid one. Check with them, and with [the guidance](https://www.nibusinessinfo.co.uk/content/business-websites-legal-requirements), that yours can be used.

This isn't legal advice. Read the privacy page through: it's a starting point, and it has to match what you really do.

## Private by design

- Only what you type or pick goes in it. Nothing appears because it's in Biscuit CRM.
- It has no code, no cookies and no visitor counting, and it loads nothing from anyone else. So it needs no cookie banner.
- Pictures are drawn again, so where and when they were taken is gone.
- What a customer said goes in only once you tick that they agreed.

## What it doesn't do yet

- It isn't a shop. A button can go to a payment link.
- Forms and booking open on their own page. They aren't built into yours.
- News and jobs are as they were when you last published it.
- You can't paste in code or move things anywhere you like.
- The letters come from each visitor's own device, so they look a little different from one to the next.
