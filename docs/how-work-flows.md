# How work flows

Employee Hub → **How work flows** draws how something gets done: a new order, a complaint, somebody starting. You write the steps, and Biscuit CRM draws them. There's nothing to drag about.

1. **Draw one**, and give it a name.
2. **Write each step:** what happens, who does it, and, if you like, how long it takes and how long it then waits.
3. **For a choice,** such as "Is it in stock?", write each answer and where it goes. It can go back to an earlier step.
4. **Still to do** lists anything that's wrong, such as a step that goes nowhere. You can save it unfinished, and it's marked as not finished.

## What you see

- **The drawing** has a row for each person or team, left to right in order. A dashed line goes back. **Save the picture** gives you a file to print or put in a document. It opens in any web browser.
- **Step by step** is the same thing as a list, for a phone or a screen reader.
- **How long it takes,** the quickest and longest ways, how much of that is waiting, and how many times it changes hands. Going back and doing something again isn't counted. It's only as good as the times you put in.

## Keeping it right

Set how often somebody should check it. Whoever looks after it presses **It's still right**, or changes it.

- Everybody can read them. Team leaders and above can draw and change them, and so can whoever looks after one.
- If somebody else changes one while you have it open, Biscuit CRM says so and doesn't write over theirs.
- Up to 60 steps. Only the last version is kept.

It describes the work. It doesn't do any of it: for that, use [automations](marketing.md#automations). To sketch freely together, use a whiteboard.

The rules are in `packages/storage/src/processes.ts`, and the tests in `tests/processes.test.ts`.
