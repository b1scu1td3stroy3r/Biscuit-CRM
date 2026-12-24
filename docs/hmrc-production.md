> **December 2026:** Biscuit isn't applying for its own production approval for now. Businesses that want to file real returns register their own in-house HMRC application instead: see [hmrc-own-credentials.md](hmrc-own-credentials.md). This page stays for if Biscuit applies later.

# Applying for HMRC production credentials

HMRC asks a set of questions before switching a Developer Hub application from sandbox to production ([terms of use](https://www.tax.service.gov.uk/api-documentation/docs/terms-of-use)). These are Biscuit's answers as of 0.2.0. Items marked **TO DO** need doing first; HMRC gives you six months to finish a request.

## How to apply

1. Developer Hub → your Biscuit application → **Request production credentials**.
2. Answer the questions using the table below.
3. When approved: create a production client secret, then in Vercel set `HMRC_CLIENT_ID` and `HMRC_CLIENT_SECRET` to the production values and `HMRC_API_BASE` to `https://api.service.hmrc.gov.uk`. Add `<app URL>/api/auth/hmrc/callback` as a redirect URI on the production application.
4. Submit one real return for your own business before telling anyone else it works.

## Answers

| HMRC asks | Answer |
| :--- | :--- |
| Software name | Biscuit CRM |
| Responsible individual | You, with your contact details |
| Organisation URL | `https://biscuit-crm-six.vercel.app` (or the GitHub repository) |
| Proof of registration | **TO DO:** your UTR as a sole trader, or a Companies House number if you incorporate |
| HMRC logos | None are used |
| Advertising | None in the software |
| "HMRC recognised" | Only once HMRC lists it; never "accredited" or "approved" |
| Marketing consent | Biscuit doesn't share customers' data for marketing; campaigns a business sends use its own consent records (PECR rules) |
| Development practices / error handling | HMRC error codes are shown to the user with plain explanations; the 9-box body is checked against HMRC's rules in the browser and on the server before sending |
| Accessibility (WCAG 2.x AA) | **TO DO:** run an accessibility check (e.g. axe or Lighthouse) on Finance → Tax & HMRC and fix what it finds; keyboard-only run through the submission |
| Security contact | GitHub private vulnerability reporting; `/.well-known/security.txt` on the live site; [SECURITY.md](../SECURITY.md) |
| Breach notification | Policy in SECURITY.md and the [privacy notice](https://biscuit-crm-six.vercel.app/privacy): tell HMRC straight away and the ICO within 72 hours |
| UK GDPR | [Privacy notice](https://biscuit-crm-six.vercel.app/privacy) sets out what is processed, why, and the lawful basis |
| Encryption of tokens and personal data | HMRC tokens are AES-256-GCM encrypted in HttpOnly, Secure cookies; all traffic is HTTPS with HSTS. Business records never reach Biscuit's servers; they stay in the browser and the customer's own Google or Microsoft storage |
| Data separation | There is no shared server-side store: each business's data is on its own devices and in its own cloud account |
| Staff access | No staff can access customer data; there is none on the server |
| Data portability | Customers can export everything (backups to their own storage, CSV exports) and delete it by clearing the browser and their own files |
| HMRC sign-in details | Never stored; OAuth 2.0 with PKCE only |
| Penetration testing | **TO DO:** write up your own test (ZAP baseline plus manual checks, per NCSC guidance), including the 0.2.0 fixes |
| Security audit | **TO DO:** go through the ICO's information security checklist and keep the notes |
| Fraud prevention headers | Sent for every VAT call (connection method `WEB_APP_VIA_SERVER`); omissions explained in [hmrc-vat.md](hmrc-vat.md#fraud-prevention-headers) |
| Tested with the Test Fraud Prevention Headers API | Yes: Finance → Tax & HMRC → **Check fraud prevention headers** (sandbox). **TO DO:** run it once more on the live site and keep the result |
| Server location | Vercel, London (`lhr1`) |
| Privacy policy URL | `https://biscuit-crm-six.vercel.app/privacy` |
| Terms and conditions URL | `https://biscuit-crm-six.vercel.app/terms` |
