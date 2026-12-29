// Types quick actions on another website. A page can't set one off by itself:
// it takes real key presses that spell out the / and the shortcut, and the menu
// and form are in a closed part of the page that its scripts can't read.
// Nothing here ever presses a button on the page.

import { answer, factLabel, findActions, needsCustomer, prepare, Question, QuickAction, startAnswers } from '../packages/storage/src/quickActions';
import { fillBoxes, formAround, isTextBox, saysBoxes, TextBox, typeInto } from '../packages/storage/src/quickFill';
import { chromeApi as chrome, Kept } from './shared';

type Target = { kind: 'box'; el: TextBox } | { kind: 'rich'; el: HTMLElement };
const flag = '__biscuitQuick';
if (!(flag in globalThis)) { (globalThis as Record<string, unknown>)[flag] = true; start(); }

function start() {
  let typed = '', at: Element | null = null, kept: Kept | null = null, menu: { target: Target; word: string; pick: number } | null = null;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;inset:auto';
  const root = host.attachShadow({ mode: 'closed' });
  const style = new CSSStyleSheet();
  style.replaceSync(`*{box-sizing:border-box;font:14px/1.4 system-ui,sans-serif}.menu,.win{background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:12px;box-shadow:0 12px 40px #0008}.menu{position:fixed;width:300px;max-height:260px;overflow:auto;padding:4px}.menu button{display:block;width:100%;padding:8px 10px;border:0;border-radius:8px;background:none;color:inherit;text-align:left;cursor:pointer}.menu button.on,.menu button:hover{background:#1e293b}b{color:#fcd34d}.back{position:fixed;inset:0;background:#000a;display:grid;place-items:center}.win{width:min(560px,94vw);max-height:90vh;overflow:auto;padding:16px;display:grid;gap:12px}h3{margin:0;font-size:16px;font-weight:700}label{display:grid;gap:4px;color:#cbd5e1;font-size:13px}label.tick{display:flex;align-items:center}input,textarea,select{width:100%;padding:8px;border:1px solid #334155;border-radius:8px;background:#020617;color:#f1f5f9}input[type=checkbox]{width:auto}pre{margin:0;padding:10px;border-radius:8px;background:#020617;white-space:pre-wrap;max-height:240px;overflow:auto}.bad{color:#fda4af;margin:0}.row{display:flex;justify-content:flex-end;gap:8px}.row button{padding:8px 14px;border:0;border-radius:8px;font-weight:700;cursor:pointer;background:#1e293b;color:#e2e8f0}.row .go{background:#f59e0b;color:#020617}.said{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);padding:10px 14px}`);
  root.adoptedStyleSheets = [style];
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const show = (...kids: Node[]) => { root.replaceChildren(...kids); if (!host.isConnected) document.documentElement.append(host); };
  const hide = () => { menu = null; root.replaceChildren(); host.remove(); };
  const say = (text: string) => { const p = make('div', { className: 'win said', textContent: text }); p.setAttribute('role', 'status'); show(p); setTimeout(() => { if (p.isConnected) hide(); }, 6000); };
  // Settings in a website's own storage can't be trusted, so everything comes from the extension each time.
  const fetchKept = async () => { kept = await chrome.runtime.sendMessage({ type: 'read' }).catch(() => null); };

  const inside = (e: Event) => { const el = (e.composedPath()[0] ?? e.target) as HTMLElement; return el; };
  const target = (el: HTMLElement): Target | null => { if (isTextBox(el)) return { kind: 'box', el }; const rich = el.closest?.<HTMLElement>('[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]'); return rich ? { kind: 'rich', el: rich } : null; };
  /** The word is really there, just before the caret, at the start of a word. */
  const there = (t: Target, word: string): boolean => {
    if (t.kind === 'box') { const c = t.el.selectionStart ?? 0; return new RegExp(`(^|\\s)/${word}$`, 'i').test(t.el.value.slice(0, c)); }
    const s = getSelection(), n = s?.anchorNode;
    return !!s?.isCollapsed && n?.nodeType === 3 && t.el.contains(n) && new RegExp(`(^|\\s)/${word}$`, 'i').test((n.textContent ?? '').slice(0, s.anchorOffset));
  };

  const drawMenu = () => {
    if (!menu || !kept) return;
    const list = findActions(kept.actions, menu.word);
    if (!list.length) return hide();
    const m = menu, b = m.target.el.getBoundingClientRect(), caret = m.target.kind === 'rich' ? getSelection()?.getRangeAt(0).getBoundingClientRect() : null;
    const y = caret?.height ? caret.bottom : b.bottom, x = caret?.height ? caret.left : b.left;
    const box = make('div', { className: 'menu' }, ...list.map((a, i) => make('button', { type: 'button', className: i === m.pick ? 'on' : '', onpointerdown: (e) => e.preventDefault(), onclick: (e) => { if (e.isTrusted) choose(a, m.target, m.word); } }, make('b', { textContent: `/${a.shortcut} ` }), a.name)));
    box.style.left = `${Math.max(8, Math.min(x, innerWidth - 308))}px`;
    if (innerHeight - y < 270 && y > 280) box.style.bottom = `${innerHeight - (caret?.height ? caret.top : b.top) + 4}px`; else box.style.top = `${Math.min(y + 4, innerHeight - 120)}px`;
    show(box);
  };

  /** Puts the text in, in place of the shortcut. */
  const put = (t: Target, word: string, a: QuickAction, r: ReturnType<typeof prepare>, range: Range | null) => {
    if (!t.el.isConnected) return say('The box this was for has gone.');
    if (t.kind === 'box') { const c = range ? 0 : t.el.selectionStart ?? 0; typeInto(t.el, r.text, c - word.length - 1, c); }
    else {
      t.el.focus();
      const s = getSelection()!;
      if (range) { s.removeAllRanges(); s.addRange(range); }
      const n = s.anchorNode!, end = s.anchorOffset, cut = document.createRange();
      cut.setStart(n, end - word.length - 1); cut.setEnd(n, end); s.removeAllRanges(); s.addRange(cut);
      // Plain text only, a line at a time, so nothing in it can become part of the page.
      document.execCommand('delete');
      r.text.split('\n').forEach((line, i) => { if (i) document.execCommand('insertLineBreak'); if (line) document.execCommand('insertText', false, line); });
    }
    const form = formAround(t.el);
    if (r.subject) fillBoxes(t.kind === 'rich' && form === document ? document : form, [{ box: 'Subject', text: r.subject }], t.el);
    const did = saysBoxes(fillBoxes(form, r.boxes, t.el));
    if (a.then.length) did.push('the note or task is only added when you use this inside Biscuit CRM');
    if (did.length) say(`${did.join('; ').replace(/^./, (c) => c.toUpperCase())}.`);
  };

  const choose = (a: QuickAction, t: Target, word: string) => {
    if (!kept || !there(t, word)) return hide();
    const k = kept, facts = { ...k.customer?.facts, ...k.me }, first = prepare(a, facts, startAnswers(a), {}, k.lists);
    const range = t.kind === 'rich' ? getSelection()!.getRangeAt(0).cloneRange() : null, caret = t.kind === 'box' ? t.el.selectionStart ?? 0 : 0;
    hide(); typed = '';
    const finish = (r: ReturnType<typeof prepare>) => { try { if (t.kind === 'box') t.el.setSelectionRange(caret, caret); put(t, word, a, r, range); } catch (e) { say((e as Error).message); } };
    if (!a.questions.length && !first.missing.length && !first.stops.length && !first.error) return finish(first);

    const answers = startAnswers(a), gaps: Record<string, string> = {}, pre = make('pre'), bad = make('p', { className: 'bad' }), go = make('button', { type: 'submit', className: 'go', textContent: 'Put it in' });
    const now = () => prepare(a, facts, answers, gaps, k.lists);
    const draw = () => { const r = now(); pre.textContent = [r.subject, r.text].filter(Boolean).join('\n\n'); bad.textContent = [...r.stops, r.error ?? ''].filter(Boolean).join(' '); go.disabled = !!bad.textContent; };
    const control = (q: Question) => {
      const change = (e: Event) => { const el = e.target as HTMLInputElement; answers[q.id] = el.type === 'checkbox' ? (el.checked ? 'yes' : 'no') : el.value; draw(); };
      if (q.type === 'yesno') return make('label', { className: 'tick' }, make('input', { type: 'checkbox', checked: answers[q.id] === 'yes', onchange: change }), q.label);
      const pick = (opts: [string, string][]) => { const s = make('select', { onchange: change }, make('option', { value: '', textContent: 'Choose…' }), ...opts.map(([value, textContent]) => make('option', { value, textContent }))); s.value = answers[q.id]; return s; };
      const el = q.type === 'long' ? make('textarea', { rows: 3, value: answers[q.id], oninput: change }) : q.type === 'choice' ? pick((q.options ?? []).map((o) => [o, o])) : q.type === 'list' ? pick((k.lists.find((l) => l.id === q.listId)?.rows ?? []).map((r) => [r.id, r.cells.slice(0, 2).filter(Boolean).join(' · ')])) : make('input', { type: q.type === 'date' ? 'date' : 'text', value: answers[q.id], oninput: change });
      return make('label', {}, `${q.label}${q.optional ? ' (optional)' : ''}`, el);
    };
    const missing = [...new Set(first.missing)];
    const form = make('form', { className: 'win' }, make('h3', { textContent: a.name }),
      ...(needsCustomer(a) && !k.customer ? [make('p', { className: 'bad', textContent: 'No customer is with you. Open one in Biscuit CRM and press Get my quick actions, or fill in their details here.' })] : []),
      ...a.questions.map(control), ...missing.map((m) => make('label', {}, factLabel(m), make('input', { type: 'text', oninput: (e) => { gaps[m] = (e.target as HTMLInputElement).value; draw(); } }))), pre, bad,
      make('div', { className: 'row' }, make('button', { type: 'button', textContent: 'Cancel', onclick: () => { hide(); t.el.focus(); } }), go));
    form.setAttribute('role', 'dialog'); form.setAttribute('aria-label', a.name);
    form.onsubmit = (e) => {
      e.preventDefault();
      const r = now(), wrong = a.questions.find((q) => r.wrong[q.id]);
      if (wrong) { try { answer(wrong, answers[wrong.id], k.lists); } catch (x) { bad.textContent = (x as Error).message; } return; }
      if (r.missing.length) { bad.textContent = `Still to fill in: ${r.missing.map(factLabel).join(', ')}.`; return; }
      if (r.stops.length || r.error) return;
      hide(); finish(r);
    };
    // The page mustn't see what's typed here, or act on its shortcuts.
    for (const type of ['keydown', 'keyup', 'keypress', 'input', 'paste']) form.addEventListener(type, (e) => { if ((e as KeyboardEvent).key === 'Escape' && type === 'keydown') { hide(); t.el.focus(); } e.stopPropagation(); });
    show(make('div', { className: 'back' }, form));
    draw();
    form.querySelector<HTMLElement>('input,textarea,select')?.focus();
  };

  addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.composedPath().includes(host)) return;
    if (menu && kept) {
      const list = findActions(kept.actions, menu.word), mine = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (e.key === 'Escape') { mine(); typed = ''; return hide(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { mine(); menu.pick = (menu.pick + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length; return drawMenu(); }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && list[menu.pick]) { mine(); return choose(list[menu.pick], menu.target, menu.word); }
    }
    if (e.ctrlKey || e.metaKey || e.altKey) { typed = ''; return; }
    const el = inside(e);
    if (el !== at) { at = el; typed = ''; }
    if (e.key === '/') { typed = '/'; void fetchKept(); }
    else if (e.key === 'Backspace') typed = typed.slice(0, -1);
    else if (typed && /^[a-z0-9-]$/i.test(e.key)) typed += e.key.toLowerCase();
    else if (e.key.length === 1 || ['Enter', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) typed = '';
  }, true);
  addEventListener('keyup', (e) => {
    if (!e.isTrusted || e.composedPath().includes(host) || ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape', 'Shift'].includes(e.key)) return;
    const word = typed.startsWith('/') ? typed.slice(1) : '', t = word ? target(inside(e)) : null;
    if (!t || !there(t, word)) { if (menu) hide(); return; }
    const open = () => { if (!kept || typed.slice(1) !== word) return; menu = { target: t, word, pick: 0 }; drawMenu(); };
    if (kept) open(); else void fetchKept().then(open);
  }, true);
  addEventListener('pointerdown', (e) => { if (menu && !e.composedPath().includes(host)) hide(); typed = ''; }, true);
}
