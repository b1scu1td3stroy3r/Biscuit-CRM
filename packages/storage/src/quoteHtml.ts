// packages/storage/src/quoteHtml.ts
//
// The printed quote. Every value is escaped, numbers included: a quote can come
// from a colleague's device, where a "quantity" could be any text at all.

import { locale } from './country';
import type { CompanyDetails } from './invoicing';
import { lineTotals, type Quote, type QuoteTotals } from './quoting';
import { home, ukTax } from './homeCurrency';
import { splitNet, taxLines, VatCode } from './vat';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const gbp = (n: unknown) => (Number(n) || 0).toLocaleString(locale(), { style: 'currency', currency: home() });

const taxes = (q: Quote, t: QuoteTotals) => { const by = new Map<VatCode, number>(); for (const l of q.lines) by.set(l.vatCode, Math.round(((by.get(l.vatCode) ?? 0) + lineTotals(l).net) * 100) / 100); const own = ukTax() ? [] : taxLines([...by].map(([code, net]) => ({ code, net, vat: splitNet(net, code).vat }))); return ukTax() ? `<br>VAT ${gbp(t.vat)}` : own.map(([label, n]) => `<br>${esc(label)} ${gbp(n)}`).join(''); };

/** `from` is the business it's from. One made in the sample business says so, so it can't pass for a real one. */
export function quoteHtml(q: Quote, t: QuoteTotals, from?: Pick<CompanyDetails, 'name' | 'address' | 'email' | 'phone'>, sample = false): string {
  const us = from?.name ? `<p><strong>${esc(from.name)}</strong>${[...String(from.address ?? '').split('\n'), from.email, from.phone].filter((x) => x?.trim()).map((x) => `<br>${esc(x)}`).join('')}</p>` : '';
  const rows = q.lines.map((l) => `<tr><td>${esc(l.description)}${l.bundle ? `<br><small>${esc((Array.isArray(l.bundle.parts) ? l.bundle.parts : []).map((p) => `${p.quantity} × ${p.name}`).join(', '))}</small>` : ''}</td><td class="n">${esc(l.quantity)}</td><td class="n">${gbp(l.unitPrice)}</td><td class="n">${l.discountPct ? `${esc(l.discountPct)}%` : ''}</td><td class="n">${gbp(Math.round(l.quantity * l.unitPrice * (1 - l.discountPct / 100) * 100) / 100)}</td></tr>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Quote ${esc(q.number)}</title><style>body{font-family:system-ui;padding:32px;color:#111}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left}.n{text-align:right}</style></head><body>${sample ? '<p><strong>SAMPLE: made in Biscuit CRM’s sample business. Not a real quote.</strong></p>' : ''}<h1>Quote ${esc(q.number)}${q.version > 1 ? ` (version ${esc(q.version)})` : ''}</h1>
      ${us}<p>For ${esc(q.customerName)}<br>Valid until ${esc(q.validUntil)}</p>
      <table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Discount</th><th class="n">Net</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="n">Net ${gbp(t.net)}${taxes(q, t)}<br><strong>Total ${gbp(t.total)}</strong>${t.deposit ? `<br>Deposit to confirm (${esc(q.depositPct)}%): ${gbp(t.deposit)}` : ''}</p>
      ${q.promo ? `<p>Code ${esc(q.promo.code)} used.</p>` : ''}
      ${q.notes ? `<p>${esc(q.notes)}</p>` : ''}${q.terms ? `<p style="font-size:11px">${esc(q.terms)}</p>` : ''}</body></html>`;
}
