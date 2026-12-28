import { describe, expect, it } from 'vitest';
import { joinSaid } from '../lib/dictate';
import { lockSoon, isIdle } from '../lib/appLock';
import { pickVoice, pieces } from '../lib/readAloud';

const v = (name: string, lang: string, localService: boolean, d = false) => ({ name, lang, localService, default: d });

describe('reading aloud', () => {
  it('never uses a voice that sends the words away', () => {
    expect(pickVoice([v('Google UK English', 'en-GB', false, true)])).toBeNull();
    expect(pickVoice([v('Google UK English', 'en-GB', false, true), v('Local US', 'en-US', true)])!.name).toBe('Local US');
    // Not said either way isn't a promise.
    expect(pickVoice([{ name: 'x', lang: 'en-GB' } as any])).toBeNull();
  });
  it('prefers a British voice, then the computer’s own choice, and only English', () => {
    expect(pickVoice([v('US', 'en-US', true, true), v('GB', 'en_GB', true)])!.name).toBe('GB');
    expect(pickVoice([v('A', 'en-US', true), v('B', 'en-US', true, true)])!.name).toBe('B');
    expect(pickVoice([v('FR', 'fr-FR', true, true)])).toBeNull();
  });
  it('splits at sentences and loses nothing', () => {
    expect(pieces('Pay £1,250.50 by Friday.  Thanks! Any questions?')).toEqual(['Pay £1,250.50 by Friday.', 'Thanks!', 'Any questions?']);
    const long = `${'word '.repeat(200)}end`;
    expect(pieces(long).every((p) => p.length <= 220)).toBe(true);
    expect(pieces(long).join(' ')).toBe(long);
    expect(pieces('x'.repeat(500)).join('')).toBe('x'.repeat(500));
    expect(pieces('  \n ')).toEqual([]);
  });
});

describe('dictating', () => {
  it('adds a space and a capital only where they belong', () => {
    expect(joinSaid('', 'hello there')).toBe('Hello there');
    expect(joinSaid('Called today.', 'no answer')).toBe(' No answer');
    expect(joinSaid('Called', 'today ')).toBe(' today');
    expect(joinSaid('Called ', 'today')).toBe('today');
    expect(joinSaid('One\n', 'two')).toBe('Two');
    expect(joinSaid('One', '  ')).toBe('');
  });
});

describe('the warning before Biscuit locks', () => {
  const s = { idleMinutes: 5, action: 'lock' as const }, min = 60_000;
  it('comes in the last minute, and not when the lock is off', () => {
    expect([3.9, 4, 4.9].map((m) => lockSoon(0, m * min, s))).toEqual([false, true, true]);
    expect([lockSoon(0, 5 * min, s), isIdle(0, 5 * min, s)]).toEqual([false, true]);
    expect(lockSoon(0, 99 * min, { ...s, idleMinutes: 0 })).toBe(false);
  });
});
