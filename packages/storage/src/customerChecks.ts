// packages/storage/src/customerChecks.ts
//
// Checks a new customer before it's saved: details that can't be right, and
// people who are already here.

import type { Contact } from './db';
import { here } from './country';
import { isEmail } from './mailer';

type Details = Pick<Contact, 'name'> & Partial<Pick<Contact, 'company' | 'email' | 'phone'>>;

const text = (s?: string) => String(s ?? '').trim().replace(/\s+/g, ' ');
const low = (s?: string) => text(s).toLowerCase();

/** The same number however it's typed: "+44 1632 960300" and "01632 960300", or "+1 212 555 0123" and "(212) 555-0123". */
export function plainPhone(s?: string): string {
  const typed = text(s).replace(/(?:ext\.?|x)\s*\d+$/i, '');
  const digits = typed.replace(/\(0\)/g, '').replace(/\D/g, '');
  const { code, trunk, abroad, min } = here().phone, rest = typed.startsWith('+') ? digits : digits.startsWith(abroad) ? digits.slice(abroad.length) : !trunk && digits.length === min ? digits : '';
  return rest.startsWith(code) ? trunk + rest.slice(code.length) : digits;
}

/** Tidied up, with stray spaces gone. */
export const tidyCustomer = <T extends Details>(c: T): T => ({ ...c, name: text(c.name), company: text(c.company), email: text(c.email), phone: text(c.phone) });

/** What has to be put right first. */
export function customerProblems(c: Details): string[] {
  const phone = text(c.phone);
  return [
    ...(text(c.name) ? [] : ['Add a contact name.']),
    ...(!text(c.email) || isEmail(c.email!) ? [] : [`“${text(c.email)}” isn’t a complete email address.`]),
    ...(!phone || (/^\+?[\d\s().\-/]+((ext\.?|x)\s*\d+)?$/i.test(phone) && plainPhone(phone).length >= 6 && plainPhone(phone).length <= 15) ? [] : [`“${phone}” isn’t a phone number.`]),
  ];
}

/** Customers who look like the same one, and why. Colleagues can share a phone number or a company, so neither is enough alone. */
export function sameCustomers<T extends Details & { isDeleted?: boolean }>(c: Details, existing: T[]): { customer: T; why: string }[] {
  return existing.filter((x) => !x.isDeleted).flatMap((x) => {
    const name = !!low(c.name) && low(x.name) === low(c.name);
    const why = low(c.email) && low(x.email) === low(c.email) ? 'same email'
      : name && low(c.company) && low(x.company) === low(c.company) ? 'same name and business'
      : name && plainPhone(c.phone) && plainPhone(x.phone) === plainPhone(c.phone) ? 'same name and phone number'
      : name && !low(c.company) && !low(x.company) && !low(c.email) && !low(x.email) && !plainPhone(c.phone) && !plainPhone(x.phone) ? 'same name' : '';
    return why ? [{ customer: x, why }] : [];
  });
}
