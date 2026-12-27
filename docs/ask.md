# Ask about your money

Money, or the Finance dashboard. Type a question in your own words:

- Who owes me the most? What's overdue?
- What did I spend on fuel last month?
- Am I making a profit this quarter?
- How much has Harbour Café paid since September?
- What bills do I need to pay? How much VAT do I owe? What do I owe HMRC?
- Will I run out of money?

It can answer about sales, costs (all of them or one kind), profit, VAT, what's owed to HMRC, who owes you, what's overdue, bills and wages to pay, your biggest customers and costs, one customer or supplier, the bank balance and the cash-flow forecast. Each answer says what it counted and for which dates, and has a link to the screen it came from. If you don't say when, it uses your business year so far.

It doesn't give advice, and it says so when it can't answer.

## How it works

Biscuit recognises the question with ordinary rules (`packages/storage/src/ask.ts`), then works out the figures and writes the sentence itself. No AI is involved, so an answer can't be made up, and it works in every browser and offline.

## The browser's own AI

Some browsers have an AI that runs on the computer, such as Chrome 148 and later. If Biscuit doesn't recognise a question and that AI is ready, it's asked one thing: which of the questions above this is. It chooses from a fixed list, Biscuit checks the choice, and the figures still come from Biscuit. The answer says what the question was taken to mean.

The AI is given the question and nothing else: no figures and no names from your records. Chrome says nothing is sent to Google when it's used ([Prompt API](https://developer.chrome.com/docs/ai/prompt-api)).

If the browser has the AI but hasn't fetched it, Biscuit offers to, after a question it can't answer. Chrome needs about 22 GB of free space and 16 GB of memory or a good graphics card. It isn't on phones. Nothing is downloaded unless you ask.

The code is in `packages/storage/src/askAi.ts`.
