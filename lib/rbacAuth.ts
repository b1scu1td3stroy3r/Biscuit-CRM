// lib/rbacAuth.ts
//
// MD privilege verification.
//
// The passcode is NEVER stored or compared in the browser. The pin is sent to a
// server route (app/api/auth/md-verify) which compares it against a salted scrypt
// hash held only in server-side env (MD_PASSCODE_HASH). The server returns a
// short-lived, HMAC-signed grant instead of a bare boolean, so the decision is
// made server-side with the secret never reaching the client.

import { localDocs } from '../packages/storage/src/localDocs';

export interface MDVerifyResult {
  ok: boolean;
  grant?: string;
  expiresAt?: number;
}

export async function verifyMDPasscode(pin: string): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/md-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    });

    if (!res.ok) return false;

    const data: MDVerifyResult = await res.json();
    if (!data.ok) return false;

    if (typeof window !== 'undefined') {
      // Keep the signed grant for server-side enforcement of later actions.
      if (data.grant) {
        sessionStorage.setItem('biscuit_md_grant', data.grant);
      }

      // NOTE: this client-side audit entry is advisory only. A tamper-evident
      // audit trail must be written server-side / append-only — the actor can
      // edit localStorage, so this cannot be relied on for compliance.
      try {
        const auditLog = JSON.parse(
          localDocs.getItem('biscuit_audit_logs') || '[]'
        );
        auditLog.unshift({
          timestamp: new Date().toISOString(),
          action: 'MD_PRIVILEGE_ELEVATION',
          status: 'SUCCESS',
          actor: 'Authorized Executive',
        });
        localDocs.setItem('biscuit_audit_logs', JSON.stringify(auditLog));
      } catch {
        /* non-fatal */
      }
    }

    return true;
  } catch {
    return false;
  }
}
