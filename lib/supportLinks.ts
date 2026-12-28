// lib/supportLinks.ts
//
// Links for the Help and support card. Reports go to GitHub issues, which are
// public, so Biscuit fills in only safe details (version, browser, screen) and
// never anything from the business's data. Security problems go to GitHub's
// private vulnerability reporting instead.

export const REPO = 'https://github.com/b1scu1td3stroy3r/Biscuit-CRM';
export const SECURITY_REPORT_URL = `${REPO}/security/advisories/new`;
/** Optional: Biscuit is free, and nothing in it depends on giving. */
export const DONATE_URL = 'https://www.patreon.com/b1scu1td3stroy3r';
/** The front page links to it, and search engines are told it's the same Biscuit. */
export const SOURCEFORGE_URL = 'https://sourceforge.net/projects/biscuit-crm/';
/** Who runs biscuitcrm.app. Data protection law wants a name, not just a project. */
export const MAINTAINER = 'Terry White';
/** Addresses on Biscuit's own domain. Never a personal one: this file is public. */
export const PRIVACY_EMAIL = 'privacy@biscuitcrm.app';
export const SUPPORT_EMAIL = 'support@biscuitcrm.app';
export const GUIDES_URL = `${REPO}#readme`;

/** Browser and system in a few words, e.g. "Chrome 131 on Windows". No version detail beyond the major number. */
export function describeBrowser(ua: string): string {
  const u = ua || '';
  const browser =
    /Edg\/(\d+)/.exec(u) ? `Edge ${/Edg\/(\d+)/.exec(u)![1]}`
    : /OPR\/(\d+)/.exec(u) ? `Opera ${/OPR\/(\d+)/.exec(u)![1]}`
    : /Firefox\/(\d+)/.exec(u) ? `Firefox ${/Firefox\/(\d+)/.exec(u)![1]}`
    : /Chrome\/(\d+)/.exec(u) ? `Chrome ${/Chrome\/(\d+)/.exec(u)![1]}`
    : /Version\/(\d+).*Safari/.exec(u) ? `Safari ${/Version\/(\d+)/.exec(u)![1]}`
    : 'Unknown browser';
  const os = /iPhone|iPad/.test(u) ? 'iOS' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac OS X|Macintosh/.test(u) ? 'macOS' : /CrOS/.test(u) ? 'ChromeOS' : /Linux/.test(u) ? 'Linux' : 'unknown system';
  return `${browser} on ${os}`;
}

/** Only short, plain labels go into a public link. */
const clean = (s: string, max: number) => String(s || '').replace(/[^\w .,&()/-]/g, '').trim().slice(0, max);

export function issueUrl(kind: 'problem' | 'idea', details: { screen: string; version: string; userAgent: string }): string {
  const template = kind === 'problem' ? 'bug_report.yml' : 'feature_request.yml';
  const q = new URLSearchParams({ template, screen: clean(details.screen, 60), version: clean(details.version, 20) });
  if (kind === 'problem') q.set('browser', describeBrowser(details.userAgent));
  return `${REPO}/issues/new?${q.toString()}`;
}
