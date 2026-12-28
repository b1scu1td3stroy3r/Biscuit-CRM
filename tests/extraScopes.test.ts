import { describe, it, expect } from 'vitest';
import { extraCookie, grantedExtras, scopeWith, wantedExtras } from '../lib/extraScopes';

describe('extra permissions', () => {
  it('reads what Google granted', () => {
    expect(grantedExtras('google', 'openid https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive')).toEqual({ mail: false, inbox: false, team: true });
    // drive.file alone is not team access
    expect(grantedExtras('google', 'https://www.googleapis.com/auth/drive.file').team).toBe(false);
  });
  it('reads what Microsoft granted, with or without the Graph prefix', () => {
    expect(grantedExtras('microsoft', 'User.Read https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/Sites.Selected')).toEqual({ mail: true, inbox: false, team: true });
    expect(grantedExtras('microsoft', 'mail.send')).toEqual({ mail: true, inbox: false, team: false });
  });
  it('asks again for anything already granted, plus what the query adds', () => {
    const cookies: Record<string, string> = { [extraCookie('mail', 'microsoft')]: '1' };
    const q = new URLSearchParams('team=1');
    expect(wantedExtras('microsoft', q, n => cookies[n])).toEqual(['mail', 'team']);
    expect(wantedExtras('microsoft', null, n => cookies[n])).toEqual(['mail']);
    expect(scopeWith('openid User.Read', 'microsoft', ['mail', 'team'])).toBe('openid User.Read Mail.Send Sites.Selected');
  });
  it('reads email with Microsoft only, and only when asked', () => {
    expect(wantedExtras('microsoft', new URLSearchParams('inbox=1&mail=1'), () => undefined)).toEqual(['mail', 'inbox']);
    expect(scopeWith('openid', 'microsoft', ['mail', 'inbox'])).toBe('openid Mail.Send Mail.Read');
    expect(grantedExtras('microsoft', 'Mail.Send Mail.Read').inbox).toBe(true);
    expect(wantedExtras('google', new URLSearchParams('inbox=1'), () => undefined)).toEqual([]);
    expect(grantedExtras('google', 'openid').inbox).toBe(false);
  });
  it('keeps the old cookie names', () => {
    expect(extraCookie('mail', 'google')).toBe('biscuit_mail_google');
    expect(extraCookie('mail', 'microsoft')).toBe('biscuit_mail_ms');
  });
});
