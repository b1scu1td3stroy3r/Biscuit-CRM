import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { localDocs, reloadLocalDocs } from '../packages/storage/src/localDocs';
import { decodePunycode, glance, lookalike, oneSlip, registeredDomain } from '../packages/storage/src/scamDomains';
import { findScamWords } from '../packages/storage/src/scamWords';
import { checkEmail, checkMessageText, KnownPerson, peopleYouTrust, readAddresses, readHtml, senderProof } from '../packages/storage/src/emailCheck';
import { BANK_KEY, bankState, bankWarnings, CHECKS_KEY, confirmBank, numbersHeld, storedBanksAndChecks } from '../packages/storage/src/paymentGuard';
import { cancelPaymentFile, makePaymentFile } from '../packages/storage/src/supplierPayments';
import { callAdvice, listenForScams, listeningSupport } from '../packages/storage/src/callGuard';

const KNOWN = ['acme.co.uk', 'northernflour.co.uk'];
const people: KnownPerson[] = [
  { name: 'Priya Shah', email: 'priya@acme.co.uk' }, { name: 'Acme Ltd', email: 'priya@acme.co.uk' },
  { name: 'Northern Flour', email: 'accounts@northernflour.co.uk' }, { name: 'Sam Gmail', email: 'sam.real@gmail.com' },
];
const enc = (s: string) => new TextEncoder().encode(s.replace(/\r?\n/g, '\r\n'));
const ids = (r: { signs: { id: string }[] }) => r.signs.map((s) => s.id);

const GMAIL = 'Received: by 2002:a05:6a10 with SMTP id x; Sun, 27 Dec 2026\nReceived: from mail.acme.co.uk (mail.acme.co.uk. [192.0.2.1])\n        by mx.google.com with ESMTPS id y; Sun, 27 Dec 2026\n';
const eml = (o: { from?: string; auth?: string; head?: string; body?: string; type?: string } = {}) => enc(
  `${GMAIL}${o.auth ?? 'Authentication-Results: mx.google.com;\n       dkim=pass header.i=@acme.co.uk;\n       spf=pass (google.com: ok) smtp.mailfrom=priya@acme.co.uk;\n       dmarc=pass (p=REJECT) header.from=acme.co.uk\n'}From: ${o.from ?? 'Priya Shah <priya@acme.co.uk>'}\n${o.head ?? ''}Subject: Hello\nContent-Type: ${o.type ?? 'text/plain; charset=utf-8'}\n\n${o.body ?? 'See you on Tuesday.\n'}`);

describe('lookalike domains', () => {
  it('finds the registered name', () => {
    expect(registeredDomain('mail.a.acme.co.uk')).toBe('acme.co.uk');
    expect(registeredDomain('Mail.Example.COM.')).toBe('example.com');
    expect(registeredDomain('acme.pages.dev')).toBe('acme.pages.dev');
  });
  it('reads international names', () => {
    expect(decodePunycode('mnchen-3ya')).toBe('münchen');
    expect(decodePunycode('80ak6aa92e')).toBe('аррӏе');
    for (const bad of ['', '!!!', 'zzzzzzzzzzzzzzzzzzzz', '-']) expect(() => decodePunycode(bad)).not.toThrow();
  });
  it.each([
    ['acrne.co.uk', 'letters'], ['acme.co.uk.pay-now.com', 'inside'], ['northemflour.co.uk', 'letters'], ['northenflour.co.uk', 'slip'], ['acme.com', 'ending'],
    ['northernflour-payments.com', 'extra'], ['xn--cme-5cd.co.uk', 'letters'], ['paypa1.com', 'letters'], ['rnicrosoft.com', 'letters'],
  ])('%s is caught as %s', (host, how) => expect(lookalike(host, KNOWN)?.how).toBe(how));
  it.each(['acme.co.uk', 'mail.acme.co.uk', 'example.org', 'login.microsoft.com', 'gmail.com', 'tax.service.gov.uk'])('%s is left alone', (host) => expect(lookalike(host, KNOWN)).toBeNull());
  it('still catches a copy that was added as a customer', () => expect(lookalike('acrne.co.uk', [...KNOWN, 'acrne.co.uk'])?.of).toBe('acme.co.uk'));
  it('compares names at a glance', () => {
    expect(glance('vvidget-1')).toBe(glance('widgetl'));
    expect([oneSlip('acme', 'amce'), oneSlip('acme', 'acmee'), oneSlip('acme', 'acme'), oneSlip('acme', 'apex')]).toEqual([true, true, false, false]);
  });
});

