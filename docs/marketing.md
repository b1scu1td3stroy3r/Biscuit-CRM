# Marketing

Tools → **Marketing & Campaigns**. This replaces the Mailchimp connector. Campaigns go out from the business's own Gmail or Outlook, so there's no subscription.

## Campaigns

- Write a subject and message with merge fields (`{{firstName|there}}`, `{{company}}` and more). Biscuit adds a footer with the business name, address and an unsubscribe option.
- Choose who gets it by pipeline stage and lead source. The audience count shows who is left out and why.
- **Send me a test**, then **Send**. Biscuit sends one email at a time and saves progress after each, so you can pause, close the tab and carry on later. Nobody gets a second copy.
- Sending stops before your mailbox's daily limit: about 400 a day for personal Gmail, 1,500 for Google Workspace and 5,000 for Microsoft 365. It also pauses if the provider asks it to slow down.

## Consent (UK PECR and GDPR)

- Personal addresses (Gmail, Hotmail and so on) only get campaigns with recorded opt-in, or the soft opt-in for existing customers.
- Company addresses can be included with **Include business addresses with no consent recorded**, because UK rules allow B2B marketing unless the person objects.
- **Audience & consent** shows and records each contact's consent, where it came from, and their lead source.
- The **unsubscribe list** blocks an address for good, even if the contact is deleted and added again. Everyone on it is checked again just before each email is sent.

## Unsubscribing

- **With the webhook relay deployed** (see workers/webhook-relay), each email carries a one-click unsubscribe link, including the header mail apps use for their own unsubscribe button. A plain link click shows a confirm button, because email scanners open links by themselves. The unsubscribe comes back to Biscuit through the relay, and Biscuit checks its signature before suppressing the address.
- **Without the relay**, emails ask people to reply "unsubscribe". Record those replies under Audience.

## Results

- Give leads a source: a campaign's code (such as `SPRINGOFFE`) or Website, Referral, Event and so on. Do it when adding the contact or under Audience.
- **Results** traces each campaign from emailed, to leads, to customers, to invoiced and paid. It also shows return per £1 when you enter what the campaign cost, plus conversion by lead source.
- Invoices made from a deal carry its lead source, so revenue is attributed even when the customer pays later.
