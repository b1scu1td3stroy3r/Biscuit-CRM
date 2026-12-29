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
- Buttons, menus and boxes are at least 24 pixels each way, or have room round them.
- Esc closes a pop-up. If you've typed in it, the first Esc moves to Close, and the second closes it.
- Pop-ups are announced by name. The keyboard goes into them, stays there, and goes back to the button that opened them.
- Opening a screen says its name. The open screen is marked in the menu.

## Reading aloud and dictating

Both happen on your computer. Some browsers also offer voices, or speech recognition, that send your words to a company. Biscuit CRM won't use those. If your computer has no English voice of its own, it says so. Chrome on Linux often has none, and Dictate needs up-to-date Chrome or Edge on a computer, with a one-off download.

## Dyslexia

Cream, more space, bigger text and Read aloud are there to try, and nobody has to say why they want them. Biscuit CRM doesn't screen for dyslexia. A screening test isn't a diagnosis, and the answer would be sensitive information about a member of staff. The [British Dyslexia Association](https://www.bdadyslexia.org.uk) explains what's available.

## PDFs

Invoices, credit notes, purchase orders, contracts and appraisals are tagged, in the order they should be read, with headings and table columns. They don't claim to meet PDF/UA, the full standard: that needs fonts inside the file, among other things. Statements, certificates and receipts you print from the browser get whatever your browser adds.

## What's been checked

Every pull request is checked in two ways, and can't pass with a fault in either:

- `npm run check:accessibility` opens Biscuit CRM in Chrome with the sample business. It goes to the public pages and every main screen in seven looks, presses the buttons it finds, and checks each pop-up that opens: 26 of about 60 on 28 December 2026. It uses axe-core with the rules for WCAG 2.2 A and AA that a tool can test, and makes sure Esc closes each one.
- `tests/labels.test.ts` reads the code of every screen, including pop-ups the first can't open, for a box, menu or picture button with no name.

Tools find only some problems, so this isn't a claim that Biscuit CRM meets the standard.

Not done yet:

- Nobody who relies on a screen reader has tried it. The main screens have been used with Orca 46 in Chrome on Linux, by keyboard only. NVDA, JAWS, VoiceOver and TalkBack are untested.
- More than half the pop-ups need records or accounts the sample business hasn't got, so the browser check doesn't open them.
- The whiteboard is drawn with a mouse or finger, stays dark, and can't be used with a keyboard.
- Customers' own pages (the portal, forms and the website builder) don't have a Display button. They follow the visitor's own browser. A form, a survey, a help page, the chat and a portal page passed the checker on 28 December 2026.
- Read aloud and Dictate have been tried with stand-ins for the voice and the microphone, not real ones.

## For developers

- Choices are in `lib/display.ts`, which puts them on `<html>`. A small script does it before the page is drawn.
- `app/display.css` changes what the colour names mean, so write screens for dark as usual and they work in every look. Avoid colours written as `#hex`. To keep something dark in every look, add the class `as-dark`.
- Run `npm run build`, then `npm run check:accessibility`. Add `-- --only=Finance` for one screen, and set `CHROME` if yours is somewhere unusual.
- Never use colour alone: add a word or an icon.
- A pop-up is a `fixed inset-0` layer. `lib/dialogHelp.ts` looks after the keyboard and the announcement. Still give it `role="dialog"` and a name.
