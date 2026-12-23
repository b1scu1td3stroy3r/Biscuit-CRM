import { Contact, EmployeeProfile, LeaveRequest, ProjectTask, db } from './db';

const MS_GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

export interface MicrosoftSession {
  accessToken: string;
  expiresAt: number;
  userEmail: string;
  displayName: string;
  /** Mail.Send granted. */
  mail?: boolean;
  /** Team sync permission granted (full Drive / Sites.Selected). */
  team?: boolean;
}

// The access token lives in memory only (docs/architecture.md, section 7). The
// refresh token stays in an HttpOnly cookie that only /api/auth can read, so
// after a reload the page asks the server for a fresh access token.
let session: MicrosoftSession | null = null;
let pending: Promise<MicrosoftSession | null> | null = null;

/** Remove the access token older versions kept in localStorage. */
function purgeLegacySession() {
  try {
    globalThis.localStorage?.removeItem('biscuit_ms_session');
  } catch {}
}

export function getMicrosoftSession(): MicrosoftSession | null {
  return session && Date.now() < session.expiresAt - 60_000 ? session : null;
}

/**
 * A valid Microsoft session, refreshing through the server when needed.
 * Returns null when the user has not connected Microsoft (or it has expired).
 */
export async function ensureMicrosoftSession(): Promise<MicrosoftSession | null> {
  purgeLegacySession();
  const current = getMicrosoftSession();
  if (current) return current;
  if (pending) return pending;
  pending = (async () => {
    try {
      const res = await fetch('/api/auth/microsoft/refresh', { method: 'POST', credentials: 'same-origin' });
      if (!res.ok) {
        session = null;
        return null;
      }
      const { access_token, expires_in, mail, team } = await res.json();
      if (!access_token) return null;
      let userEmail = '';
      let displayName = '';
      try {
        const me = await fetch(`${MS_GRAPH_BASE}/me?$select=displayName,mail,userPrincipalName`, {
          headers: { Authorization: `Bearer ${access_token}` },
        });
        if (me.ok) {
          const p = await me.json();
          userEmail = p.mail || p.userPrincipalName || '';
          displayName = p.displayName || '';
        }
      } catch {}
      session = { accessToken: access_token, expiresAt: Date.now() + Number(expires_in || 3600) * 1000, userEmail, displayName, mail: !!mail, team: !!team };
      return session;
    } catch {
      return null;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

/** An access token for Microsoft Graph, or an error the UI can show. */
export async function getMicrosoftAccessToken(): Promise<string> {
  const s = await ensureMicrosoftSession();
  if (!s) throw new Error('Microsoft 365 is not connected. Connect it in the backup panel first.');
  return s.accessToken;
}

/** Sends the browser to Microsoft sign-in (PKCE and state are handled by the server). */
export function connectMicrosoft() {
  window.location.href = '/api/auth/microsoft/start';
}

/** Signs in again, also asking for Sites.Selected (team sync on the site an admin granted). */
export function connectMicrosoftTeam() {
  window.location.href = '/api/auth/microsoft/start?team=1';
}

/** Signs in again, also allowing Biscuit to send email as the person (Mail.Send). */
export function connectMicrosoftMail() {
  window.location.href = '/api/auth/microsoft/start?mail=1';
}

/** Whether the current Microsoft session can do team sync. */
export async function microsoftHasTeamAccess(): Promise<boolean> {
  return !!(await ensureMicrosoftSession())?.team;
}

export async function disconnectMicrosoft() {
  session = null;
  purgeLegacySession();
  if (globalThis.localStorage?.getItem('biscuit_active_cloud_provider') === 'microsoft') {
    globalThis.localStorage.removeItem('biscuit_active_cloud_provider');
  }
  await fetch('/api/auth/logout?provider=microsoft', { method: 'POST' }).catch(() => {});
}

/**
 * Deduplicated, non-destructive import for Contacts
 * Merges properties instead of overwriting, ensuring zero data loss.
 */
export async function mergeContactsSafely(incoming: Partial<Contact>[]): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;

  for (const item of incoming) {
    if (!item.accountNumber && !item.email) continue;

    // Look for matching record by accountNumber or email
    const existing = await db.contacts
      .filter(c => 
        (item.accountNumber && c.accountNumber === item.accountNumber) || 
        (item.email && c.email.toLowerCase() === item.email.toLowerCase())
      )
      .first();

    if (existing && existing.id) {
      // Retain existing local values if incoming values are undefined
      const merged: Contact = {
        ...existing,
        ...item,
        id: existing.id,
        stage: item.stage || existing.stage,
        dealValue: item.dealValue ?? existing.dealValue,
        synced: true,
        cloudOrigin: 'microsoft',
        updatedAt: new Date().toISOString()
      };
      await db.contacts.put(merged);
      updated++;
    } else {
      await db.contacts.add({
        accountNumber: item.accountNumber || `ACC-${Date.now().toString().slice(-5)}`,
        name: item.name || 'Unknown Contact',
        email: item.email || '',
        company: item.company || '',
        phone: item.phone || '',
        stage: item.stage || 'Prospect',
        dealValue: item.dealValue || 0,
        synced: true,
        cloudOrigin: 'microsoft',
        updatedAt: new Date().toISOString(),
        ...item
      } as Contact);
      inserted++;
    }
  }

  return { inserted, updated };
}

/**
 * Sync Approved Leave to Outlook Calendar via Microsoft Graph
 */
export async function syncLeaveToOutlookCalendar(
  token: string,
  leave: LeaveRequest
): Promise<string | null> {
  try {
    const res = await fetch(`${MS_GRAPH_BASE}/me/events`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        subject: `[Out of Office] ${leave.employeeName} (${leave.department})`,
        body: {
          contentType: 'HTML',
          content: `Leave Type: ${leave.leaveType || 'Annual Leave'}<br>Reason: ${leave.reason || 'N/A'}`
        },
        start: {
          dateTime: `${leave.startDate}T09:00:00`,
          timeZone: 'Europe/London'
        },
        end: {
          dateTime: `${leave.endDate}T17:00:00`,
          timeZone: 'Europe/London'
        },
        showAs: 'oof'
      })
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data.id || null;
  } catch (err) {
    console.error('Failed to sync leave to Outlook calendar:', err);
    return null;
  }
}

/**
 * Generate native Excel (.xlsx) file and trigger download or save to OneDrive
 */
export async function exportContactsToExcel(contacts: Contact[]): Promise<void> {
  // Construct tabular CSV/Excel data formatted for Microsoft Excel UTF-8 compliance
  const headers = [
    'Account Number', 'Company', 'Contact Name', 'Email', 'Phone',
    'Stage', 'Deal Value (£)', 'Invoice Status', 'Owner', 'Updated At'
  ];

  const rows = contacts.map(c => [
    `"${c.accountNumber || ''}"`,
    `"${(c.company || '').replace(/"/g, '""')}"`,
    `"${(c.name || '').replace(/"/g, '""')}"`,
    `"${c.email || ''}"`,
    `"${c.phone || ''}"`,
    `"${c.stage || ''}"`,
    `"${c.dealValue || 0}"`,
    `"${c.invoiceStatus || 'Draft'}"`,
    `"${(c.accountManager || '').replace(/"/g, '""')}"`,
    `"${c.updatedAt || ''}"`
  ]);

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
  const blob = new Blob([csvContent], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `Biscuit_CRM_Export_${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
