// lib/fx.ts
// Reads the GBP rate out of Frankfurter's answer (v2 list or v1 object).

export function parseRate(body: any, from: string): number | null {
  // v2 answers with a list of { base, quote, rate }; v1 with { rates: { GBP } }.
  const list = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : null;
  if (list) {
    const hit = list.find((r: any) => String(r.quote || r.symbol || '').toUpperCase() === 'GBP' && (!r.base || String(r.base).toUpperCase() === from));
    const n = Number(hit?.rate);
    return n > 0 ? n : null;
  }
  const n = Number(body?.rates?.GBP ?? body?.rates?.gbp);
  return n > 0 ? n : null;
}

