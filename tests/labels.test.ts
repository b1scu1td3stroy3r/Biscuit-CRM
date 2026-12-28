import { readdirSync, readFileSync } from 'node:fs';
import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';

// Every box, menu and picture button needs a name, or a screen reader can only
// say "button". This reads the code, so it covers pop-ups that
// scripts/check-accessibility.mjs can't open. If it fails, put the control
// inside its <label>, or give it an aria-label that says what it's for.

/** Components that put what's inside them in a <label>. */
const LABELS = /^(label|Field|F|Row|L|Labelled)$/;

function nameless(file: string): string[] {
  const src = readFileSync(file, 'utf8'), out: string[] = [];
  const { program, errors } = parseSync(file, src) as any;
  if (errors?.length) throw new Error(`${file} couldn’t be read: ${errors[0].message}`);
  const at = (n: any) => `${file}:${src.slice(0, n.start).split('\n').length}`;
  const walk = (n: any, inLabel: boolean) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach((x) => walk(x, inLabel));
    if (n.type === 'JSXElement') {
      const o = n.openingElement, tag = o.name.name ?? '', has = new Set(o.attributes.map((a: any) => (a.type === 'JSXSpreadAttribute' ? '...' : a.name.name)));
      const type = o.attributes.find((a: any) => a.name?.name === 'type')?.value?.value;
      const named = ['...', 'aria-label', 'aria-labelledby', 'title'].some((k) => has.has(k));
      // An id is taken to mean a <label htmlFor> points at it.
      if (['input', 'select', 'textarea'].includes(tag) && !named && !has.has('id') && !inLabel && !['hidden', 'submit'].includes(type)) out.push(`${at(n)} <${tag}>`);
      if (tag === 'button' && !named) {
        const kids = n.children.filter((c: any) => !(c.type === 'JSXText' && !c.value.trim()));
        const pictures = kids.length > 0 && kids.every((c: any) => c.type === 'JSXElement' && /^[A-Z]/.test(c.openingElement.name.name ?? '') && c.openingElement.selfClosing);
        if (pictures || (kids.length === 1 && /^[✕×x+−-]$/.test(kids[0].value?.trim() ?? ''))) out.push(`${at(n)} <button> with only a picture`);
      }
      if (tag === 'img' && !has.has('alt')) out.push(`${at(n)} <img> with no alt`);
      if (LABELS.test(tag)) inLabel = true;
    }
    for (const k in n) if (k !== 'parent') walk(n[k], inLabel);
  };
  walk(program, false);
  return out;
}

/** Buttons in a set where the one that's on is only shown by its colour. */
function colourOnly(file: string): string[] {
  const src = readFileSync(file, 'utf8'), out: string[] = [], text = (n: any) => src.slice(n.start, n.end);
  const each = (n: any, f: (n: any) => void) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach((x) => each(x, f));
    if (n.type) f(n);
    for (const k in n) if (k !== 'parent') each(n[k], f);
  };
  each(parseSync(file, src).program, (n) => {
    if (n.type !== 'JSXOpeningElement' || n.name.name !== 'button') return;
    const get = (k: string) => n.attributes.find((a: any) => a.name?.name === k);
    if (['aria-pressed', 'aria-current', 'aria-selected', 'aria-expanded', 'aria-checked'].some(get) || !get('className') || !get('onClick')) return;
    each(get('className'), (c) => {
      if (c.type !== 'ConditionalExpression' || c.test.operator !== '===') return;
      // It's one of a set if pressing it changes the thing its colour depends on.
      const what = text(c.test.left).split('.').pop()!.replace(/\W/g, '');
      if (new RegExp(`set${what}\\(`, 'i').test(text(get('onClick')))) out.push(`${file}:${src.slice(0, n.start).split('\n').length} ${text(c.test)}`);
    });
  });
  return out;
}

describe('names for a screen reader', () => {
  const files = ['components', 'components/legal', 'app'].flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.tsx')).map((f) => `${d}/${f}`));
  it('every box, menu and picture button has one', () => {
    expect(files.length).toBeGreaterThan(150);
    // TeamForms gives its boxes a name further down, with cloneElement.
    expect(files.filter((f) => f !== 'components/TeamForms.tsx').flatMap(nameless).join('\n')).toBe('');
  });
  it('a button in a set says whether it’s the one that’s on', () => {
    // Add aria-pressed, or aria-current="page" if it opens a screen.
    expect(files.flatMap(colourOnly).join('\n')).toBe('');
  });
});
