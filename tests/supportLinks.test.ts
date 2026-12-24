import { describe, it, expect } from 'vitest';
import { describeBrowser, issueUrl, SECURITY_REPORT_URL } from '../lib/supportLinks';

describe('support links', () => {
  it('describes the browser without fine detail', () => {
    expect(describeBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36')).toBe('Chrome 131 on Windows');
    expect(describeBrowser('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0.2903.70')).toBe('Edge 131 on Windows');
    expect(describeBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_2) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15')).toBe('Safari 17 on macOS');
    expect(describeBrowser('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Firefox 133 on Linux');
    expect(describeBrowser('')).toBe('Unknown browser on unknown system');
  });
  it('pre-fills only safe details', () => {
    const u = new URL(issueUrl('problem', { screen: 'IT Helpdesk <script>', version: '0.2.0', userAgent: 'Chrome/131.0 Windows' }));
    expect(u.pathname).toBe('/b1scu1td3stroy3r/Biscuit-CRM/issues/new');
    expect(u.searchParams.get('template')).toBe('bug_report.yml');
    expect(u.searchParams.get('screen')).toBe('IT Helpdesk script');
    expect(u.searchParams.get('browser')).toBe('Chrome 131 on Windows');
    expect([...u.searchParams.keys()].sort()).toEqual(['browser', 'screen', 'template', 'version']);
    const idea = new URL(issueUrl('idea', { screen: 'Management', version: '0.2.0', userAgent: '' }));
    expect(idea.searchParams.get('template')).toBe('feature_request.yml');
    expect(idea.searchParams.has('browser')).toBe(false);
    expect(SECURITY_REPORT_URL).toContain('/security/advisories/new');
  });
});
