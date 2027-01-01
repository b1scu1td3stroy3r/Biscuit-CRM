# HMRC Making Tax Digital for VAT

Biscuit CRM works out the nine boxes. **It doesn't send the return to HMRC.** HMRC has
to approve software before it can, and asks for a registered business behind it,
which Biscuit CRM doesn't have. So since 1 January 2027 that part is switched off.

## Sending and paying it

Money → VAT and HMRC, then **Send it and pay it** (`components/VatNextSteps.tsx`):

1. **Download for bridging software** makes a spreadsheet (`vatToSend.ts`). Box 1 to box 9 are always C2 to C10 of the sheet called VAT return, as numbers, rounded the way HMRC asks.
2. Open it in software from [HMRC's list](https://www.gov.uk/guidance/find-software-thats-compatible-with-making-tax-digital-for-vat) that works with spreadsheets, and send it from there. Don't retype or paste the figures: [HMRC says that isn't a digital link](https://www.gov.uk/government/publications/vat-notice-70022-making-tax-digital-for-vat/vat-notice-70022-making-tax-digital-for-vat).
3. [Pay on GOV.UK](https://www.gov.uk/pay-vat). Biscuit CRM shows the amount, the usual date and the reference, which is the 9-digit VAT number. It can't fill in GOV.UK's page, or see that you've paid.

The date shown is one month and 7 days after the quarter. Annual accounting and
payments on account have other dates, so your VAT account is the one to go by.

The file hasn't been tried in real bridging software yet.

## Sending returns straight to HMRC (switched off)

The rest of this page is about that. It worked in HMRC's sandbox on 31 December 2026.
To use it on your own copy, set `HMRC_FILING=on` on the server. Without it there's no
HMRC application to use, so nothing can connect or be sent, and the screen is hidden.

## How it fits together

| Piece | Where |
| --- | --- |
| Sign-in (OAuth 2.0 code flow with PKCE and state) | `app/api/auth/hmrc/start`, `app/api/auth/hmrc/callback` |
| Settings, scopes, VRN and period key checks | `lib/hmrcAuth.ts` |
| Token refresh and calls to HMRC | `lib/hmrcServer.ts` |
| Fraud prevention headers | `lib/hmrcFraud.ts` (server), `packages/storage/src/hmrcClient.ts` (browser) |
| 9-box body and HMRC's validation rules | `packages/storage/src/hmrcVat.ts` |
| Open periods and submission | `app/api/auth/hmrc/vat/obligations`, `app/api/auth/hmrc/vat/returns` |
| Past returns, liabilities and payments | `app/api/auth/hmrc/vat/returns/[periodKey]`, `.../liabilities`, `.../payments` (up to a year at a time) |
| Sandbox test business and header check | `app/api/auth/hmrc/test-user`, `app/api/auth/hmrc/validate-headers` |
| Screen | `components/HmrcVatPanel.tsx`, on Finance → Tax & HMRC |

Scopes are `read:vat write:vat` only. The access token (4 hours) and the
single-use refresh token (18 months) stay in HttpOnly cookies scoped to
`/api/auth`; the browser never sees either. Routes that change anything check
the `Origin` header as well as relying on SameSite=Lax cookies. Signing out of
Biscuit CRM clears the HMRC cookies.

The figures come from the same `computeVatReturn` as the on-screen 9 boxes,
for the dates of the HMRC period chosen (not the calendar quarter). The body is
checked against HMRC's rules in the browser and again on the server, and the
business must tick HMRC's declaration before anything is sent. HMRC's receipt
(processing date, form bundle number, charge reference) is kept in the
`biscuit_crm_hmrc_receipts` local document.

The on-screen boxes are for the calendar quarter chosen at the top, newest first
and back to the oldest entry (`vatQuarters`). A business whose VAT quarters end in
other months sees its own dates in the HMRC section, once it's connected.

## How the boxes are worked out

- Boxes 1 and 4 come from the VAT accounts, boxes 6 and 7 from the sales and cost entries and their VAT codes (`packages/storage/src/vat.ts`).
- Services supplied outside the UK (`overseas`) count in box 6 with no VAT. Entries `outside_scope` count nowhere.
- **Supplier bills typed in by hand** keep the invoice date, VAT rate and VAT amount entered. On cash basis the VAT is claimed on the day the bill is paid.
- **Leaving the cash accounting scheme** adds the VAT on unpaid sales invoices, and on unpaid supplier bills, to the ledger on the day of the switch (`leaveCashAccounting`). Biscuit CRM shows the amounts first. HMRC can allow 6 more months for the sales part (VAT Notice 731, section 6.4); Biscuit CRM doesn't spread it.
- The reverse charge is worked out on bills only: from UK subcontractors ([cis-and-reports.md](cis-and-reports.md#domestic-reverse-charge)) and for services from abroad ([foreign-bills.md](foreign-bills.md)). Invoices you send can't use it yet. Biscuit CRM doesn't do postponed import VAT, partial exemption, or the flat rate, retail and margin schemes. Someone other than the developer reviewed the VAT rules and ledger on 24 December 2026, using the two-person SharePoint test's figures.

## Environment variables (Vercel)

| Key | Value |
| --- | --- |
| `HMRC_CLIENT_ID` | From the Developer Hub application |
| `HMRC_CLIENT_SECRET` | Sensitive. Created on the Developer Hub application |
| `HMRC_API_BASE` | `https://test-api.service.hmrc.gov.uk` (sandbox) or `https://api.service.hmrc.gov.uk` (production). Anything else falls back to sandbox. |

Redirect URIs registered on the application: `<app URL>/api/auth/hmrc/callback`
for the live site and for `http://localhost:3000`.

## Fraud prevention headers

Connection method: `WEB_APP_VIA_SERVER`.

Sent: `Gov-Client-Connection-Method`, `Gov-Client-Browser-JS-User-Agent`,
`Gov-Client-Device-ID`, `Gov-Client-Public-IP`, `Gov-Client-Public-IP-Timestamp`,
`Gov-Client-Screens`, `Gov-Client-Timezone`, `Gov-Client-User-IDs`,
`Gov-Client-Window-Size`, `Gov-Vendor-Forwarded`, `Gov-Vendor-Product-Name`,
`Gov-Vendor-Public-IP`, `Gov-Vendor-Version`.

Not sent, and why (HMRC asks for this when applying for production):

- `Gov-Client-Public-Port`: Vercel does not pass the client's source port to the app.
- `Gov-Client-Multi-Factor`: Biscuit CRM has no multi-factor step of its own; people sign in with Google or Microsoft, whose own checks Biscuit CRM cannot see.
- `Gov-Vendor-License-IDs`: Biscuit CRM is free and issues no licences.

The browser's values are only accepted if they match the expected format; the
connection method and IP addresses are always set by the server. Use **Check
fraud prevention headers** on the panel (sandbox only) to run HMRC's validator.

## Testing in the sandbox

1. Finance → Tax & HMRC → **Create a test business**. HMRC returns a test user ID, password and VRN; the VRN is filled in.
2. **Connect to HMRC** and sign in with the test user ID and password.
3. **Get open VAT periods**, pick one, check the 9 boxes, tick the declaration, **Submit**.

## Before production

See [hmrc-production.md](hmrc-production.md) for HMRC's questions, Biscuit CRM's answers, and what is still to do (proof of registration, accessibility check, pen test write-up, ICO checklist).

- Still to build: agents filing for clients.
