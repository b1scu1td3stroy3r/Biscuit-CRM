// packages/storage/src/identity.ts
//
// Who is using Biscuit and which department they start in.
//
// - A personal email (Gmail, Outlook.com, iCloud...) means a sole trader:
//   they run the business, so they get Managing Director (MD) controls.
// - A Microsoft 365 work account: the job title the admin set in Entra ID
//   (read with User.Read, already granted) decides the department.
// - A Google Workspace work account: Google only shares job titles with the
//   directory.readonly scope, which needs Google's review and an admin
//   setting, so the person chooses their role once.
//
// Roles inside Biscuit shape the screens; they are not a security boundary.
// Access to shared data is enforced by Google Drive and SharePoint sharing.

import type { DepartmentRole } from './db';
import type { Account } from './workspace';

export interface Identity {
  /**
   * 'server': an account on the business's own server, checked by that server.
   * 'local': no account; data stays on this device or in a chosen folder or server.
   */
  provider: 'google' | 'microsoft' | 'server' | 'local';
  email: string;
  /** Google's or Microsoft's permanent ID for the account. Emails can change or be faked; this can't. */
  accountId?: string;
  name: string;
  jobTitle?: string;
  personal: boolean;
  /** The department detected or chosen; null until chosen when it can't be detected. */
  role: DepartmentRole | null;
  /** How the role was decided, shown to the person. */
  roleSource: 'personal' | 'job_title' | 'chosen' | null;
}

const PERSONAL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com',
  'outlook.com', 'outlook.co.uk', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'live.co.uk', 'msn.com', 'passport.com',
  'icloud.com', 'me.com', 'mac.com',
  'yahoo.com', 'yahoo.co.uk', 'ymail.com', 'rocketmail.com',
  'aol.com', 'aol.co.uk', 'aim.com',
  'proton.me', 'protonmail.com', 'pm.me',
  'btinternet.com', 'btopenworld.com', 'sky.com', 'virginmedia.com', 'ntlworld.com', 'blueyonder.co.uk', 'talktalk.net', 'tiscali.co.uk', 'plus.com',
  'gmx.com', 'gmx.co.uk', 'mail.com', 'zoho.com', 'fastmail.com', 'hey.com', 'tutanota.com', 'yandex.com',
]);

export function isPersonalEmail(email: string): boolean {
  const domain = String(email || '').toLowerCase().split('@')[1] || '';
  return PERSONAL_DOMAINS.has(domain);
}

/** Microsoft personal accounts all sign in through this tenant. */
export const MICROSOFT_PERSONAL_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';

// Order matters: the first match wins, so leadership comes before departments
// ("Finance Director" is Finance's head, but "Managing Director" is the MD).
const TITLE_RULES: Array<[RegExp, DepartmentRole]> = [
  [/\b(managing director|md|ceo|chief executive|founder|co-?founder|owner|proprietor|principal|president|general manager|country manager|sole trader|self[- ]employed)\b/i, 'MD'],
  [/\b(finance|financial|accounts|accountant|bookkeep\w*|payroll|treasur\w*|controller|cfo|credit control\w*|billing)\b/i, 'Finance'],
  [/\b(procurement|purchas\w*|buyer|buying|sourcing|supply chain|supplier)\b/i, 'Procurement'],
  [/\b(operations?|ops|logistics?|warehouse|dispatch|fulfil+ment|transport|fleet|production|coo)\b/i, 'Operations'],
  [/\b(customer (service|support|success|care|experience)|client services?|cx)\b/i, 'Customer Services'],
  [/\b(hr|human resources?|people|talent|recruit\w*|chro)\b/i, 'HR'],
  [/\b(marketing|brand|content|communications?|comms|social media|seo|pr|cmo|digital)\b/i, 'Marketing'],
  [/\b(it|ict|technology|technical|systems?|network|infrastructure|developer|engineer|devops|security|cto|cio|helpdesk)\b/i, 'IT'],
  [/\b(sales|account (manager|executive|director)|business development|bdm|bde|commercial|partnerships?|revenue|cro)\b/i, 'Sales'],
];

