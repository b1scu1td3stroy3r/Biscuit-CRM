# Phone system

Biscuit CRM can answer your business's own number. Callers hear a welcome and a menu, and the
right people's phones ring. If nobody's free they can leave a message. Texts to the
number arrive in the customer inbox.

People answer on the phones they already have. There's no app, and Biscuit CRM doesn't need
to be open.

## What it costs

Biscuit CRM adds nothing. The number, calls, texts and voicemails go through your own
[Twilio](https://www.twilio.com) account, and Twilio charges you: monthly for the number, and for each
minute and text. A call to you that's passed on to a mobile is charged twice, once coming in
and once going out. See Twilio's prices for
[calls](https://www.twilio.com/en-us/voice/pricing/gb) and [texts](https://www.twilio.com/en-us/sms/pricing/gb) in the UK.

In the UK only mobile numbers (07) can text. Twilio asks for proof of who you are before it gives
you a UK number, which can take a few days.

## Setting it up

1. Set up the [webhook relay](../workers/webhook-relay/README.md), or deploy it again if you set it up before this was added.
2. In Twilio, buy a number. Copy the **Account SID** and **Auth Token** from the console's home page.
3. In `workers/webhook-relay`, run `npx wrangler secret put TWILIO_ACCOUNT_SID` and paste the first,
   then `npx wrangler secret put TWILIO_AUTH_TOKEN` and paste the second. They stay on your relay.
4. In Biscuit CRM, open **Calls → Phone system → Set it up**. Press **Find my numbers**, choose yours, fill
   in the rest, and press **Save and use it**. Biscuit CRM points the number at your relay for you.
5. Ring the number from another phone.

In Twilio, also turn off countries you don't ring under **Voice → Settings → Geo Permissions**, and set a
spending alert. They limit the bill if a key is ever stolen.

If you change the auth token in Twilio, put the new one on the relay too, or calls will stop being answered.

## What happens to a call

1. The welcome, then the menu if any team has a key. If nothing's pressed, the first team gets it.
2. Each phone in the team rings in turn. Whoever picks up hears who the call's for, and presses 1 to take
   it. That's so a colleague's own voicemail can't take the call.
3. If nobody takes it, the caller's told you're still trying, and it goes round again as often as you chose.
4. Then they can leave a message of up to three minutes. A mobile can also be sent a text, once in 12 hours.

**Everyone at once** rings faster, but the first phone to connect stops the others, and a phone that's
switched off connects to its voicemail. Use it only when the phones are always on.

Callers who are holding aren't kept in order: if two are waiting, whichever comes round first gets through.

Outside your hours, and on public holidays, callers go straight to the message. Save the settings again
each December to bring in the next year's holidays.

While Biscuit CRM is open, calls pop up as before, and the pop-up says which colleague took it.

## Voicemails

They're on **Calls → Ring back** and in the customer inbox. The sound stays with Twilio and is only
fetched when someone presses **Play**. Deleting it there deletes it at Twilio, for everyone. Say in your privacy
notice that you take messages and how long you keep them.

## Texts

A text to your number becomes a conversation in the customer inbox, matched to the customer by their
number. Reply with **Text**. If one can't be delivered, the conversation says so and goes back to **To answer**.
Someone who texts STOP can't be texted again until they text START: Twilio does that itself.

It's for conversations, not marketing. There's no bulk sending.

## Ringing out

Under **Calls → Ring**, choose **your business's number** for "Open numbers with", and which phone is yours. When
you ring a customer your phone rings first. Pick up, press 1, and Biscuit CRM rings them. They see the
business's number. It works in campaigns too.

Premium-rate numbers are refused, and there's a limit of 300 calls and 300 texts a day.

## What it can't do

- Emergency calls. Keep another phone.
- Record calls, or keep callers in an ordered queue with music.
- Transfer a call once someone's taken it.
- Use a number that's with another phone company, unless you move it to Twilio.
- Answer by itself with AI.
