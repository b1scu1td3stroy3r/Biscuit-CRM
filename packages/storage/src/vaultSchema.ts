// packages/storage/src/vaultSchema.ts
//
// Hardening for untrusted vault payloads.
//
// The vault file (biscuit_data.json) is read from the user's own Google Drive /
// OneDrive, but it is still UNTRUSTED INPUT: it may have been tampered with,
// synced from another device, hand-edited, or corrupted. Parsing it with
// JSON.parse and trusting the result is an insecure-deserialisation footgun —
// it can carry prototype-pollution keys, wrong types, XSS payloads in string
// fields, or oversized arrays used for denial of service.
//
// We therefore never trust the parsed shape. Every record is rebuilt from a
// strict field whitelist (which structurally drops __proto__/constructor and any
// unexpected keys), every field is type-checked, strings are length-clamped, and
// array sizes are capped.

import { Contact } from './db';

const MAX_CONTACTS = 100_000; // DoS guard on array length
const MAX_STR = 10_000; // DoS / UI guard on individual string length
const MAX_IDS = 1_000; // cap on secondaryAssigneeIds
const MAX_CUSTOM_FIELDS = 200;

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const VALID_STAGES = new Set<Contact['stage']>([
  'Prospect', 'Lead', 'Callback', 'Sales', 'Procurement', 'Logistics',
  'Customer Service', 'Winback',
]);
const VALID_INVOICE = new Set<NonNullable<Contact['invoiceStatus']>>([
  'Draft', 'Sent', 'Issued', 'Paid', 'Overdue',
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function str(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  return v.length > MAX_STR ? v.slice(0, MAX_STR) : v;
}
function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}
function bool(v: unknown): boolean | undefined {
  return typeof v === 'boolean' ? v : undefined;
}
function numArray(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter(
    (n): n is number => typeof n === 'number' && Number.isFinite(n)
  );
  return out.length ? out.slice(0, MAX_IDS) : undefined;
}
function sanitizeCustomFields(
  v: unknown
): Record<string, string | number | boolean> | undefined {
  if (!isPlainObject(v)) return undefined;
  const out: Record<string, string | number | boolean> = {};
  let n = 0;
  for (const [k, val] of Object.entries(v)) {
    if (n >= MAX_CUSTOM_FIELDS) break;
    if (DANGEROUS_KEYS.has(k)) continue;
    if (typeof val === 'string') out[k] = val.length > MAX_STR ? val.slice(0, MAX_STR) : val;
    else if (typeof val === 'number' && Number.isFinite(val)) out[k] = val;
    else if (typeof val === 'boolean') out[k] = val;
    else continue; // drop nested objects / arrays / functions
    n++;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Turn an untrusted vault payload's `contacts` value into safe Contact records.
 * Anything that isn't a well-formed contact is dropped rather than trusted.
 */
export function sanitizeVaultContacts(raw: unknown): Contact[] {
  if (!Array.isArray(raw)) return [];

  const result: Contact[] = [];
  for (const entry of raw.slice(0, MAX_CONTACTS)) {
    if (!isPlainObject(entry)) continue;

    const name = str(entry.name);
    const accountNumber = str(entry.accountNumber);
    // Require a minimal identity; drop records that have neither.
    if (!name && !accountNumber) continue;

    const stage =
      typeof entry.stage === 'string' && VALID_STAGES.has(entry.stage as Contact['stage'])
        ? (entry.stage as Contact['stage'])
        : 'Lead';

    // Build from scratch — never spread the untrusted object.
    const clean: Contact = {
      accountNumber: accountNumber ?? '',
      name: name ?? '',
      email: str(entry.email) ?? '',
      stage,
    };

    const assign = <K extends keyof Contact>(k: K, val: Contact[K] | undefined) => {
      if (val !== undefined) clean[k] = val;
    };

    assign('id', num(entry.id));
    assign('company', str(entry.company));
    assign('crn', str(entry.crn));
    assign('phone', str(entry.phone));
    assign('website', str(entry.website));
    assign('accountManager', str(entry.accountManager));
    assign('ownerId', num(entry.ownerId));
    assign('secondaryAssigneeIds', numArray(entry.secondaryAssigneeIds));
    assign('billingAddress', str(entry.billingAddress));
    assign('shippingAddress', str(entry.shippingAddress));
    assign('dealValue', num(entry.dealValue));
    if (typeof entry.invoiceStatus === 'string' && VALID_INVOICE.has(entry.invoiceStatus as NonNullable<Contact['invoiceStatus']>)) {
      clean.invoiceStatus = entry.invoiceStatus as Contact['invoiceStatus'];
    }
    assign('invoiceNumber', str(entry.invoiceNumber));
    assign('invoiceDate', str(entry.invoiceDate));
    assign('paymentMethod', str(entry.paymentMethod));
    assign('updatedAt', str(entry.updatedAt));
    assign('internalNotes', str(entry.internalNotes));
    assign('synced', bool(entry.synced));
    assign('isDeleted', bool(entry.isDeleted));
    const custom = sanitizeCustomFields(entry.customFields);
    if (custom) clean.customFields = custom;

    result.push(clean);
  }
  return result;
}