/** Maps a job title to a department, or null if it can't tell. */
export function roleFromJobTitle(title: string | null | undefined): DepartmentRole | null {
  const t = String(title || '').trim();
  if (!t) return null;
  for (const [re, role] of TITLE_RULES) if (re.test(t)) return role;
  return null;
}

export function decideRole(input: { email: string; jobTitle?: string | null; personalTenant?: boolean }): Pick<Identity, 'personal' | 'role' | 'roleSource'> {
  const personal = !!input.personalTenant || isPersonalEmail(input.email);
  if (personal) return { personal: true, role: 'MD', roleSource: 'personal' };
  const fromTitle = roleFromJobTitle(input.jobTitle);
  if (fromTitle) return { personal: false, role: fromTitle, roleSource: 'job_title' };
  return { personal: false, role: null, roleSource: null };
}

const KEY = 'biscuit_identity';

export function loadIdentity(): Identity | null {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null');
    // A cloud sign-in always has an email, and a server sign-in an ID; someone without an account has a name instead.
    return v && v.provider && (v.provider === 'local' ? v.name : v.provider === 'server' ? v.accountId && v.name : v.email) ? v : null;
  } catch {
    return null;
  }
}

export function saveIdentity(identity: Identity | null) {
  if (identity) globalThis.localStorage?.setItem(KEY, JSON.stringify(identity));
  else globalThis.localStorage?.removeItem(KEY);
  globalThis.dispatchEvent?.(new Event('biscuit-identity'));
}

/** Microsoft: who signed in and their job title, from Graph. */
export async function fetchMicrosoftIdentity(accessToken: string, fetchImpl: typeof fetch = fetch): Promise<Identity> {
  const res = await fetchImpl('https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName,jobTitle', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Microsoft would not say who signed in (${res.status}).`);
  const me = await res.json();
  const email = String(me.mail || me.userPrincipalName || '').toLowerCase();
  // Personal Microsoft accounts' tokens carry the consumer tenant; Graph's
  // userPrincipalName for them is their own address, which the domain list catches.
  const decided = decideRole({ email, jobTitle: me.jobTitle });
  return { provider: 'microsoft', email, ...(me.id ? { accountId: String(me.id) } : {}), name: me.displayName || email.split('@')[0], jobTitle: me.jobTitle || undefined, ...decided };
}

/** Google: who signed in. Job titles are not available (see the top of this file). */
/** Someone using Biscuit without a Google or Microsoft account. */
export function localIdentity(name: string, role: DepartmentRole, soleTrader: boolean): Identity {
  return { provider: 'local', email: '', name: name.trim() || 'Me', personal: soleTrader, role: soleTrader ? 'MD' : role, roleSource: soleTrader ? 'personal' : 'chosen' };
}

/** An account on the business's own server: the folder address plus the username, exactly as the server accepted them. */
export const serverAccountId = (s: { url: string; username: string }) => `${s.url}#${encodeURIComponent(s.username)}`;
export function serverFromAccountId(id: string): { url: string; username: string } | null {
  const at = id.lastIndexOf('#');
  try { return at > 0 ? { url: id.slice(0, at), username: decodeURIComponent(id.slice(at + 1)) } : null; } catch { return null; }
}
/** How a server account is shown: alex (cloud.example.co.uk) */
export const serverAccountLabel = (s: { url: string; username: string }) => `${s.username} (${new URL(s.url).host})`;

/** Someone signed in to the business's own server. WebDAV doesn't share names or job titles, so they give both. */
export function serverIdentity(s: { url: string; username: string }, name: string, role: DepartmentRole, soleTrader: boolean): Identity {
  return { ...localIdentity(name.trim() || s.username, role, soleTrader), provider: 'server', accountId: serverAccountId(s) };
}

/** The account someone is signed in with, as workspace.ts checks it. */
export const accountOf = (i: Identity): Account => ({
  provider: i.provider,
  id: i.provider === 'local' ? undefined : i.accountId,
  label: i.provider === 'local' ? i.name : i.provider === 'server' ? serverAccountLabel(serverFromAccountId(i.accountId!)!) : i.email,
});

export function googleIdentity(email: string, name: string, accountId?: string): Identity {
  const decided = decideRole({ email });
  return { provider: 'google', email: email.toLowerCase(), ...(accountId ? { accountId } : {}), name: name || email.split('@')[0], ...decided };
}
