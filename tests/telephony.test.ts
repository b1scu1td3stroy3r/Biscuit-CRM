import { describe, expect, it, vi } from 'vitest';
import { dialUrl, findContactByNumber, isMissedCall, matchKey, parseCallEvent, shouldScreenPop, toE164 } from '../packages/storage/src/telephony';
import { recordingFileName, saveRecordingToGoogleDrive, saveRecordingToOneDrive } from '../packages/storage/src/callRecorder';
import { testRelay } from '../packages/storage/src/relayClient';

describe('calls while Biscuit was closed', () => {
  it('count as missed after two minutes', () => {
    const now = Date.parse('2026-12-28T09:00:00Z');
    expect([isMissedCall('2026-12-28T08:59:00Z', now), isMissedCall('2026-12-26T14:00:00Z', now)]).toEqual([false, true]);
  });
});

describe('phone numbers', () => {
  it.each([
    ['07700 900123', '+447700900123'],
    ['+44 (0)20 7946 0000', '+442079460000'],
    ['0044 20 7946 0000', '+442079460000'],
    ['447700900123', '+447700900123'],
    ['7700900123', '+447700900123'],
    ['+1 (415) 555-0100', '+14155550100'],
    ['020 7946 0000 ext 204', '+442079460000'],
  ])('%s → %s', (input, expected) => {
    expect(toE164(input)).toBe(expected);
  });

  it('rejects junk', () => {
    expect(toE164('')).toBeNull();
    expect(toE164('abc')).toBeNull();
    expect(toE164('123')).toBeNull();
    expect(toE164('+1234567890123456789')).toBeNull();
  });

  it('builds dial links in international format', () => {
    expect(dialUrl('tel', '07700 900123')).toBe('tel:+447700900123');
    expect(dialUrl('sip', '020 7946 0000')).toBe('sip:+442079460000');
    expect(dialUrl('tel', 'javascript:alert(1)')).toBeNull();
    expect(dialUrl('javascript', '07700900123')).toBe('tel:+447700900123');
  });

  it('matches callers whichever way the number was written', () => {
    const contacts = [{ name: 'Jo', phone: '07700 900123' }, { name: 'Sam', phone: '+44 20 7946 0000' }];
    expect(matchKey('+447700900123')).toBe(matchKey('07700900123'));
    expect(findContactByNumber(contacts, '+447700900123')?.name).toBe('Jo');
    expect(findContactByNumber(contacts, '02079460000')?.name).toBe('Sam');
    expect(findContactByNumber(contacts, '+447700900999')).toBeUndefined();
  });
});

describe('incoming call webhooks', () => {
  it('reads a form-encoded webhook (Twilio style)', () => {
    const e = parseCallEvent('CallSid=CA123&From=%2B447700900123&To=%2B442079460000&CallStatus=ringing&Direction=inbound', 'application/x-www-form-urlencoded');
    expect(e).toEqual({ callId: 'CA123', from: '+447700900123', to: '+442079460000', callerName: undefined, direction: 'inbound', status: 'ringing' });
  });

  it('reads nested JSON (RingCentral style)', () => {
    const body = JSON.stringify({ event: '/telephony/sessions', body: { telephonySessionId: 's1', parties: [], from: { phoneNumber: '+447700900123', name: 'Jo Bloggs' }, direction: 'Inbound', status: { code: 'Proceeding' } } });
    const e = parseCallEvent(body, 'application/json')!;
    expect(e.from).toBe('+447700900123');
    expect(e.direction).toBe('inbound');
  });

  it('reads flat JSON with UK national numbers (4Com style)', () => {
    const e = parseCallEvent('{"call_id":"77","caller_number":"07700900123","caller_name":"Jo","event_type":"call.incoming"}')!;
    expect(e).toMatchObject({ callId: '77', from: '+447700900123', callerName: 'Jo', status: 'ringing' });
    expect(shouldScreenPop(e)).toBe(true);
  });

  it('treats missed, no-answer and completed as ended, and outbound calls as no pop', () => {
    for (const s of ['completed', 'no-answer', 'missed', 'hangup', 'busy']) {
      expect(parseCallEvent(`{"from":"07700900123","status":"${s}"}`)!.status).toBe('ended');
    }
    expect(parseCallEvent('{"from":"07700900123","status":"answered"}')!.status).toBe('answered');
    const out = parseCallEvent('{"from":"07700900123","direction":"outbound","status":"ringing"}')!;
    expect(shouldScreenPop(out)).toBe(false);
  });

  it('ignores events with no usable caller number', () => {
    expect(parseCallEvent('{"status":"ringing"}')).toBeNull();
    expect(parseCallEvent('{"from":"anonymous"}')).toBeNull();
    expect(parseCallEvent('not json, not a form')).toBeNull();
  });
});

