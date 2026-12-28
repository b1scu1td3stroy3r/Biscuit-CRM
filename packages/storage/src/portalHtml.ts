// packages/storage/src/portalHtml.ts
//
// Small pieces the customer portal's pages share. Anything put on a page goes
// through `esc` first.

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const money = (n: number, currency = 'GBP') => { try { return esc(n.toLocaleString('en-GB', { style: 'currency', currency })); } catch { return esc(`${currency} ${n.toFixed(2)}`); } };
/** A price each can be part of a penny, and is shown exactly. */
export const eachPrice = (n: number) => esc(n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 4 }));
export const date = (iso: string) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
export const londonDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
export const clock = (ms: number) => esc(new Date(ms).toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'long', timeStyle: 'short' }));
export const row = (a: string, b: string) => `<tr><th scope="row">${a}</th><td class="n">${b}</td></tr>`;
export const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${esc(value)}">`;
