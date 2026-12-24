import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCK, LOCK_KEY, hashPin, isIdle, loadLock, pinProblem, saveLock, verifyPin } from '../lib/appLock';

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe('screen lock', () => {
  it('is off by default and ignores junk', () => {
    const s = store();
    expect(loadLock(s)).toEqual(DEFAULT_LOCK);
    s.setItem(LOCK_KEY, '{nope');
    expect(loadLock(s)).toEqual(DEFAULT_LOCK);
    s.setItem(LOCK_KEY, JSON.stringify({ idleMinutes: 7, action: 'explode' }));
    expect(loadLock(s).idleMinutes).toBe(0);
  });

  it('a lock with no passcode signs out instead, so nobody is locked out for good', () => {
    const s = store();
    saveLock({ idleMinutes: 15, action: 'lock' }, s);
    expect(loadLock(s)).toMatchObject({ idleMinutes: 15, action: 'signout' });
  });

  it('rejects weak passcodes', () => {
    expect(pinProblem('12')).toBeTruthy();
    expect(pinProblem('abcd')).toBeTruthy();
    expect(pinProblem('1111')).toBeTruthy();
    expect(pinProblem('1234')).toBeTruthy();
    expect(pinProblem('4321')).toBeTruthy();
    expect(pinProblem('8264')).toBeNull();
  });

  it('stores only a salted hash and checks it', async () => {
    const h = await hashPin('8264');
    expect(JSON.stringify(h)).not.toContain('8264');
    const again = await hashPin('8264');
    expect(again.pinHash).not.toBe(h.pinHash); // different salt every time
    expect(await verifyPin('8264', h)).toBe(true);
    expect(await verifyPin('8265', h)).toBe(false);
    expect(await verifyPin('8264', {})).toBe(false);
    const s = store();
    saveLock({ idleMinutes: 5, action: 'lock', ...h }, s);
    expect(loadLock(s)).toMatchObject({ idleMinutes: 5, action: 'lock', pinHash: h.pinHash });
  });

  it('locks only after the chosen idle time', () => {
    const s = { idleMinutes: 15, action: 'lock' as const };
    expect(isIdle(0, 14 * 60_000, s)).toBe(false);
    expect(isIdle(0, 15 * 60_000, s)).toBe(true);
    expect(isIdle(0, 10 ** 9, { ...s, idleMinutes: 0 })).toBe(false);
  });
});