describe('recordings', () => {
  it('names files safely', () => {
    expect(recordingFileName('Jo O’Brien / Acme', new Date('2026-12-23T11:05:00Z'), 'audio/webm;codecs=opus')).toBe('Call_Jo_OBrien_Acme_20261223_1105.webm');
    expect(recordingFileName('', new Date('2026-12-23T11:05:00Z'), 'audio/mp4')).toBe('Call_call_20261223_1105.m4a');
  });

  it('uploads to Google Drive into the recordings folder, creating it once', async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method || 'GET'} ${url.split('?')[0]}`);
      if (url.includes('/drive/v3/files?q=')) return Response.json({ files: [] });
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?fields=id')) return Response.json({ id: 'folder1' });
      if (url.includes('uploadType=resumable')) {
        expect(JSON.parse(String(init!.body))).toEqual({ name: 'a.webm', parents: ['folder1'] });
        return new Response(null, { status: 200, headers: { location: 'https://upload.test/session' } });
      }
      if (url === 'https://upload.test/session') return Response.json({ id: 'file1', webViewLink: 'https://drive.test/file1' });
      return new Response('no', { status: 404 });
    });
    const r = await saveRecordingToGoogleDrive('tok', new Blob(['x'], { type: 'audio/webm' }), 'a.webm', fetchMock as unknown as typeof fetch);
    expect(r).toEqual({ provider: 'google', fileId: 'file1', webUrl: 'https://drive.test/file1', name: 'a.webm' });
    expect(calls).toHaveLength(4);
  });

  it('uploads to OneDrive in Graph-sized chunks', async () => {
    const ranges: string[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('createUploadSession')) {
        expect(url).toContain('/special/approot:/Recordings/');
        return Response.json({ uploadUrl: 'https://upload.test/od' });
      }
      ranges.push(String((init!.headers as Record<string, string>)['Content-Range']));
      return Response.json({ id: 'od1', webUrl: 'https://onedrive.test/od1' }, { status: ranges.length < 2 ? 202 : 201 });
    });
    const size = 320 * 1024 * 10 + 5;
    const r = await saveRecordingToOneDrive('tok', new Blob([new Uint8Array(size)]), 'b.webm', fetchMock as unknown as typeof fetch);
    expect(ranges).toEqual([`bytes 0-${3276799}/${size}`, `bytes 3276800-${size - 1}/${size}`]);
    expect(r.fileId).toBe('od1');
  });
});

describe('relay settings check', () => {
  it('explains what is wrong without collecting events', async () => {
    const f = (status: number) => (async () => new Response('{}', { status })) as unknown as typeof fetch;
    expect(await testRelay({ url: 'http://x.test', pullToken: 't', storageKey: 'k' })).toMatch(/https/);
    expect(await testRelay({ url: 'https://x.test', pullToken: 't', storageKey: 'k' }, f(401))).toMatch(/pull token/);
    expect(await testRelay({ url: 'https://x.test', pullToken: 't', storageKey: 'k' }, f(200))).toBeNull();
  });
});