describe('scam wording', () => {
  it.each([
    ['Please note our bank details have changed.', 'bank-change'], ['Kindly pay this invoice to our new account.', 'bank-change'], ['We have updated our banking information', 'bank-change'],
    ['We’ve changed our bank, here is the new sort code', 'bank-change'],
    ['Can you read me the six digit code we just sent', 'code'], ['install AnyDesk so I can help', 'remote'], ['move your money into a safe account', 'safe-account'],
    ['I need you to buy some Google Play gift cards', 'gift-card'], ['please keep this confidential for now', 'secret'], ['are you at your desk?', 'boss'],
    ['this is the fraud department at your bank', 'compromised'],
  ])('%s', (text, id) => expect(findScamWords(text).map((s) => s.id)).toContain(id));
  it('sees through invisible characters and line wraps', () => {
    expect(findScamWords('our ba\u200bnk det\u00adails have cha\u200bnged')[0].id).toBe('bank-change');
    expect(findScamWords('our bank details\nhave changed')[0].id).toBe('bank-change');
  });
  it.each(['We will never change our bank details by email.', 'Never share your verification code with anyone.', 'Our bank details have not changed.', 'Thanks for lunch, see you Monday.', 'Invoice 42 attached, payment terms 30 days.'])('leaves alone: %s', (text) => expect(findScamWords(text).filter((s) => s.level === 'danger')).toEqual([]));
  it('on a call, with no full stops, “don’t tell anyone” doesn’t excuse asking for a code', () => {
    const said = "you need to move your money to a safe account please don't tell anyone about this not even your family and stay on the line i just need the code we have sent to your phone can you read me the code";
    expect(findScamWords(said).map((x) => x.id)).toEqual(expect.arrayContaining(['safe-account', 'code', 'secret']));
  });
  it.each(['Never tell anyone your PIN.', 'Do not share this verification code with anyone.', 'we will never ring you and ask you to read out the code', 'We do not ask customers to send us their security code.'])('good advice isn’t a warning: %s', (t) => expect(findScamWords(t).map((x) => x.id)).not.toContain('code'));
  it('notices being asked to pay with gift cards, but not selling them', () => {
    expect(findScamWords('or you can pay with gift cards').map((x) => x.id)).toContain('gift-card');
    expect(findScamWords('We sell gift cards, and you can pay by card or cash.').map((x) => x.id)).not.toContain('gift-card');
  });
  it('one denial doesn’t cover the rest of the message', () => expect(findScamWords('We never ask for your password. Our bank details have changed.')[0].id).toBe('bank-change'));
});

