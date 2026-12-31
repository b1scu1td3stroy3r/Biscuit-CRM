// packages/storage/src/telephony.ts
//
// Phone numbers, click-to-dial links, matching callers to contacts, and
// reading incoming-call webhooks from whatever phone system a business uses.
// Pure functions; the browser recorder is in callRecorder.ts.

import { here } from './country';

/** Countries that drop their first 0 when rung from abroad. Not all do: Italy keeps it. */
const TRUNK_KEPT = /^(44|353|61|64)0/;

export type DialProtocol = 'tel' | 'callto' | 'sip';

/**
 * An international (E.164) number, reading one with no country code as the
 * company's own country's. In the UK, 07700 900123 → +447700900123 and
 * 0044 20 7946 0000 → +442079460000. In the US, (212) 555-0123 → +12125550123.
 * Numbers already starting with + keep their country code. Returns null for
 * anything too short or too long.
 */
export function toE164(input: string, { code, trunk, abroad, min } = here().phone): string | null {
  let s = String(input || '').trim();
  if (!s) return null;
  // Drop extension markers and everything after them.
  s = s.replace(/\s*(ext\.?|x|#)\s*\d+$/i, '');
  const plus = s.startsWith('+');
  let digits = s.replace(/\D/g, '');
  if (!digits) return null;
  if (plus) {
    // +44 (0)20... → drop the trunk zero people often keep in brackets.
    digits = digits.replace(TRUNK_KEPT, '$1');
  } else if (digits.startsWith(abroad)) {
    digits = digits.slice(abroad.length).replace(TRUNK_KEPT, '$1');
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2).replace(TRUNK_KEPT, '$1'); // how most of the world writes it, whatever they dial here
  } else if (trunk && digits.startsWith(trunk)) {
    digits = code + digits.slice(trunk.length);
  } else if (!digits.startsWith(code) || digits.length < min) {
    digits = code + digits;
  }
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

const DIAL_PREFIX: Record<DialProtocol, string> = { tel: 'tel:', callto: 'callto:', sip: 'sip:' };

/** Only these three schemes, whatever a stored setting says: never javascript: or similar. */
export function safeProtocol(value: unknown): DialProtocol {
  return value === 'callto' || value === 'sip' ? value : 'tel';
}

/** The link the operating system or softphone opens: a fixed scheme plus +digits. */
export function dialUrl(protocol: DialProtocol | string | null, phone: string): string | null {
  const e164 = toE164(phone);
  if (!e164) return null;
  return DIAL_PREFIX[safeProtocol(protocol)] + e164;
}

/** Last ten digits: enough to match +44 7700 900123 with 07700900123 or 7700900123. */
export function matchKey(phone: string): string | null {
  const e164 = toE164(phone);
  if (!e164) return null;
  const digits = e164.replace(/\D/g, '');
  return digits.slice(-10);
}

export function findContactByNumber<T extends { phone?: string }>(contacts: T[], phone: string): T | undefined {
  const key = matchKey(phone);
  if (!key) return undefined;
  return contacts.find((c) => c.phone && matchKey(c.phone) === key);
}

export interface CallEvent {
  callId?: string;
  from: string;
  to?: string;
  callerName?: string;
  direction: 'inbound' | 'outbound' | 'unknown';
  /** ringing, answered or ended, as best the payload says. */
  status: 'ringing' | 'answered' | 'ended' | 'unknown';
  /** The phone system said outright that nobody answered. */
  missed?: boolean;
  /** Which colleague took it, from Biscuit's own phone system. */
  by?: string;
}

const FROM_KEYS = ['from', 'caller', 'callerid', 'caller_id', 'callernumber', 'caller_number', 'cli', 'callingnumber', 'calling_number', 'ani', 'from_number', 'fromnumber', 'source', 'phonenumber', 'phone_number', 'number'];
const TO_KEYS = ['to', 'called', 'callednumber', 'called_number', 'dialednumber', 'dialed_number', 'dnis', 'to_number', 'tonumber', 'destination'];
const NAME_KEYS = ['callername', 'caller_name', 'cnam', 'from_name', 'fromname', 'name'];
const ID_KEYS = ['callid', 'call_id', 'callsid', 'call_sid', 'uuid', 'call_uuid', 'id', 'sessionid', 'session_id'];
const STATUS_KEYS = ['status', 'callstatus', 'call_status', 'event', 'eventtype', 'event_type', 'type', 'state'];
const DIRECTION_KEYS = ['direction', 'calldirection', 'call_direction'];

/** Flattens one or two levels of nesting (data, payload, call, ...) into lower-cased keys. */
function flatten(obj: unknown, depth = 0, out: Record<string, unknown> = {}): Record<string, unknown> {
  if (!obj || typeof obj !== 'object' || depth > 2) return out;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = k.toLowerCase();
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      // A nested "from": { "number": ... } shape.
      const inner = v as Record<string, unknown>;
      for (const leaf of ['number', 'phone', 'phonenumber', 'phone_number', 'e164']) {
        const hit = Object.entries(inner).find(([ik]) => ik.toLowerCase() === leaf);
        if (hit && typeof hit[1] === 'string' && !(key in out)) out[key] = hit[1];
      }
      flatten(v, depth + 1, out);
    } else if (!(key in out)) {
      out[key] = v;
    }
  }
  return out;
}

