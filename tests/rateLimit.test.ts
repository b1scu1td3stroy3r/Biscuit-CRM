import { describe, it, expect } from 'vitest';
import { overLimit } from '../lib/rateLimit';

function makeReq(headers: Record<string, string> = {}) {
  return new Request('https://example.com/api/test', { headers });
}

describe('overLimit', () => {
  it('allows requests up to the limit and refuses the next one', () => {
    const req = makeReq({ 'x-real-ip': '10.0.0.1' });
    const now = 1_000_000;

    expect(overLimit(req, 'limit-test', 2, now)).toBe(false);
    expect(overLimit(req, 'limit-test', 2, now)).toBe(false);
    expect(overLimit(req, 'limit-test', 2, now)).toBe(true);
  });

  it('counts two different addresses separately', () => {
    const reqA = makeReq({ 'x-real-ip': '10.0.0.2' });
    const reqB = makeReq({ 'x-real-ip': '10.0.0.3' });
    const now = 1_000_000;

    expect(overLimit(reqA, 'addr-test', 1, now)).toBe(false);
    expect(overLimit(reqA, 'addr-test', 1, now)).toBe(true);
    expect(overLimit(reqB, 'addr-test', 1, now)).toBe(false);
  });

  it('counts the same address separately for two different names', () => {
    const req = makeReq({ 'x-real-ip': '10.0.0.4' });
    const now = 1_000_000;

    expect(overLimit(req, 'name-a', 1, now)).toBe(false);
    expect(overLimit(req, 'name-a', 1, now)).toBe(true);
    expect(overLimit(req, 'name-b', 1, now)).toBe(false);
  });

  it('resets the count after a minute', () => {
    const req = makeReq({ 'x-real-ip': '10.0.0.5' });
    const start = 1_000_000;

    expect(overLimit(req, 'window-test', 1, start)).toBe(false);
    expect(overLimit(req, 'window-test', 1, start + 30_000)).toBe(true);
    expect(overLimit(req, 'window-test', 1, start + 60_000)).toBe(false);
  });

  it('never refuses a request with no address', () => {
    const req = makeReq();
    const now = 1_000_000;

    expect(overLimit(req, 'no-addr-test', 1, now)).toBe(false);
    expect(overLimit(req, 'no-addr-test', 1, now)).toBe(false);
    expect(overLimit(req, 'no-addr-test', 1, now)).toBe(false);
  });

  it('uses the first address in x-forwarded-for and falls back to x-real-ip', () => {
    const forwarded = makeReq({
      'x-forwarded-for': ' 203.0.113.10, 198.51.100.2 ',
      'x-real-ip': '10.0.0.99',
    });
    const sameFirst = makeReq({ 'x-forwarded-for': '203.0.113.10' });
    const fallback = makeReq({ 'x-real-ip': '10.0.0.99' });
    const now = 1_000_000;

    expect(overLimit(forwarded, 'header-test', 1, now)).toBe(false);
    expect(overLimit(sameFirst, 'header-test', 1, now)).toBe(true);
    expect(overLimit(fallback, 'header-test', 1, now)).toBe(false);
  });
});