describe('who sent it', () => {
  it('passes a genuine email, without calling it safe', () => {
    const r = checkEmail(eml(), people);
    expect(r.verdict).toBe('clear');
    expect(ids(r)).toEqual(['proof-pass']);
  });
  it('a real mailbox asking for new bank details is still a strong warning', () => expect(checkEmail(eml({ body: 'Our bank details have changed, please pay to the new account.' }), people).verdict).toBe('danger'));
  it('ignores results the sender wrote', () => {
    const headers = (auth: string, by = 'mx.example.net') => [['received', `from evil.example by ${by} with ESMTP id 1`], ['authentication-results', auth]] as [string, string][];
    expect(senderProof(headers('mx.google.com; dmarc=pass header.from=acme.co.uk'), 'acme.co.uk')).toBeNull();
    expect(senderProof(headers('dmarc=pass header.from=acme.co.uk'), 'acme.co.uk')).toBeNull();
    expect(senderProof(headers('mx.example.net; dmarc=pass header.from=acme.co.uk'), 'acme.co.uk')?.dmarc).toBe('pass');
    // Results about some other sender say nothing about this one.
    expect(senderProof(headers('mx.example.net; dmarc=pass header.from=evil.example'), 'acme.co.uk')).toBeNull();
    // The sender chooses this part, so what's inside it doesn't count.
    expect(senderProof(headers('mx.example.net; spf=none smtp.mailfrom="x dmarc=pass "@evil.example; dmarc=fail (dmarc=pass) header.from=acme.co.uk'), 'acme.co.uk')?.dmarc).toBe('fail');
    expect(senderProof([['authentication-results', 'mx.google.com; dmarc=pass']], 'acme.co.uk')).toBeNull();
    // A forged one below your provider's own.
    expect(checkEmail(eml({ auth: 'Authentication-Results: mx.google.com; dmarc=fail header.from=acme.co.uk\nAuthentication-Results: mx.google.com; dmarc=pass header.from=acme.co.uk\n' }), people).verdict).toBe('danger');
  });
  it('reads Microsoft’s, which leaves its name out', () => {
    const h: [string, string][] = [['received', 'from A.eurprd03.prod.outlook.com (2603::1) by B.eurprd03.prod.outlook.com with HTTPS'], ['authentication-results', 'spf=pass (sender IP is 192.0.2.1) smtp.mailfrom=acme.co.uk; dkim=pass header.d=acme.co.uk;dmarc=pass action=none header.from=acme.co.uk;compauth=pass reason=100']];
    expect(senderProof(h, 'acme.co.uk')).toEqual({ spf: 'pass', dkim: 'pass', dmarc: 'pass' });
  });
  it.each([
    ['Priya Shah <priya@acrne.co.uk>', 'from-lookalike'], ['Priya Shah <priya.shah.md@gmail.com>', 'from-impostor'], ['"priya@acme.co.uk" <x@evil.example>', 'from-name-address'],
    ['=?utf-8?B?UHJpeWEgU2hhaA==?= <x@evil.example>', 'from-impostor'], ['Sam Gmail <sam.fake@gmail.com>', 'from-impostor'], ['a@acme.co.uk, b@evil.example', 'from-many'], ['nobody', 'from-many'],
  ])('From: %s → %s', (from, id) => expect(ids(checkEmail(eml({ from, auth: '' }), people))).toContain(id));
  it('two From lines, and replies going to a free mailbox', () => {
    expect(ids(checkEmail(eml({ head: 'From: Boss <x@evil.example>\n' }), people))).toContain('from-many');
    const r = checkEmail(eml({ head: 'Reply-To: priya.acme@gmail.com\n' }), people);
    expect(r.signs.find((s) => s.id === 'reply-elsewhere')?.level).toBe('danger');
  });
  it('reads addresses with quotes, notes and commas', () => {
    expect(readAddresses('"Shah, Priya" (work <no@x.y>) <Priya@Acme.co.uk>, b@c.uk')).toEqual([{ name: 'Shah, Priya', address: 'priya@acme.co.uk' }, { name: '', address: 'b@c.uk' }]);
    expect(readAddresses('"real@acme.co.uk> " <x@evil.example>')[0].address).toBe('x@evil.example');
  });
  it('a scammer who fills in a website form doesn’t become someone you know', () => {
    const contacts = [{ name: 'Priya Shah', company: 'Acme Ltd', email: 'priya@acme.co.uk', stage: 'Sales' }];
    const form = { name: 'Priya Shah', company: 'Acme Ltd', email: 'priya@acme-payments.com', phone: '07700 900999', stage: 'Lead' };
    const r = checkEmail(eml({ from: 'Priya Shah <priya@acme-payments.com>', auth: '' }), peopleYouTrust([...contacts, form], [], []));
    expect(ids(r)).toContain('from-impostor');
    expect(numbersHeld('Acme Ltd', [form])).toEqual([]);
    expect(peopleYouTrust([], [{ name: 'Sam', email: 's@x.uk' }], [{ name: 'Kent Sugar', contact: 'Jo', email: 'j@k.uk' }]).map((p) => p.name)).toEqual(['Sam', 'Kent Sugar', 'Jo']);
  });
  it('says so when it isn’t an email it can read', () => {
    expect(() => checkEmail(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0]))).toThrow(/Outlook \.msg/);
    expect(() => checkEmail(enc('just some words'))).toThrow(/saved email/);
    expect(() => checkEmail(new Uint8Array())).toThrow(/saved email/);
  });
});

