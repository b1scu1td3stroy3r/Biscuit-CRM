// lib/say.ts
//
// Says something to a screen reader when the screen alone shows it worked, such
// as a pop-up closing after a save. ScreenName in components/DisplaySettings.tsx
// reads it out. Not for anything the person needs to see: put that on the screen.

export const SAY = 'biscuit-say';
export const say = (text: string) => { window.dispatchEvent(new CustomEvent(SAY, { detail: text })); };
