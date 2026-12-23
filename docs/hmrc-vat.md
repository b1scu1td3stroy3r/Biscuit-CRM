# HMRC Making Tax Digital for VAT

Biscuit submits 9-box VAT returns straight to HMRC through the VAT (MTD) API.
It starts in HMRC's sandbox; production needs HMRC's approval (see the end).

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
Biscuit clears the HMRC cookies.

The figures come from the same `computeVatReturn` as the on-screen 9 boxes,
for the dates of the HMRC period chosen (not the calendar quarter). The body is
checked against HMRC's rules in the browser and again on the server, and the
business must tick HMRC's declaration before anything is sent. HMRC's receipt
(processing date, form bundle number, charge reference) is kept in the
`biscuit_crm_hmrc_receipts` local document.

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
- `Gov-Client-Multi-Factor`: Biscuit has no multi-factor step of its own; people sign in with Google or Microsoft, whose own checks Biscuit cannot see.
- `Gov-Vendor-License-IDs`: Biscuit is free and issues no licences.

The browser's values are only accepted if they match the expected format; the
connection method and IP addresses are always set by the server. Use **Check
fraud prevention headers** on the panel (sandbox only) to run HMRC's validator.

## Testing in the sandbox

1. Finance → Tax & HMRC → **Create a test business**. HMRC returns a test user ID, password and VRN; the VRN is filled in.
2. **Connect to HMRC** and sign in with the test user ID and password.
3. **Get open VAT periods**, pick one, check the 9 boxes, tick the declaration, **Submit**.

## Before production

- Pass HMRC's checks on the fraud prevention headers and explain the omissions above.
- Add a privacy policy URL and terms URL to the Developer Hub application.
- Request production credentials, then set `HMRC_API_BASE` to production and use the production client ID and secret.
- Still to build: agents filing for clients.