describe('links and files', () => {
  const html = (body: string, extra = '') => checkEmail(eml({ type: 'text/html', body }), people).signs.map((s) => s.id + extra);
  it.each([
    ['<a href="https://evil.example/x">www.acme.co.uk</a>', 'link-differs'], ['<A HREF=https://acme.co.uk.evil.example/>Pay</A>', 'link-lookalike'], ['<a href="javascript:alert(1)">Pay</a>', 'link-runs'],
    ['<a href="http://192.0.2.9/login">Sign in</a>', 'link-number'], ['<a href="https://acme.co.uk@evil.example/">Pay</a>', 'link-user'], ['<a href="https://bit.ly/x">Pay</a>', 'link-short'],
    ['<a title=">" href="https&#58;//acrne.co.uk">Pay</a>', 'link-lookalike'], ['<a href="ht\ntps://acrne.co.uk">Pay</a>', 'link-lookalike'], ['<form action="https://evil.example"><input name=p></form>', 'form'],
    ['<a href="https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Facrne.co.uk%2F&data=1">Pay</a>', 'link-lookalike'],
    ['<a href="https://acrne.co.uk">Never closed', 'link-lookalike'], ['<!-- --><script>"</a>"</script><p>our <b>bank</b> details<br>have changed</p>', 'bank-change'],
  ])('%s → %s', (body, id) => expect(html(body)).toContain(id));
  it('leaves ordinary links alone', () => expect(html('<a href="https://www.acme.co.uk/invoice.pdf">invoice.pdf</a> <a href="mailto:a@b.c">a@b.c</a> <a href="https://shop.acme.co.uk">acme.co.uk</a>')).toEqual(['proof-pass']));
  it('attachments, however deep, with disguised names', () => {
    const file = (name: string) => ids(checkEmail(eml({ type: 'multipart/mixed; boundary="b"', body: `--b\nContent-Type: multipart/alternative; boundary=c\n\n--c\nContent-Type: text/plain\nContent-Transfer-Encoding: base64\n\n${btoa('Our bank details have changed')}\n--c--\n--b\nContent-Type: application/octet-stream\nContent-Disposition: attachment; filename="${name}"\n\nAAAA\n--b--\n` }), people));
    expect(file('invoice.pdf.exe')).toEqual(expect.arrayContaining(['file-runs', 'bank-change']));
    expect(file('Invoice.HTML')).toContain('file-page');
    expect(file('invoice\u202efdp.exe')).toContain('file-runs');
    expect(file('=?utf-8?B?aW52b2ljZeKArmZkcC5leGU=?=')).toContain('file-reversed');
    expect(file('invoice.xlsm')).toContain('file-macros');
    expect(file('invoice.pdf')).not.toContain('file-runs');
  });
  it('checks what’s inside a forwarded email', () => expect(ids(checkEmail(eml({ type: 'multipart/mixed; boundary=b', body: '--b\nContent-Type: message/rfc822\n\nFrom: x@y.z\nContent-Type: text/html\n\n<a href="https://acrne.co.uk">x</a>\n--b--' }), people))).toEqual(expect.arrayContaining(['inner', 'link-lookalike'])));
  it('pasted texts', () => {
    expect(checkMessageText('Royal Mail: pay £1.99 now https://royalmail-fees.com/pay', people).verdict).toBe('warning');
    expect(checkMessageText('hi mum', people)).toEqual({ verdict: 'clear', signs: [] });
  });
  it('hostile messages can’t hang the browser', () => {
    const long = 300_000;
    const nasty = [
      '<'.repeat(long), '<a '.repeat(long / 3), '<a href="'.repeat(long / 9), '<!--'.repeat(long / 4), '<script>'.repeat(long / 8), '&#'.repeat(long / 2), 'pay '.repeat(long / 4), 'account '.repeat(long / 8), 'send the '.repeat(long / 9), '='.repeat(long), 'bank details '.repeat(long / 13), 'a.'.repeat(long / 2),
    ];
    const began = performance.now();
    for (const body of nasty) { checkEmail(eml({ type: 'text/html', body }), people); checkMessageText(body, people); }
    checkEmail(enc(`From: ${'('.repeat(long)}\nReply-To: ${'<'.repeat(long)}\nReceived: from ${'by '.repeat(long / 3)}\nAuthentication-Results: ${'('.repeat(long)}\nSubject: ${'=?a?b?'.repeat(long / 6)}\n\nx`), people);
    checkEmail(eml({ type: 'multipart/mixed; boundary=b', body: '--b\nContent-Type: multipart/mixed; boundary=b\n\n'.repeat(5000) }), people);
    expect(performance.now() - began).toBeLessThan(15_000);
  }, 60_000);
  it('never builds a page from the message', () => expect(readHtml('<img src=x onerror=alert(1)>hi').text.trim()).toBe('hi'));
});

