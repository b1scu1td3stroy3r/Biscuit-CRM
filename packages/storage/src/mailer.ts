// packages/storage/src/mailer.ts
//
// Sends email as the signed-in person, through their own mailbox:
// - Google: Gmail API users.messages.send (gmail.send scope)
// - Microsoft: Graph /me/sendMail (Mail.Send)
// Nothing goes through a Biscuit server and there is no paid email service.
// If sending isn't allowed yet, callers fall back to a download + mailto link.

import { ensureGoogleSession } from './googleSession';
import { ensureMicrosoftSession } from './microsoftSync';
import { loadIdentity } from './identity';

export interface MailAttachment {
  filename: string;
  contentType: string;
  data: Uint8Array;
}

export interface OutgoingMail {
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: MailAttachment[];
  /** Extra headers, e.g. List-Unsubscribe for campaigns. */
  headers?: Record<string, string>;
  /** The Message-ID of the email this answers, so it joins that conversation. */
  inReplyTo?: string;
}

export type MailProvider = 'google' | 'microsoft';

export interface MailStatus {
  provider: MailProvider | null;
  canSend: boolean;
  from?: string;
}

const EMAIL = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/;

export function isEmail(s: string): boolean {
  return EMAIL.test(String(s || '').trim());
}

/** Which mailbox Biscuit would send from, and whether it's allowed to. */
export async function mailStatus(): Promise<MailStatus> {
  const who = loadIdentity();
  if (who?.provider === 'microsoft') {
    const s = await ensureMicrosoftSession();
    return { provider: 'microsoft', canSend: !!s?.mail, from: s?.userEmail || who.email };
  }
  if (who?.provider === 'google') {
    const s = await ensureGoogleSession();
    return { provider: 'google', canSend: !!s?.mail, from: who.email };
  }
  return { provider: null, canSend: false };
}

function b64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function utf8b64(s: string): string {
  return b64(new TextEncoder().encode(s));
}

/** RFC 2047 header word, only when needed. */
function headerText(s: string): string {
  const clean = String(s).replace(/[\r\n]+/g, ' ');
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${utf8b64(clean)}?=`;
}

function wrap76(s: string): string {
  return s.replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

function checkMail(m: OutgoingMail) {
  const all = [...m.to, ...(m.cc || [])];
  if (!m.to.length) throw new Error('Add at least one recipient.');
  const bad = all.find(a => !isEmail(a));
  if (bad) throw new Error(`"${bad}" is not an email address.`);
  if (m.inReplyTo && !/^<[^\s<>]{1,900}>$/.test(m.inReplyTo)) throw new Error('Invalid email header.');
  for (const [k, v] of Object.entries(m.headers || {})) {
    if (!/^[A-Za-z0-9-]+$/.test(k) || /[\r\n]/.test(v)) throw new Error('Invalid email header.');
  }
}

/** Builds a MIME message (used for Gmail). Exported for tests. */
export function buildMime(m: OutgoingMail, boundarySeed = Math.random().toString(36).slice(2)): string {
  checkMail(m);
  const mixed = `mixed_${boundarySeed}`;
  const alt = `alt_${boundarySeed}`;
  const lines: string[] = [
    `To: ${m.to.join(', ')}`,
    ...(m.cc?.length ? [`Cc: ${m.cc.join(', ')}`] : []),
    `Subject: ${headerText(m.subject)}`,
    'MIME-Version: 1.0',
    ...Object.entries({ ...m.headers, ...(m.inReplyTo ? { 'In-Reply-To': m.inReplyTo, References: m.inReplyTo } : {}) }).map(([k, v]) => `${k}: ${v}`),
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
    '',
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    '',
    `--${alt}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(utf8b64(m.text)),
  ];
  if (m.html) lines.push(`--${alt}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap76(utf8b64(m.html)));
  lines.push(`--${alt}--`);
  for (const a of m.attachments || []) {
    const name = headerText(a.filename.replace(/["\\]/g, ''));
    lines.push(`--${mixed}`, `Content-Type: ${a.contentType}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', wrap76(b64(a.data)));
  }
  lines.push(`--${mixed}--`, '');
  return lines.join('\r\n');
}

function base64url(s: string): string {
  return utf8b64(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const sameAddress = (a: unknown, b: unknown) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/** Sends the email. Throws a message the UI can show. */
export async function sendMail(m: OutgoingMail, fetchImpl: typeof fetch = fetch): Promise<{ provider: MailProvider; id?: string }> {
  checkMail(m);
  const status = await mailStatus();
  if (!status.provider) throw new Error('Sign in with Google or Microsoft to send email.');
  if (!status.canSend) throw new Error('Allow Biscuit CRM to send email first (Settings → Email sending).');

  if (status.provider === 'google') {
    const s = await ensureGoogleSession();
    const res = await fetchImpl('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${s!.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: base64url(buildMime(m)) }),
    });
    if (!res.ok) throw new Error(`Gmail would not send it (${res.status}). ${(await res.json().catch(() => ({})))?.error?.message || ''}`.trim());
    const out = await res.json().catch(() => ({}));
    return { provider: 'google', id: out.id };
  }

  const s = await ensureMicrosoftSession();
  if (m.inReplyTo) {
    // Only a whole message can say which one it answers. Not Outlook's own "reply": that goes to
    // whatever address the sender asked for, which might not be the customer's.
    const whole = await fetchImpl('https://graph.microsoft.com/v1.0/me/sendMail', { method: 'POST', headers: { Authorization: `Bearer ${s!.accessToken}`, 'Content-Type': 'text/plain' }, body: utf8b64(buildMime(m)) });
    if (whole.ok) return { provider: 'microsoft' };
    // Refused as it stands, so nothing went: send it as an ordinary email instead.
    if (whole.status !== 400) throw new Error(`Outlook would not send it (${whole.status}).`);
  }
  const res = await fetchImpl('https://graph.microsoft.com/v1.0/me/sendMail', {
    method: 'POST',
    headers: { Authorization: `Bearer ${s!.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        subject: m.subject,
        body: m.html ? { contentType: 'HTML', content: m.html } : { contentType: 'Text', content: m.text },
        toRecipients: m.to.map(address => ({ emailAddress: { address } })),
        ccRecipients: (m.cc || []).map(address => ({ emailAddress: { address } })),
        attachments: (m.attachments || []).map(a => ({ '@odata.type': '#microsoft.graph.fileAttachment', name: a.filename, contentType: a.contentType, contentBytes: b64(a.data) })),
        // Graph only accepts custom X- headers (so no List-Unsubscribe there; the footer link covers it).
        ...(Object.keys(m.headers || {}).some(k => k.startsWith('X-')) ? { internetMessageHeaders: Object.entries(m.headers || {}).filter(([k]) => k.startsWith('X-')).map(([name, value]) => ({ name, value })) } : {}),
      },
      saveToSentItems: true,
    }),
  });
  if (!res.ok) throw new Error(`Outlook would not send it (${res.status}). ${(await res.json().catch(() => ({})))?.error?.message || ''}`.trim());
  return { provider: 'microsoft' };
}

/** Fallback when sending isn't allowed: a mailto link the person sends themselves. */
export function mailtoLink(m: Pick<OutgoingMail, 'to' | 'subject' | 'text'>): string {
  const q = new URLSearchParams({ subject: m.subject, body: m.text }).toString().replace(/\+/g, '%20');
  // Encoded, so an address such as "x?bcc=someone@else.com" can't add a recipient.
  return `mailto:${m.to.filter(isEmail).map(a => encodeURIComponent(a.trim()).replaceAll('%40', '@')).join(',')}?${q}`;
}
