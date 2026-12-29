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

Biscuit CRM recognises the question with ordinary rules (`packages/storage/src/ask.ts`), then works out the figures and writes the sentence itself. No AI is involved, so an answer can't be made up, and it works in every browser and offline.

## The browser's own AI

Some browsers have an AI that runs on the computer, such as Chrome 148 and later. If Biscuit CRM doesn't recognise a question and that AI is ready, it's asked one thing: which of the questions above this is. It chooses from a fixed list, Biscuit CRM checks the choice, and the figures still come from Biscuit CRM. The answer says what the question was taken to mean.

The AI is given the question and nothing else: no figures and no names from your records. Chrome says nothing is sent to Google when it's used ([Prompt API](https://developer.chrome.com/docs/ai/prompt-api)).

If the browser has the AI but hasn't fetched it, Biscuit CRM offers to, after a question it can't answer. Chrome needs about 22 GB of free space and 16 GB of memory or a good graphics card. It isn't on phones. Nothing is downloaded unless you ask.

The code is in `packages/storage/src/askAi.ts`.

# Ask about your sales

Quotes, at the top of the list. It works the same way, on quotes, leads and deals:

| Ask | It looks at |
| --- | --- |
| Why are we losing quotes? Who do we lose to? | The reasons and competitors written down on lost quotes |
| How many quotes do we win? | Quotes accepted, out of those answered, and how long a yes takes |
| Who's winning the most quotes? How is Bob doing? | Answered quotes, by who wrote them |
| Which products sell best from a quote? | How often a quote with each thing on it is accepted |
| What do people buy most? | What was on the quotes that were accepted, and how much it came to |
| Where do our best customers come from? | The source on each customer's record |
| What's holding up our pipeline? | Quotes waiting for approval, not sent or gone quiet, agreed work nobody has started, late deals, and leads with no quote |
| Who's likely to buy again? | Customers with three or more separate purchases, by how often they buy |
| Which customers haven't ordered in ages? | Customers who've bought before, but not in the last six months |
| What should we concentrate on this week? | Agreed work first, then what you'd lose by waiting, then who's about due |
| What will we sell next month? Which are our best leads? What quotes are waiting? | The sales forecast, lead scores and open quotes |

If you don't say when, it uses the last year. A quote that ran out with no answer counts as lost.

**It's careful about small numbers.** A percentage needs 10 answered quotes. When two people or products are close, it says the difference could be luck. "Likely to buy again" is a pattern in the dates, not a promise.

**Who sees what.** Staff only see their own results, and are told so if they ask about a colleague. Team leaders and above see everyone's. Someone without the Finance screen gets answers from quotes only, with nothing from invoices.

It doesn't know why a customer really said no, only what was written down. If nobody writes down a reason, it says so.

The code is in `packages/storage/src/askSales.ts`.