const store = new Map<string, string>();
const good = { sortCode: '12-34-56', accountNumber: '12345678' };
const payer = { accountName: 'Biscuit Test', sortCode: '20-00-00', accountNumber: '55779911' };
const bills = () => db.table('financialTransactions');
const setBank = async (all: Record<string, unknown>) => { await db.localDocs.put({ key: BANK_KEY, value: JSON.stringify(all), updatedAt: 't' }); await reloadLocalDocs(); };
const bill = (id: string, over = {}) => bills().put({ id, category: 'Supplier Payable', status: 'Pending', counterparty: 'Kent Sugar', grossAmount: 120.5, netAmount: 100.42, vatAmount: 20.08, reference: `INV-${id}00 [PO: 1]`, invoiceNumber: `INV-${id}00`, ...over });

describe('holding payments', () => {
  beforeEach(async () => {
    store.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    await Promise.all([db.localDocs.clear(), bills().clear()]);
    await setBank({ 'kent sugar': good });
    await bill('1001');
  });
  const state = async (name = 'Kent Sugar') => { const { banks, checks } = await storedBanksAndChecks(); return bankState(name, banks, checks).state; };
  const pay = (format: 'std18' | 'csv' = 'csv', id = '1001') => makePaymentFile({ ids: [id], payer, format });

  it('holds new details, pays them once confirmed, and holds them again when they change', async () => {
    expect(await state()).toBe('new');
    await expect(pay()).rejects.toThrow(/on hold/);
    await expect(pay('std18')).rejects.toThrow(/on hold/);
    await confirmBank(' KENT sugar ', good, 'rang', 'Sam', '01632 960101');
    expect(await state()).toBe('ok');
    await setBank({ 'kent sugar': { ...good, accountNumber: '12345679' } });
    expect(await state()).toBe('changed');
    await expect(pay()).rejects.toThrow(/on hold/);
    expect((await bills().get('1001')).bacsBatchRef).toBeUndefined();
    // "Paid before" can't wave a change through.
    await expect(confirmBank('Kent Sugar', { ...good, accountNumber: '12345679' }, 'paid', 'Sam')).rejects.toThrow(/ring the supplier/);
    await confirmBank('Kent Sugar', { ...good, accountNumber: '12345679' }, 'person', 'Sam');
    const file = await pay();
    expect(file.content).toContain('"123456","12345679","120.50"');
    expect((await storedBanksAndChecks()).checks['kent sugar']).toHaveLength(2);
    // Going back to the first account needs confirming again.
    await setBank({ 'kent sugar': good });
    expect(await state()).toBe('changed');
  });
  it('confirms only what the person was looking at', async () => {
    await setBank({ 'kent sugar': { ...good, accountNumber: '99999999' } });
    await expect(confirmBank('Kent Sugar', good, 'person', 'Sam')).rejects.toThrow(/have changed/);
    await expect(confirmBank('Kent Sugar', { ...good, accountNumber: '99999999' }, 'rang', 'Sam', 'n/a')).rejects.toThrow(/number you rang/);
    expect(await state()).toBe('new');
  });
  it('the same number written differently isn’t a change', async () => {
    await confirmBank('Kent Sugar', good, 'paid', 'Sam');
    await setBank({ 'kent sugar': { sortCode: '12 34 56', accountNumber: '1234 5678' } });
    expect(await state()).toBe('ok');
  });
  it('trusts what’s stored, not a tab’s old copy', async () => {
    await confirmBank('Kent Sugar', good, 'person', 'Sam');
    await db.localDocs.put({ key: BANK_KEY, value: JSON.stringify({ 'kent sugar': { ...good, accountNumber: '66666666' } }), updatedAt: 't' });
    expect(localDocs.getItem(BANK_KEY)).toContain('12345678');
    await expect(pay()).rejects.toThrow(/on hold/);
  });
  it('a bill goes in one file only, even from two tabs at once', async () => {
    await confirmBank('Kent Sugar', good, 'person', 'Sam');
    const both = await Promise.allSettled([pay(), pay()]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const ref = (await bills().get('1001')).bacsBatchRef;
    expect(await cancelPaymentFile(ref)).toBe(1);
    await pay();
    await bills().update('1001', { status: 'Settled' });
    expect(await cancelPaymentFile((await bills().get('1001')).bacsBatchRef)).toBe(0);
    await expect(pay()).rejects.toThrow(/paid or removed/);
  });
  it('one bad bill stops the whole file, and nothing is marked', async () => {
    await confirmBank('Kent Sugar', good, 'person', 'Sam');
    await bill('1002', { counterparty: 'Someone New' });
    await expect(makePaymentFile({ ids: ['1001', '1002'], payer, format: 'csv' })).rejects.toThrow(/Someone New/);
    expect((await bills().get('1001')).bacsBatchRef).toBeUndefined();
    await bill('1003', { category: 'Payroll' });
    await expect(pay('csv', '1003')).rejects.toThrow(/paid or removed/);
  });
  it.each(['__proto__', 'constructor', 'toString'])('a supplier called %s is only a name', async (name) => {
    expect(await state(name)).toBe('missing');
    await db.localDocs.put({ key: BANK_KEY, value: `{${JSON.stringify(name.toLowerCase())}:${JSON.stringify(good)}}`, updatedAt: 't' });
    expect(await state(name)).toBe('new');
    await confirmBank(name, good, 'person', 'Sam');
    expect(await state(name)).toBe('ok');
    expect(({} as any).at).toBe(undefined);
  });
  it('damaged records hold the payment, not wave it through', async () => {
    for (const value of ['nonsense', 'null', '[]', '{"kent sugar":"yes"}', '{"kent sugar":[{}]}', '{"kent sugar":[null]}', '{"kent sugar":[]}']) {
      await db.localDocs.put({ key: CHECKS_KEY, value, updatedAt: 't' });
      expect(await state()).toBe('new');
      await expect(pay()).rejects.toThrow(/on hold/);
    }
  });
  it('points out shared accounts and copied names', () => {
    const banks = { 'kent sugar': good, 'northern flour': good, 'kent suger': { ...good, accountNumber: '11112222' } };
    expect(bankWarnings('Kent Sugar', banks).join(' ')).toMatch(/same account as “northern flour”.*close to “kent suger”/);
    expect(bankWarnings('Harbour Café', banks)).toEqual([]);
  });
  it('finds the numbers already held', () => expect(numbersHeld('Kent Sugar', [{ company: 'kent sugar ', phone: '1' }, { name: 'Kent Sugar', phone: '2', isDeleted: true }, { name: 'X', phone: '3' }])).toEqual(['1']));
});

describe('calls', () => {
  it('one thing no real caller asks for is enough', () => {
    expect(callAdvice(['code']).level).toBe('stop');
    expect(callAdvice(['rush']).level).toBe('check');
    expect(callAdvice(['rush', 'surprise']).level).toBe('stop');
    expect(callAdvice(['nonsense']).level).toBe('none');
  });

  const made: any[] = [];
  const speech = (over: Record<string, unknown> = {}, proto: Record<string, unknown> = { processLocally: false }) => {
    made.length = 0;
    class S { constructor() { made.push(this); } start = vi.fn(); abort = vi.fn(); stop = vi.fn(); static available = vi.fn(async (o: any) => (o.processLocally ? 'available' : 'unavailable')); static install = vi.fn(async () => true); }
    Object.assign(S.prototype, proto); Object.assign(S, over);
    vi.stubGlobal('SpeechRecognition', S); vi.stubGlobal('webkitSpeechRecognition', undefined);
    return S as any;
  };
  const say = (rec: any, text: string, isFinal = true) => rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });

  it('never listens where speech would leave the computer', async () => {
    vi.stubGlobal('SpeechRecognition', undefined); vi.stubGlobal('webkitSpeechRecognition', undefined);
    expect((await listeningSupport()).state).toBe('unsupported');
    speech({}, {}); // an older browser: speech recognition, but only in the cloud
    expect((await listeningSupport()).state).toBe('unsupported');
    await expect(listenForScams({ onSign: () => {}, onStop: () => {} })).rejects.toThrow(/listening is off/);
    speech({ available: async () => 'unavailable' });
    await expect(listenForScams({ onSign: () => {}, onStop: () => {} })).rejects.toThrow(/listening is off/);
    speech({ available: async () => { throw new Error('no'); } });
    expect((await listeningSupport()).state).toBe('unsupported');
    const S = speech();
    Object.defineProperty(S.prototype, 'processLocally', { get: () => false, set: () => {} });
    await expect(listenForScams({ onSign: () => {}, onStop: () => {} })).rejects.toThrow(/wouldn’t keep/);
    expect(made[0].start).not.toHaveBeenCalled();
  });
  it('asks before downloading anything', async () => {
    const S = speech({ available: async (o: any) => (o.langs[0] === 'en-GB' ? 'unavailable' : 'downloadable') });
    expect(await listeningSupport()).toEqual({ state: 'download', lang: 'en-US' });
    expect(S.install).not.toHaveBeenCalled();
  });
  it('reports each sign once, across split phrases, and lets go of everything when stopped', async () => {
    speech();
    const signs: string[] = [], stops: unknown[] = [];
    const track = { stop: vi.fn(), readyState: 'live', addEventListener: vi.fn() } as any;
    const words = vi.fn();
    const l = await listenForScams({ track, onWords: words, onSign: (s) => signs.push(s.id), onStop: (w) => stops.push(w) });
    const rec = made[0];
    expect([rec.processLocally, rec.start.mock.calls[0][0]]).toEqual([true, track]);
    say(rec, ' ');
    expect(words).not.toHaveBeenCalled();
    say(rec, 'can you read me the'); say(rec, 'six digit code please'); say(rec, 'read me the six digit code');
    expect(signs).toEqual(['code']);
    expect(words).toHaveBeenCalled();
    // Someone who never pauses for breath.
    say(rec, 'now move your', false); say(rec, 'now move your money to a safe account', false);
    expect(signs).toEqual(['code', 'safe-account']);
    l.stop(); l.stop();
    expect([track.stop.mock.calls.length, rec.abort.mock.calls.length, rec.onresult, stops]).toEqual([1, 1, null, [null]]);
  });
  it('doesn’t say it’s listening until the microphone’s been allowed', async () => {
    speech();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); } } });
    await expect(listenForScams({ onSign: () => {}, onStop: () => {} })).rejects.toThrow('no');
    expect(made[0].start).not.toHaveBeenCalled();
  });
  it('stops if the browser reaches for the internet, or the shared sound ends', async () => {
    speech();
    const stops: unknown[] = [];
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => {} }] }) } });
    await listenForScams({ onSign: () => {}, onStop: (w) => stops.push(w) });
    made[0].onerror({ error: 'no-speech' });
    expect(stops).toEqual([]);
    made[0].onerror({ error: 'network' });
    expect(stops[0]).toMatch(/stopped it/);
    const track = { stop: vi.fn(), readyState: 'live', addEventListener: vi.fn() } as any;
    await listenForScams({ track, onSign: () => {}, onStop: (w) => stops.push(w) });
    track.readyState = 'ended'; made[1].onend();
    expect(stops[1]).toMatch(/sound stopped/);
    // A browser that keeps giving up isn't restarted for ever.
    await listenForScams({ onSign: () => {}, onStop: (w) => stops.push(w) });
    for (let i = 0; i < 10; i++) made[2].onend?.();
    expect(stops).toHaveLength(3);
  });
});
