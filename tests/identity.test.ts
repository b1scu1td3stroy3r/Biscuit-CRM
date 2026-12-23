import { describe, it, expect } from 'vitest';
import { decideRole, fetchMicrosoftIdentity, googleIdentity, isPersonalEmail, roleFromJobTitle } from '../packages/storage/src/identity';

describe('isPersonalEmail', () => {
  it('spots consumer mailboxes', () => {
    for (const e of ['a@gmail.com', 'B@Outlook.com', 'c@hotmail.co.uk', 'd@icloud.com', 'e@yahoo.co.uk', 'f@btinternet.com', 'g@proton.me']) {
      expect(isPersonalEmail(e)).toBe(true);
    }
  });
  it('treats company domains as work accounts', () => {
    expect(isPersonalEmail('terry@biscuit.co.uk')).toBe(false);
    expect(isPersonalEmail('x@gmail.co.uk.evil.com')).toBe(false);
    expect(isPersonalEmail('')).toBe(false);
  });
});

describe('roleFromJobTitle', () => {
  it.each([
    ['Managing Director', 'MD'],
    ['CEO & Founder', 'MD'],
    ['Owner', 'MD'],
    ['Finance Director', 'Finance'],
    ['Accounts Assistant', 'Finance'],
    ['Senior Buyer', 'Procurement'],
    ['Warehouse Supervisor', 'Operations'],
    ['Customer Service Advisor', 'Customer Services'],
    ['HR Business Partner', 'HR'],
    ['Marketing Executive', 'Marketing'],
    ['IT Support Engineer', 'IT'],
    ['Account Manager', 'Sales'],
    ['Business Development Manager', 'Sales'],
  ])('%s → %s', (title, role) => {
    expect(roleFromJobTitle(title)).toBe(role);
  });
  it('gives up on titles it cannot place', () => {
    expect(roleFromJobTitle('Wizard')).toBeNull();
    expect(roleFromJobTitle('')).toBeNull();
    expect(roleFromJobTitle(undefined)).toBeNull();
  });
  it('does not read "MD" inside other words', () => {
    expect(roleFromJobTitle('Admin')).toBeNull();
  });
});

describe('decideRole', () => {
  it('personal email means sole trader with MD', () => {
    expect(decideRole({ email: 'terry@gmail.com', jobTitle: 'Sales Assistant' })).toEqual({ personal: true, role: 'MD', roleSource: 'personal' });
  });
  it('work account uses the job title', () => {
    expect(decideRole({ email: 'a@acme.co.uk', jobTitle: 'Payroll Officer' })).toEqual({ personal: false, role: 'Finance', roleSource: 'job_title' });
  });
  it('work account with no usable title has no role yet', () => {
    expect(decideRole({ email: 'a@acme.co.uk' })).toEqual({ personal: false, role: null, roleSource: null });
  });
});

describe('providers', () => {
  it('Google Workspace accounts must choose (no job title from Google)', () => {
    expect(googleIdentity('Jo@Acme.co.uk', 'Jo Bloggs')).toMatchObject({ provider: 'google', email: 'jo@acme.co.uk', role: null });
    expect(googleIdentity('jo@gmail.com', 'Jo')).toMatchObject({ role: 'MD', roleSource: 'personal' });
  });
  it('reads Microsoft Graph /me', async () => {
    const fake = (async (url: string, init: any) => {
      expect(url).toContain('/v1.0/me');
      expect(init.headers.Authorization).toBe('Bearer tok');
      return new Response(JSON.stringify({ displayName: 'Sam Lee', mail: 'Sam@Acme.co.uk', jobTitle: 'Operations Manager' }));
    }) as any;
    expect(await fetchMicrosoftIdentity('tok', fake)).toMatchObject({ provider: 'microsoft', email: 'sam@acme.co.uk', jobTitle: 'Operations Manager', role: 'Operations', roleSource: 'job_title' });
  });
  it('a personal Microsoft account is a sole trader', async () => {
    const fake = (async () => new Response(JSON.stringify({ displayName: 'T', userPrincipalName: 't@outlook.com' }))) as any;
    expect(await fetchMicrosoftIdentity('tok', fake)).toMatchObject({ role: 'MD', personal: true });
  });
  it('fails clearly when Graph refuses', async () => {
    const fake = (async () => new Response('no', { status: 401 })) as any;
    await expect(fetchMicrosoftIdentity('tok', fake)).rejects.toThrow('401');
  });
});
