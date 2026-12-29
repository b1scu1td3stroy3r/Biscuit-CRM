// lib/askedFor.ts
//
// What a lookup asks for comes in the request's body, not its address. The host's
// logs keep addresses, so a VAT number or a name in one would be kept there too.

const LONGEST = 4_000;

export async function askedFor(req: Request): Promise<URLSearchParams> {
  const text = await req.text().catch(() => '');
  return new URLSearchParams(text.length > LONGEST ? '' : text);
}
