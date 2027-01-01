> **January 2027:** sending returns straight to HMRC is switched off on biscuitcrm.app. This only applies to a copy you run yourself with `HMRC_FILING=on`. To send and pay a return, see [hmrc-vat.md](hmrc-vat.md#sending-and-paying-it).

# Filing VAT with your own HMRC application

Biscuit CRM's own HMRC application only reaches HMRC's **sandbox** (test service). To file real VAT returns through Biscuit CRM, your business registers its own application with HMRC and adds it in Biscuit CRM. HMRC calls this an in-house application: software a business uses to submit its own returns.

HMRC decides every application. Biscuit CRM can't apply for you or promise HMRC will approve it.

## What you need

- Your business's VAT registration number, and one of: a Unique Taxpayer Reference (UTR), PAYE reference, Corporation Tax UTR or Companies House number. HMRC asks for one of these to show the business is registered.
- A privacy policy and terms for the software. Biscuit CRM's are at `/privacy` and `/terms`; HMRC may ask whose they are, so say you use Biscuit CRM, free open-source software, for your own returns.
- About an hour, plus HMRC's waiting time.

## Steps

1. **Register on the [HMRC Developer Hub](https://developer.service.hmrc.gov.uk/)** with your business's email.
2. **Add an application to the sandbox.** Name it after your business (HMRC doesn't allow "HMRC" in the name).
3. **Subscribe it to these APIs:** VAT (MTD), Create Test User, and Test Fraud Prevention Headers.
4. **Add Biscuit CRM's return address** under Redirect URIs. Biscuit CRM shows the exact address in Finance → Tax & HMRC → Use your own HMRC application. On the hosted Biscuit CRM it is `https://biscuitcrm.app/api/auth/hmrc/callback`.
5. **Create a client secret** and copy it straight away (HMRC only shows it once).
6. **In Biscuit CRM:** Finance → Tax & HMRC → **Use your own HMRC application**. Paste the client ID and secret, choose **Sandbox**, then **Check and save**. Biscuit CRM asks HMRC whether it accepts them before saving anything.
7. **Test it:** Connect to HMRC, create a test business, and submit a return for one of its open periods. Run **Check fraud prevention headers** too; HMRC looks at these before going live.
8. **Apply for production** on the Developer Hub: add a production application, answer HMRC's questions as an in-house application for your own business, and give your organisation's details.
9. **Once HMRC approves it**, create a production client secret, add the same return address, and in Biscuit CRM save the production client ID and secret with **Production** chosen. Connect to HMRC with your real Government Gateway sign-in, and Biscuit CRM files your returns under your own application.

## How Biscuit CRM keeps the secret

The client secret goes to Biscuit CRM's server once, is checked with HMRC, and is stored encrypted (AES-256-GCM) in an HttpOnly cookie that only Biscuit CRM's HMRC routes can read. The page never sees it again, and Biscuit CRM's servers keep no copy. Switching application or signing out of Biscuit CRM removes it and the HMRC authority that went with it, so you would connect again.

## Running your own copy of Biscuit CRM

If you run your own copy (for example on your own Vercel account), you can put your application in that copy's server settings instead: `HMRC_CLIENT_ID`, `HMRC_CLIENT_SECRET` and `HMRC_API_BASE` (`https://test-api.service.hmrc.gov.uk` for the sandbox, `https://api.service.hmrc.gov.uk` for production). The redirect URI is then your copy's address plus `/api/auth/hmrc/callback`.

## Not a substitute for an accountant

Biscuit CRM works the 9 boxes out from your ledger. Have an accountant check the figures, and the VAT settings behind them, before your first real return.