function pick(flat: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = flat[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number') return String(v);
  }
  return undefined;
}

/** Reads a phone system's webhook (JSON or form-encoded). Returns null if no caller number is in it. */
export function parseCallEvent(body: string, contentType = ''): CallEvent | null {
  let data: unknown = null;
  const trimmed = String(body || '').trim();
  if (/json/i.test(contentType) || trimmed.startsWith('{')) {
    try {
      data = JSON.parse(trimmed);
    } catch {
      data = null;
    }
  }
  if (!data) {
    try {
      data = Object.fromEntries(new URLSearchParams(trimmed));
    } catch {
      return null;
    }
  }
  const flat = flatten(data);
  const fromRaw = pick(flat, FROM_KEYS);
  if (!fromRaw || !toE164(fromRaw)) return null;

  const statusRaw = (pick(flat, STATUS_KEYS) || '').toLowerCase();
  // Endings first: "no-answer" and "missed" mean over, even though they mention answering.
  const missed = /missed|no[-_ ]?answer|un-?answered|not[-_ ]?answered|abandon|voicemail|busy|cancel/.test(statusRaw);
  const status: CallEvent['status'] = missed || /^(?!.*pending).*(end|complete|hangup|hang_up|disconnect|finish|missed|busy|no-answer|no_answer|failed|cancel)/.test(statusRaw)
    ? 'ended'
    : /answer|connect|progress|bridged|established/.test(statusRaw)
      ? 'answered'
      : /ring|incoming|offer|alert|initiat|new|start|queued/.test(statusRaw)
        ? 'ringing'
        : 'unknown';
  const dirRaw = (pick(flat, DIRECTION_KEYS) || '').toLowerCase();
  const direction: CallEvent['direction'] = /in/.test(dirRaw) ? 'inbound' : /out/.test(dirRaw) ? 'outbound' : 'unknown';

  return {
    callId: pick(flat, ID_KEYS),
    from: toE164(fromRaw)!,
    to: pick(flat, TO_KEYS),
    callerName: pick(flat, NAME_KEYS),
    direction,
    status,
    ...(missed ? { missed } : {}),
    ...(typeof flat.by === 'string' && flat.by.trim() ? { by: flat.by.trim().slice(0, 60) } : {}),
  };
}

/** A call that rang while Biscuit was closed. The relay keeps it for up to 7 days, but nobody is on the line now. */
export const isMissedCall = (receivedAt: string, now = Date.now()) => now - Date.parse(receivedAt) > 2 * 60_000;

/** Whether an event should pop a screen: a new inbound call that isn't already over. */
export function shouldScreenPop(e: CallEvent): boolean {
  return e.direction !== 'outbound' && e.status !== 'ended';
}

/** Maps the call screen's outcomes onto the call log's. */
export const CALL_LOG_OUTCOME = {
  Connected: 'Spoke with DM',
  Voicemail: 'Left Voicemail',
  Gatekeeper: 'Gatekeeper Block',
  'Busy / No Answer': 'Busy / No Answer',
  'Wrong number': 'Wrong Number',
  'Scam call': 'Scam Call',
} as const;
