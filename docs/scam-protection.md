# Scam protection

Three tools that work together. All of them run in the browser, need no extra permission from Google or Microsoft, and send nothing anywhere.

They find warning signs. None of them can tell you something is safe, and Biscuit CRM never says it is.

## Payments on hold

**Finance → Money out → Bills to pay → Pay by bank file.** Most scams aimed at a business end in a payment, so this checks the payment, however the request arrived.

- A supplier's bank details are on hold until someone confirms them: by ringing a number already held, face to face, or because that exact account has been paid before.
- Change one digit and the payment is on hold again. "Paid before" isn't offered for a change.
- Biscuit CRM keeps who confirmed, when, how and on what number.
- The check is made on what's stored at the moment the file is made, and a bill can only be in one file.
- It points out two suppliers sharing an account, and names that are nearly the same.

Details saved before this was added need confirming once.

If you pay from your bank's website instead, Biscuit CRM shows where the supplier's details stand before you mark the bill as paid. It can't stop a payment made outside it.

**Limits:** unless you turn on two people (below), one person can both change and confirm, and confirmations stay on the computer they were made on and in its backups.

### Two people

**Management → Business set-up → Paying suppliers.** A director or the MD turns it on, and it needs team sync. Only that person can turn it off again. If they leave, someone else sets it, and each computer is asked whether to follow them. Then:

1. Someone types a supplier's new details and presses **Ask a colleague to check**.
2. The details appear for the rest of the team in Finance → Money out → Bills to pay. Somebody else checks them with the supplier and confirms.
3. Anyone in Finance can then pay. Change a digit and it starts again.

Suppliers you'd already confirmed need confirming once more, by a second person.

- **Who counts as a different person:** on Google Drive or SharePoint, a different account, as Google or Microsoft records it. Typing someone else's name makes no difference. On a shared folder or your own server, storage can only tell **computers** apart, so the person who turned it on also says whose each one is. A computer that hasn't been put down to anyone counts for nothing.
- **Who can see them:** everyone in the team space can read these bank details.
- **What it can't stop:** whoever turned it on putting a second computer of their own down to somebody else, someone who changes Biscuit CRM on their own computer, or a payment made from the bank's website. Ask your bank for two-person approval as well: that's the check that holds the money.

## Scam check: emails and messages

**More → Scam check**, or **Tools & Analytics → Scam check**. Choose a saved `.eml` file, or paste the words from an email, text or WhatsApp.

| Looks at | For |
| :--- | :--- |
| Who sent it | Your mail provider's SPF, DKIM and DMARC results. Anyone can write these into an email, so they count only if they're from the server that took the message in |
| The address | Copies of domains in your customers, suppliers and staff, such as `acrne.co.uk` for `acme.co.uk`; letters from other alphabets; a name you know on a different address; replies going elsewhere |
| Links | Going somewhere other than they say, copied or shortened addresses, bare numbers |
| Attachments | Programs, web pages, macros, disguised names. Files are never opened |
| Words | New bank details, codes, remote access, gift cards, secrecy, pressure |

The message is treated as hostile: its HTML is read as text and never put on the page, so pictures don't load and scripts can't run. Nothing is saved.

A pass on DMARC only proves the address is real. A real supplier's mailbox can be broken into, so changed bank details are a strong warning whoever sent them.

Outlook's `.msg` files can't be read yet.

## Calls that feel wrong

**Something feels off** is in Scam check and the call screen, and **Feels off** is on incoming call pop-ups. Tick what the caller has done and it says whether to hang up, what to say, and which number to ring back on.

Leads don't count as people you know anywhere here, and their numbers are never offered for ringing back: anyone can become a lead by filling in a website form. They count once you've moved them on to be a customer, so check who they are first.

A number matching a customer never counts in the caller's favour: caller ID can be faked.

### Listening

Optional, and off until someone starts it.

- It uses the browser's speech recognition **only where that runs on the computer** (Chrome and Edge 139 or later, once the browser has downloaded its speech model). Other browsers send speech to a company's servers, so listening is off there, with no fallback.
- The person has to tick that everyone on the call has been told.
- For a call on the computer, only the shared sound is listened to, which is the caller's side. On speakerphone it hears the room.
- Words are checked as they arrive and dropped. No audio or transcript is saved, sent or shown to a manager.
- It says whether words are getting through. In testing (27 December 2026), Chrome 159 on Windows made out nearly every word of a test call. Chrome and Chromium on Linux said they were ready, then never made out one, so don't rely on it if that line doesn't change.
- It stops when the window is closed, the shared sound ends, or after an hour.

### After hanging up

**I've hung up** ends the call and opens **Report the call**.

- Tick anything they got. The steps change to match: your bank first, then passwords, the computer, and the ICO.
- For a number that isn't one of your customers', it gives the text to send to 7726. If it's a customer's number, it says to ring them instead: scammers can show a number that isn't theirs, and reporting it could get your customer blocked.
- In Canada, Australia and New Zealand it gives that country's fraud line, privacy office and emergency number instead. Anywhere else, it says to tell your bank and police. The details are in `countryHelp.ts`, checked on 1 January 2027.
- It writes the call up for Report Fraud, or for Police Scotland on 101, to copy or download.
- Biscuit CRM doesn't send or keep the report. Report Fraud takes reports from people, on its website or by phone, and has no published way for software to file one (checked 31 December 2026).
- The call is logged as **Scam call**, with no follow-up.

### Before you use listening at work (UK)

This is general information, not legal advice.

- Tell callers that software is listening for fraud, and why, and put it in your privacy notice.
- Tell staff too. The [ICO's guidance on monitoring workers](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/employment/monitoring-workers/) says looking at what's said on calls isn't usually proportionate, so keep it for calls that worry someone, not every call.
- Write down why you need it and what you decided about the risks (a data protection impact assessment).

## If it's gone wrong (UK)

- Ring your bank straight away, on 159 or the number on your card.
- Forward scam emails to report@phishing.gov.uk, and scam texts and numbers to 7726.
- Report losses to Report Fraud: 0300 123 2040, or [reportfraud.police.uk](https://www.reportfraud.police.uk). In Scotland, ring Police Scotland on 101.
