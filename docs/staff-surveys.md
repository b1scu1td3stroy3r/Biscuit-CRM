# Staff surveys without names

Employee Hub → Hiring, starters & compliance → **Staff surveys**, for directors, the MD and HR managers. Ask your team how things are, without knowing who said what.

It needs the [webhook relay](../workers/webhook-relay/README.md), the same one website forms use. If you already have one, **deploy it again** first: an older one would take the first person's answers and turn everybody else away, so Biscuit CRM checks and refuses.

1. Write it: a score from 1 to 5, and up to 6 other questions people can skip. Say how many people you're asking. It has to be at least 5.
2. **Open it**, copy the link, and send it to everybody in one message. There's one link for everyone, and it works for 60 days. Once it's open it can't be changed.
3. **Close it.** If at least 5 people answered, you can see the results. If fewer did, what they said stays hidden.

## How names are kept out

- Everybody has the same link, so an answer can't be traced back to whoever it was sent to.
- Each answer comes back with a made-up ID. Biscuit CRM keeps no name, time or address with it.
- You can't see anything until it's closed, because watching answers arrive one at a time would show whose they were. For the same reason, nothing's added once you've looked.
- Each question is shown on its own, with what people wrote in alphabetical order. One person's answers can't be put side by side.
- It doesn't use team sync, which signs everything with who wrote it. The answers stay on the computer that asked, and in its backups.

## What it can't promise

Tell your team these too.

- **People can be known by what they write.** The page warns them.
- **The rules above are kept by Biscuit CRM, not by a lock.** Somebody technical, using the computer that asked, could read the answers in its storage before it's closed, including one person's together.
- **Whoever runs the relay** could see that somebody answered, and roughly when, until Biscuit CRM collects it. Answers are encrypted while they wait. Cloudflare handles the visit, as it does for any website, so it sees the address it came from.
- **Somebody can answer twice,** or pass the link on, because it doesn't know who anybody is. You're told if there are more answers than people.

Open Biscuit CRM on the computer that asked at least once a week while it's running. The relay only holds answers for 7 days.

## Not tried yet

A real relay on Cloudflare, or a real team.

The rules are in `packages/storage/src/staffSurveys.ts` and `surveyRelay.ts`, and the tests in `tests/staffSurveys.test.ts`.
