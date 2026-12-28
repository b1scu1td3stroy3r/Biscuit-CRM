# Display and accessibility

Press **Display** at the top of any page. Choices show straight away and are kept in that browser only.

| Setting | What it does |
| --- | --- |
| Light or dark | Dark unless you choose. Cream is light, on paper softer than white. "Match this device" follows your computer or phone. |
| Text size | Usual, 115%, 130% or 150%. The smallest writing grows most. |
| Colours | For red and green that look alike, good is blue instead of green. For blue and green that look alike, information is purple instead of blue. |
| High contrast | Stronger text, and an edge round every box and button. On already if your computer asks for it. |
| More space | Wider letters, words, lines and paragraphs, at the amounts in WCAG 1.4.12. |
| Read aloud | A button that reads what you've picked out, the box you're writing in, the pop-up in front, or the whole screen. |
| Dictate | Press it, then speak into the box you were typing in. |
| Less movement | Stops pulsing, sliding and spinning. On already if your computer asks for it. |

## Keyboard and screen readers

- The first press of Tab on a page offers **Skip to main content**.
- Pop-ups are announced by name. The keyboard goes into them, stays there, and goes back to the button that opened them.
- Opening a screen says its name. The open screen is marked in the menu.

## Reading aloud and dictating

Both happen on your computer. Some browsers also offer voices, or speech recognition, that send your words to a company. Biscuit won't use those. If your computer has no English voice of its own, it says so. Chrome on Linux often has none, and Dictate needs up-to-date Chrome or Edge on a computer, with a one-off download.

## Dyslexia

Cream, more space, bigger text and Read aloud are there to try, and nobody has to say why they want them. Biscuit doesn't screen for dyslexia. A screening test isn't a diagnosis, and the answer would be sensitive information about a member of staff. The [British Dyslexia Association](https://www.bdadyslexia.org.uk) explains what's available.

## PDFs

Invoices, credit notes, purchase orders, contracts and appraisals are tagged, in the order they should be read, with headings and table columns. They don't claim to meet PDF/UA, the full standard: that needs fonts inside the file, among other things. Statements, certificates and receipts you print from the browser get whatever your browser adds.

## What's been checked

On 28 December 2026, in Chrome, on the sample business: the front page and the screens in the main menu, in each look, with axe-core against WCAG 2.1 A and AA. It found nothing left to fix. A tool like that finds only some problems, so it isn't a claim that Biscuit meets the standard.

Not done yet:

- Nobody who uses a screen reader has tried it. NVDA, VoiceOver and TalkBack are untested.
- Most pop-ups, and screens inside screens, haven't been through the checker.
- Some older pop-ups close with their Close button but not with Esc.
- The whiteboard is drawn with a mouse or finger, stays dark, and can't be used with a keyboard.
- Customers' own pages (the portal, forms and the website builder) don't have a Display button. They follow the visitor's own browser. A form, a survey, a help page, the chat and a portal page passed the checker on 28 December 2026.
- Read aloud and Dictate have been tried with stand-ins for the voice and the microphone, not real ones.

## For developers

- Choices are in `lib/display.ts`, which puts them on `<html>`. A small script does it before the page is drawn.
- `app/display.css` changes what the colour names mean, so write screens for dark as usual and they work in every look. Avoid colours written as `#hex`. To keep something dark in every look, add the class `as-dark`.
- Never use colour alone: add a word or an icon.
- A pop-up is a `fixed inset-0` layer. `lib/dialogHelp.ts` looks after the keyboard and the announcement. Still give it `role="dialog"` and a name.
