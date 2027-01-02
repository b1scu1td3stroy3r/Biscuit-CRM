'use client';

// Sales invoices: create (or start from a won deal), issue, send as PDF from
// the person's own Gmail or Outlook, take payments in any currency, chase
// overdue invoices, and respect credit holds. All data stays in this browser
// and the business's own cloud.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Bell, Check, CreditCard, Download, FileText, Mail, MessagesSquare, Plus, Settings, Trash2, Wallet, X } from 'lucide-react';
import { dayHere, here, country, TaxWord, taxWord, inUK } from '../packages/storage/src/country';
import { db, Contact } from '../packages/storage/src/db';
import { liveQuery } from 'dexie';
import RecordTalk from './RecordTalk';
import { useOpenRecord } from './openRecord';
import { invoiceOrder, linkOrderToInvoice, mayAlreadyBill, orderNet, ordersToInvoice, OrderToInvoice } from '../packages/storage/src/quoteStore';
import {
  CURRENCIES, Invoice, InvoiceLine, ReminderStage, STAGE_LABELS, agedDebtors, belongsTo, canTakeOrder, daysOverdue, displayStatus,
  draftFromDeal, duplicateNumbers, formatMoney, invoiceEmail, invoiceProblems, invoiceTotals, isAlreadyInvoiced, isOpen, lineNet, newDraft,
  invoiceGaps, lateInvoiceNote, reminderDue, reminderEmail, startingVat, ukDate, vatProblem,
} from '../packages/storage/src/invoicing';
import { invoiceFileName, invoicePdf } from '../packages/storage/src/invoicePdf';
import { InvoiceSettings, fetchHomeRate, loadInvoiceSettings, saveSettingsForm, BUSINESS_DETAILS_EVENT, hasDetails } from '../packages/storage/src/invoiceSettings';
import { downloadPdf } from '../packages/storage/src/sendDocument';
import { MailStatus, mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import { connectGoogleMail } from '../packages/storage/src/googleSession';
import { connectMicrosoftMail } from '../packages/storage/src/microsoftSync';
import { VAT_CODES, chargesTax, codesFor, taxLines } from '../packages/storage/src/vat';
import UnrecordedCards from './UnrecordedCards';
import { Unrecorded, unrecordedCards } from '../packages/storage/src/cardCheck';
import StripeConnection, { useStripeAccount } from './StripeConnection';
import PayPalConnection, { usePayPal } from './PayPalConnection';
import { canHavePayPal, checkPayPalLinks, withPayPalLink } from '../packages/storage/src/paypalLinks';
import { canHaveLink, checkPayLinks, withPayLink } from '../packages/storage/src/payLinks';
import { CIS_METHOD } from '../packages/storage/src/cis';
import { draftFromTime, showTime, TimeEntry, toBill } from '../packages/storage/src/timeTracking';
import { Job, jobPrice, jobsToBill } from '../packages/storage/src/jobs';
import { draftFromJob } from '../packages/storage/src/jobStore';
import LongList from './LongList';
import RecurringInvoices from './RecurringInvoices';
import { claimReminder, issueInvoice, markSent, mirrorToContact, payInvoice, releaseReminder, voidInvoice } from '../packages/storage/src/invoiceStore';
import { NO_TAX, RATE_FROM, home, homeUnit, isHome, booksInPounds, takesCards, ukTax, YOUR_RATES } from '../packages/storage/src/homeCurrency';
import { isSample } from '../packages/storage/src/workspace';
import BusinessDetails from './BusinessDetails';

const today = () => dayHere();
const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-purple-400';

const STATUS_STYLE: Record<string, string> = {
  draft: 'bg-slate-700/40 text-slate-300 border-slate-600',
  issued: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  sent: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  part_paid: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  paid: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  void: 'bg-slate-800 text-slate-500 border-slate-700 line-through',
  overdue: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};
const STATUS_LABEL: Record<string, string> = { draft: 'Draft', issued: 'Issued', sent: 'Sent', part_paid: 'Part paid', paid: 'Paid', void: 'Void', overdue: 'Overdue' };

interface Props {
  contacts: Contact[];
  onContactUpdated: () => void;
  canEdit: boolean;
  /** Open a new invoice straight away, for this customer if given. Told when it has. */
  startNew?: { for?: number } | null;
  onStarted?: () => void;
  /** May connect Stripe and PayPal for the business. */
  canConnect?: boolean;
}

/** One damaged invoice, with a list missing, would otherwise stop every invoice being shown. */
const whole = (i: Invoice): Invoice => (i.lines && i.payments && i.reminders ? i : { ...i, lines: i.lines ?? [], payments: i.payments ?? [], reminders: i.reminders ?? [] });

export default function InvoicesDesk({ contacts, onContactUpdated, canEdit, startNew, onStarted, canConnect = false }: Props) {
  const [invoices, setInvoices] = useState<Invoice[] | undefined>(undefined);
  useEffect(() => {
    const sub = liveQuery(() => db.invoices.toArray()).subscribe({ next: (all) => setInvoices(all.map(whole)), error: () => setInvoices([]) });
    return () => sub.unsubscribe();
  }, []);
  const [orders, setOrders] = useState<OrderToInvoice[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => db.table('dispatchOrders').toArray()).subscribe({ next: setOrders, error: () => setOrders([]) });
    return () => sub.unsubscribe();
  }, []);
  const [time, setTime] = useState<TimeEntry[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => db.timeEntries.toArray()).subscribe({ next: setTime, error: () => setTime([]) });
    return () => sub.unsubscribe();
  }, []);
  const [jobs, setJobs] = useState<Job[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => db.jobs.toArray()).subscribe({ next: setJobs, error: () => setJobs([]) });
    return () => sub.unsubscribe();
  }, []);
  const [stripe] = useStripeAccount();
  const paypal = usePayPal();
  const [cardProblems, setCardProblems] = useState<string[]>([]);
  const [paypalProblems, setPaypalProblems] = useState<string[]>([]);
  const [unrecorded, setUnrecorded] = useState<Unrecorded[]>([]);
  const [settings, setSettings] = useState<InvoiceSettings | null>(null);
  const [mail, setMail] = useState<MailStatus>({ provider: null, canSend: false });
  const [editing, setEditing] = useState<Invoice | null>(null);
  const [paying, setPaying] = useState<Invoice | null>(null);
  const [talking, setTalking] = useState<string | null>(null);
  useOpenRecord('invoice', (id) => { setFilter('all'); setTalking(id); });
  const [checking, setChecking] = useState<{ order: OrderToInvoice; found: Invoice[] } | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  /** What to carry on with once the business's details are in. */
  const [needs, setNeeds] = useState<{ then: (s: InvoiceSettings) => void } | null>(null);
  const withDetails = (then: (s: InvoiceSettings) => void) => {
    if (!settings) return;
    if (hasDetails(settings.company)) then(settings); else setNeeds({ then });
  };
  const [showWays, setShowWays] = useState(false);
  const [filter, setFilter] = useState<'open' | 'overdue' | 'draft' | 'paid' | 'all'>('open');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    loadInvoiceSettings().then(setSettings);
    mailStatus().then(setMail).catch(() => {});
    const again = () => { loadInvoiceSettings().then(setSettings); };
    window.addEventListener(BUSINESS_DETAILS_EVENT, again);
    return () => window.removeEventListener(BUSINESS_DETAILS_EVENT, again);
  }, []);

  const blank = (s: InvoiceSettings, customer?: number) => {
    const only = contacts.find((c) => customer != null && c.id === customer) || (contacts.length === 1 ? contacts[0] : null); // or the one customer they have
    return newDraft({
      customerName: only ? only.company || only.name : '', customerEmail: only?.email || '', billingAddress: only?.billingAddress, contactId: only?.id, contactSyncId: (only as any)?.syncId,
      termsDays: only ? termsFor(only, s.termsDays) : s.termsDays, vatCode: startingVat(s.company, only ?? undefined),
    });
  };
  useEffect(() => {
    if (!startNew || !settings || !invoices) return;
    const who = startNew.for;
    withDetails((s) => setEditing(blank(s, who)));
    onStarted?.();
  }, [startNew, settings, invoices]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = invoices || [];
  const t = today();
  const aged = useMemo(() => agedDebtors(all, t), [all, t]);
  const dueReminders = useMemo(
    () => (settings ? all.map(i => ({ inv: i, stage: reminderDue(i, settings.reminders, t) })).filter(x => x.stage) as { inv: Invoice; stage: ReminderStage }[] : []),
    [all, settings, t]
  );
  const shown = all
    .filter(i => {
      const s = displayStatus(i, t);
      if (filter === 'open') return isOpen(i) || i.status === 'draft';
      if (filter === 'overdue') return s === 'overdue';
      if (filter === 'draft') return i.status === 'draft';
      if (filter === 'paid') return i.status === 'paid';
      return true;
    })
    .filter(i => { const want = search.trim().toLowerCase(); return !want || [i.number, i.customerName, i.customerEmail, i.lines?.map(l => l.description).join(' ')].some(x => String(x || '').toLowerCase().includes(want)); })
    .sort((a, b) => (b.issueDate || b.createdAt).localeCompare(a.issueDate || a.createdAt));

  const contactFor = useCallback((inv: Invoice) => contacts.find(c => belongsTo(inv, c as any)), [contacts]);
  const wonDeals = useMemo(() => contacts.filter(c => (Number(c.dealValue) || 0) > 0 && !isAlreadyInvoiced(c as any, all)), [contacts, all]);
  const unbilled = invoices ? ordersToInvoice(orders, all) : [];
  const unbilledTime = useMemo(() => toBill(time, all), [time, all]);
  const unbilledJobs = useMemo(() => jobsToBill(jobs, all), [jobs, all]);
  const duplicates = useMemo(() => duplicateNumbers(all), [all]);

  const say = (kind: 'ok' | 'error', text: string) => {
    setNotice({ kind, text });
    if (kind === 'ok') setTimeout(() => setNotice(n => (n?.text === text ? null : n)), 6000);
  };

  const draftOrder = async (o: OrderToInvoice) => {
    const c = contacts.find(x => x.id === o.contactId);
    withDetails(async ({ termsDays }) => {
      try { setEditing(await invoiceOrder(o.id, c ? termsFor(c, termsDays) : termsDays)); } catch (err) { say('error', err instanceof Error ? err.message : String(err)); }
    });
  };

  const saveDraft = async (inv: Invoice) => {
    const latest = await db.invoices.get(inv.id);
    if (latest && latest.status !== 'draft') throw new Error(`This invoice has already been issued as ${latest.number}.`);
    await db.invoices.put({ ...inv, updatedAt: new Date().toISOString() });
  };

  /** Keep the deal's invoice fields in step, so older screens agree. */
  const mirror = async (inv: Invoice) => {
    await mirrorToContact(inv, contacts);
    onContactUpdated();
  };

  /** A draft can come from a quote, a job or an older version, so this is checked again before it goes out. */
  const named = (press: string) => {
    if (hasDetails(settings?.company)) return true;
    withDetails(() => say('ok', `Saved. Check the invoice, then press ${press} again.`));
    return false;
  };

  const handleIssue = async (inv: Invoice): Promise<Invoice | null> => {
    if (!settings) return null;
    if (!named('Issue')) return null;
    const c = contactFor(inv);
    if (c) {
      const gbp = invoiceTotals(inv).gross * (inv.fxRate || 1);
      const check = canTakeOrder(c as any, all, settings.credit, t, gbp);
      if (!check.ok && !confirm(`${inv.customerName} is on credit hold:\n\n• ${check.reasons.join('\n• ')}\n\nIssue the invoice anyway?`)) return null;
    }
    try {
      const done = await issueInvoice(inv, { prefix: settings.prefix, today: t });
      await mirror(done);
      say('ok', `Issued ${done.number}.`);
      return done;
    } catch (e: any) {
      say('error', e.message);
      return null;
    }
  };

  const handlePdf = async (inv: Invoice) => {
    withDetails(async (s) => downloadPdf(await invoicePdf(inv, s.company, { sample: isSample() }), invoiceFileName(inv, s.company)));
  };

  /** Records anything customers have paid by card or PayPal link. Asked for whenever Invoices opens with either connected. */
  const checkCards = async (quiet: boolean) => {
    // One after the other, so two payments for the same invoice are never recorded at once.
    let first: Error | null = null;
    if (stripe?.connected) first = await checkStripe(quiet || !!paypal?.connected).then(() => null, (e) => e);
    if (paypal?.connected) {
      try {
        const r = await checkPayPalLinks();
        for (const i of r.changed) await mirror(i);
        setPaypalProblems(r.look);
        if (r.paid.length) say('ok', `Paid with PayPal: ${r.paid.map((p) => `${p.number}, ${formatMoney(p.amount, home())}`).join('; ')}.`);
        else if (!quiet && !first && !r.look.length) say('ok', 'No new PayPal payments.');
      } catch (e: any) { first ??= e; }
    }
    if (first && !quiet) say('error', first.message);
  };
  const checkStripe = async (quiet: boolean) => {
      // Both are asked, so trouble with one can't hide what the other found.
      const [typedIn, links] = await Promise.allSettled([unrecordedCards(), checkPayLinks()]);
      const typed = typedIn.status === 'fulfilled' ? typedIn.value : [];
      setUnrecorded(typed);
      if (links.status === 'rejected') throw links.reason;
      const r = links.value;
      for (const i of r.changed) await mirror(i);
      setCardProblems(r.look);
      if (r.paid.length) say('ok', `Paid by card: ${r.paid.map((p) => `${p.number}, ${formatMoney(p.amount, home())}`).join('; ')}.`);
      else if (typedIn.status === 'rejected') throw typedIn.reason;
      else if (!quiet && !r.look.length && !typed.length) say('ok', 'No new card payments.');
  };
  const linked = !!stripe && !!paypal && (stripe.connected || paypal.connected) && canEdit && !!invoices?.length;
  const [asked, setAsked] = useState(false);
  useEffect(() => { if (linked && !asked) { setAsked(true); checkCards(true); } }, [linked, asked]); // eslint-disable-line react-hooks/exhaustive-deps

  const makeLink = async (inv: Invoice) => {
    setBusy(inv.id);
    try {
      const ready = await withPayLink(inv);
      await navigator.clipboard.writeText(ready.payLink!.url).then(() => say('ok', `The card link for ${inv.number} is copied. It also goes in the invoice email and reminders from now on.`), () => say('ok', `Card link for ${inv.number}: ${ready.payLink!.url}`));
    } catch (e: any) { say('error', e.message); } finally { setBusy(null); }
  };
  const makePayPal = async (inv: Invoice) => {
    setBusy(inv.id);
    try {
      const ready = await withPayPalLink(inv), url = ready.paypalLink!.url;
      await navigator.clipboard.writeText(url).then(() => say('ok', `The PayPal link for ${inv.number} is copied. It also goes in the invoice email and reminders from now on.`), () => say('ok', `PayPal link for ${inv.number}: ${url}`));
    } catch (e: any) { say('error', e.message); } finally { setBusy(null); }
  };
  const billTime = async (contactId: number) => {
    const c = contacts.find((x) => x.id === contactId);
    if (!c || !settings) return;
    withDetails(async (s) => {
      try { setEditing(await draftFromTime(c, { termsDays: termsFor(c, s.termsDays), vatCode: startingVat(s.company, c) })); } catch (e: any) { say('error', e.message); }
    });
  };

  const billJob = async (id: string) => {
    const j = unbilledJobs.find((x) => x.id === id);
    const c = j && contacts.find((x) => x.id === j.contactId);
    if (!j || !settings) return;
    if (!c) return say('error', `${j.customerName} isn’t in your customers any more, so add them again first.`);
    withDetails(async (s) => {
      try { setEditing(await draftFromJob(id, c, { termsDays: termsFor(c, s.termsDays), vatCode: startingVat(s.company, c) })); } catch (e: any) { say('error', e.message); }
    });
  };

  const handleSend = async (inv: Invoice) => {
    if (!settings) return;
    if (!named('Send')) return;
    setBusy(inv.id);
    try {
      let ready = inv;
      if (ready.status === 'draft') {
        const issued = await handleIssue(ready);
        if (!issued) return;
        ready = issued;
      }
      const pdf = await invoicePdf(ready, settings.company, { sample: isSample() });
      const email = invoiceEmail(ready, settings.company);
      if (!mail.canSend) {
        downloadPdf(pdf, invoiceFileName(ready, settings.company));
        window.location.href = mailtoLink({ to: [ready.customerEmail], ...email });
        const opened = await markSent(ready.id, ready.customerEmail);
        if (opened) await mirror(opened);
        return say('ok', 'The PDF has downloaded and an email has opened in your mail app: attach the PDF and send. Allow email sending to skip this next time.');
      }
      await sendMail({ to: [ready.customerEmail], ...email, attachments: [{ filename: invoiceFileName(ready, settings.company), contentType: 'application/pdf', data: pdf }] });
      const sent = await markSent(ready.id, ready.customerEmail);
      if (sent) await mirror(sent);
      say('ok', `Sent ${ready.number} to ${ready.customerEmail} from ${mail.from}.`);
    } catch (e: any) {
      say('error', e.message);
    } finally {
      setBusy(null);
    }
  };

  /** Sends whichever reminder is due now, or returns false if none is (for example, it has just been paid). */
  const sendReminder = async (id: string): Promise<{ inv: Invoice; stage: ReminderStage } | null> => {
    if (!settings) return null;
    const claim = await claimReminder(id, settings.reminders, t);
    if (!claim) return null;
    const { invoice: inv, stage } = claim;
    try {
      const email = reminderEmail(inv, stage, settings.company, t);
      if (!mail.canSend) window.location.href = mailtoLink({ to: [inv.customerEmail], ...email });
      else await sendMail({ to: [inv.customerEmail], ...email, attachments: [{ filename: invoiceFileName(inv, settings.company), contentType: 'application/pdf', data: await invoicePdf(inv, settings.company, { sample: isSample() }) }] });
    } catch (e) {
      await releaseReminder(claim);
      throw e;
    }
    return { inv, stage };
  };

  const handleRemind = async (inv: Invoice) => {
    setBusy(inv.id);
    try {
      const done = await sendReminder(inv.id);
      if (!done) return say('ok', `${inv.number} no longer needs a reminder.`);
      say('ok', mail.canSend ? `${STAGE_LABELS[done.stage]} sent for ${inv.number}.` : 'Your mail app has opened with the reminder. Allow email sending to send reminders straight from Biscuit CRM.');
    } catch (e: any) {
      say('error', e.message);
    } finally {
      setBusy(null);
    }
  };

  const handleSendAllReminders = async () => {
    if (!mail.canSend) return say('error', 'Allow email sending first, or send them one at a time from your mail app.');
    let n = 0;
    for (const { inv } of dueReminders) {
      try {
        if (await sendReminder(inv.id)) n++;
      } catch (e: any) {
        say('error', `Stopped at ${inv.number}: ${e.message}`);
        return;
      }
    }
    say('ok', `Sent ${n} reminder${n === 1 ? '' : 's'}.`);
  };

  const handleVoid = async (inv: Invoice) => {
    if (inv.status === 'draft') {
      if (confirm('Delete this draft?')) await db.invoices.delete(inv.id);
      return;
    }
    if (invoiceTotals(inv).paid > 0) return say('error', 'This invoice has payments: raise a credit note instead.');
    if (!confirm(`Void ${inv.number}? The number stays used${inUK() ? ' (HMRC needs an unbroken sequence)' : ', so there’s no gap to explain'} and the ledger entries are reversed.`)) return;
    try {
      const done = await voidInvoice(inv.id, t);
      await mirror(done);
      say('ok', `${inv.number} is void.`);
    } catch (e: any) {
      say('error', e.message);
    }
  };

  if (!settings || invoices === undefined) {
    return <div className="p-6 text-xs text-slate-400">Loading invoices…</div>;
  }

  return (
    <div className="space-y-4">
      {notice && (
        <div role="status" className={`flex items-start justify-between gap-3 p-3 rounded-xl border text-xs ${notice.kind === 'ok' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200' : 'bg-rose-500/10 border-rose-500/30 text-rose-200'}`}>
          <span>{notice.text}</span>
          <button onClick={() => setNotice(null)} aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      <UnrecordedCards found={unrecorded} canEdit={canEdit} onDone={(id) => { setUnrecorded((l) => l.filter((u) => u.id !== id)); onContactUpdated(); }} />
      {cardProblems.length + paypalProblems.length > 0 && <div role="alert" className="space-y-1 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">{[...cardProblems, ...paypalProblems].map((p) => <p key={p}>{p}</p>)}</div>}

      {duplicates.length > 0 && (
        <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Used on more than one invoice: <b className="font-mono">{duplicates.join(', ')}</b>. Invoice numbers must be unique, so void one of each and issue it again.</span>
        </div>
      )}

      {/* Aged debtors */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
        {[['Owed to you', aged.total], ['Not yet due', aged.current], ['1–30 days late', aged.d1_30], ['31–60 days', aged.d31_60], ['61–90 days', aged.d61_90], ['Over 90 days', aged.d90plus]].map(([k, v], i) => (
          <div key={k as string} /* On a phone, only the ones with something in, so the invoices aren't pushed off the screen. */ className={`p-3 rounded-xl border ${i > 1 && !(v as number) ? 'hidden md:block' : ''} ${i === 0 ? 'bg-purple-500/10 border-purple-500/30' : i >= 3 && (v as number) > 0 ? 'bg-rose-500/5 border-rose-500/20' : 'bg-slate-900/60 border-slate-800'}`}>
            <div className="text-[10px] text-slate-400">{k}</div>
            <div className="text-base font-black font-mono text-white">{formatMoney(v as number, home())}</div>
          </div>
        ))}
      </div>

      {/* Email sending */}
      {!mail.canSend && mail.provider && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-amber-500/5 border border-amber-500/25 text-xs text-amber-200">
          <span className="flex items-center gap-2"><Mail className="w-4 h-4" /> Biscuit CRM can send invoices and reminders from your own {mail.provider === 'google' ? 'Gmail' : 'Outlook'} once you allow it. Until then, Send opens your mail app.</span>
          <button onClick={() => (mail.provider === 'google' ? connectGoogleMail() : connectMicrosoftMail())} className={`${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`}>Allow email sending</button>
        </div>
      )}

      {/* Reminders due */}
      {dueReminders.length > 0 && (
        <div className="p-3 rounded-xl bg-rose-500/5 border border-rose-500/25 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-rose-200 flex items-center gap-2"><Bell className="w-4 h-4" /> {dueReminders.length} reminder{dueReminders.length === 1 ? '' : 's'} due today</span>
            {mail.canSend && canEdit && <button onClick={handleSendAllReminders} className={`${btn} bg-rose-600 hover:bg-rose-500 text-white`}>Send all</button>}
          </div>
          <div className="space-y-1">
            {dueReminders.slice(0, 8).map(({ inv, stage }) => (
              <div key={inv.id} className="flex items-center justify-between text-[11px] text-slate-300">
                <span><b className="font-mono">{inv.number}</b> · {inv.customerName} · {formatMoney(invoiceTotals(inv).balance, inv.currency)} · {STAGE_LABELS[stage]}</span>
                {canEdit && <button aria-label={`Send ${inv.number} a reminder`} disabled={busy === inv.id} onClick={() => handleRemind(inv)} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}>Send</button>}
              </div>
            ))}
          </div>
        </div>
      )}

      {filter === 'open' && shown.some(i => i.status === 'draft') && <p className="text-xs text-slate-400">Drafts are listed here too, but nobody owes them until you press Issue or Send.</p>}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {(['open', 'overdue', 'draft', 'paid', 'all'] as const).map(f => (
            <button aria-pressed={filter === f} key={f} onClick={() => setFilter(f)} className={`${btn} ${filter === f ? 'bg-purple-600 text-white' : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'}`}>
              {f === 'open' ? 'Open' : f === 'overdue' ? 'Overdue' : f === 'draft' ? 'Drafts' : f === 'paid' ? 'Paid' : 'All'}
            </button>
          ))}
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {unbilled.length > 0 && (
              <select
                value=""
                aria-label="Invoice an order"
                onChange={e => {
                  const o = unbilled.find(x => x.id === e.target.value);
                  if (!o) return;
                  const found = mayAlreadyBill(o, orders, all, contacts.find(x => x.id === o.contactId) as any);
                  if (found.length) setChecking({ order: o, found });
                  else draftOrder(o);
                }}
                className="bg-amber-500/10 border border-amber-500/40 rounded-lg px-2 py-1.5 text-[11px] text-amber-200"
              >
                <option value="">{unbilled.length === 1 ? '1 dispatched order not invoiced' : `${unbilled.length} dispatched orders not invoiced`}…</option>
                {unbilled.map(o => <option key={o.id} value={o.id}>{o.orderNumber} · {o.customer} · {formatMoney(orderNet(o), home())} + {taxWord()}</option>)}
              </select>
            )}
            {(stripe?.connected || paypal?.connected) && all.length > 0 && <button onClick={() => checkCards(false)} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}><CreditCard className="w-3.5 h-3.5" /> {paypal?.connected ? 'Check payments' : 'Check card payments'}</button>}
            {unbilledTime.length > 0 && (
              <select value="" aria-label="Bill time" onChange={(e) => e.target.value && billTime(Number(e.target.value))} className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] text-slate-200">
                <option value="">Bill time…</option>
                {unbilledTime.map((x) => <option key={x.contactId} value={x.contactId}>{x.name} · {showTime(x.minutes)} · {formatMoney(x.amount, home())}</option>)}
              </select>
            )}
            {unbilledJobs.length > 0 && (
              <select value="" aria-label="Bill a job" onChange={(e) => e.target.value && billJob(e.target.value)} className="bg-amber-500/10 border border-amber-500/40 rounded-lg px-2 py-1.5 text-[11px] text-amber-200">
                <option value="">Bill a job…</option>
                {unbilledJobs.map((j) => <option key={j.id} value={j.id}>{j.number} · {j.customerName} · {j.title} · {formatMoney(jobPrice(j), home())} + {taxWord()}</option>)}
              </select>
            )}
            {wonDeals.length > 0 && (
              <select aria-label="Customer to invoice"
                value=""
                onChange={e => {
                  const c = contacts.find(x => String(x.id) === e.target.value);
                  if (c) withDetails((s) => setEditing(draftFromDeal(c as any, termsFor(c, s.termsDays), startingVat(s.company, c))));
                }}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] text-slate-200"
              >
                <option value="">Invoice a deal…</option>
                {wonDeals.map(c => <option key={c.id} value={c.id}>{c.company || c.name} · {formatMoney(Number(c.dealValue) || 0, (c as any).currency || home())}</option>)}
              </select>
            )}
            <button onClick={() => withDetails((s) => setEditing(blank(s)))} className={`${btn} bg-purple-600 hover:bg-purple-500 text-white`}><Plus className="w-3.5 h-3.5" /> New invoice</button>
            {canConnect && takesCards() && <button onClick={() => setShowWays(true)} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}><Wallet className="w-3.5 h-3.5" /> Ways to pay</button>}
            <button onClick={() => setShowSettings(true)} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}><Settings className="w-3.5 h-3.5" /> Invoice settings</button>
          </div>
        )}
      </div>

      {canEdit && <RecurringInvoices contacts={contacts} settings={settings} invoices={invoices ?? []} stripe={!!stripe?.connected} onMade={() => setFilter('draft')} onPaid={onContactUpdated} />}

      {/* List */}
      {all.length > 10 && <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Invoice number, customer or what it was for" aria-label="Search invoices" className={input} />}
      {shown.length === 0 ? (
        <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400 space-y-2">
          <FileText className="w-6 h-6 mx-auto text-slate-600" />
          <p>{all.length === 0 ? 'No invoices yet. Start one from a deal, or create one from scratch.' : 'Nothing matches this filter.'}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="stack-on-phone w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-3">Number</th>
                <th className="py-2.5 px-3">Customer</th>
                <th className="py-2.5 px-3">Issued</th>
                <th className="py-2.5 px-3">Due</th>
                <th className="py-2.5 px-3 text-right">Total</th>
                <th className="py-2.5 px-3 text-right">Balance</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
              <LongList items={shown} on={`${filter}|${search}`} columns={8}>{(some) => some.map(inv => {
                const tot = invoiceTotals(inv);
                const st = displayStatus(inv, t);
                const late = daysOverdue(inv, t);
                const next = reminderDue(inv, settings.reminders, t);
                const lastReminder = inv.reminders[inv.reminders.length - 1];
                const c = contactFor(inv);
                const hold = c ? canTakeOrder(c as any, all, settings.credit, t) : { ok: true, reasons: [] };
                return (
                  <tr key={inv.id} className="hover:bg-slate-800/40">
                    <th scope="row" className="py-2.5 px-3 font-mono font-bold text-purple-300">{inv.number || <><span aria-hidden="true">—</span><span className="sr-only">Draft</span></>}</th>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-white flex items-center gap-1.5">
                        {inv.customerName || <span className="text-slate-500">No customer</span>}
                        {!hold.ok && <span title={hold.reasons.join('\n')} className="text-[9px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">ON HOLD</span>}
                      </div>
                      <div className="text-[10px] text-slate-500">{inv.customerEmail}</div>
                    </td>
                    <td data-label="Issued" className="py-2.5 px-3 text-slate-400">{inv.issueDate ? ukDate(inv.issueDate) : '—'}</td>
                    <td data-label="Due" className="py-2.5 px-3 text-slate-400">
                      {inv.dueDate ? ukDate(inv.dueDate) : `${inv.termsDays} days`}
                      {late > 0 && <div className="text-[10px] text-rose-400">{late} days late</div>}
                      {lastReminder && <div className="text-[10px] text-slate-500">{STAGE_LABELS[lastReminder.stage]} sent {ukDate(lastReminder.sentAt.slice(0, 10))}</div>}
                    </td>
                    <td data-label="Total" className="py-2.5 px-3 text-right font-mono">
                      {formatMoney(tot.gross, inv.currency)}
                      {!isHome(inv.currency) && <div className="text-[10px] text-slate-500">≈ {formatMoney(tot.grossGBP, home())}</div>}
                    </td>
                    <td data-label="Balance" className="py-2.5 px-3 text-right font-mono font-bold text-white">{inv.status === 'void' ? '—' : formatMoney(inv.status === 'draft' ? tot.gross : tot.balance, inv.currency)}</td>
                    <td data-label="Status" className="py-2.5 px-3"><span className={`px-2 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap ${STATUS_STYLE[st]}`}>{STATUS_LABEL[st]}</span></td>
                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap gap-1 md:justify-end">
                      {inv.status === 'draft' && canEdit && <button aria-label={`Edit ${inv.number || inv.customerName || 'this draft'}`} onClick={() => setEditing(inv)} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}>Edit</button>}
                      {inv.status === 'draft' && canEdit && <button aria-label={`Issue ${inv.number || inv.customerName || 'this draft'}`} onClick={() => handleIssue(inv)} className={`${btn} bg-sky-600 hover:bg-sky-500 text-white`}>Issue</button>}
                      <button onClick={() => setTalking(inv.id)} title="Messages about this invoice" aria-label={`Messages about ${inv.number || inv.customerName || 'this draft'}`} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}><MessagesSquare className="w-3.5 h-3.5" /></button>
                      {inv.status !== 'void' && <button onClick={() => handlePdf(inv)} title="Download PDF" aria-label={`Download PDF of ${inv.number || inv.customerName || 'this draft'}`} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}><Download className="w-3.5 h-3.5" /></button>}
                      {canEdit && (inv.status === 'draft' || isOpen(inv)) && (
                        <button disabled={busy === inv.id} aria-label={`${inv.sentAt ? 'Resend' : 'Send'} ${inv.number || inv.customerName || 'this draft'}`} onClick={() => handleSend(inv)} className={`${btn} bg-indigo-600 hover:bg-indigo-500 text-white`}><Mail className="w-3.5 h-3.5" /> {inv.sentAt ? 'Resend' : 'Send'}</button>
                      )}
                      {canEdit && isOpen(inv) && <button aria-label={`Payment for ${inv.number || inv.customerName || 'this draft'}`} onClick={() => setPaying(inv)} className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`}><Check className="w-3.5 h-3.5" /> Payment</button>}
                      {canEdit && stripe?.connected && canHaveLink(inv) && <button disabled={busy === inv.id} aria-label={`Card link for ${inv.number || inv.customerName || 'this draft'}`} onClick={() => makeLink(inv)} title="Copy a link to pay this by card" className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}><CreditCard className="w-3.5 h-3.5" /> Card link</button>}
                      {canEdit && paypal?.connected && canHavePayPal(inv) && <button disabled={busy === inv.id} aria-label={`PayPal link for ${inv.number || inv.customerName || 'this draft'}`} onClick={() => makePayPal(inv)} title="Copy a link to pay this with PayPal" className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}><Wallet className="w-3.5 h-3.5" /> PayPal link</button>}
                      {canEdit && next && <button aria-label={`${STAGE_LABELS[next]} for ${inv.number || inv.customerName || 'this draft'}`} disabled={busy === inv.id} onClick={() => handleRemind(inv)} className={`${btn} bg-rose-600/80 hover:bg-rose-500 text-white`}><Bell className="w-3.5 h-3.5" /> {STAGE_LABELS[next]}</button>}
                      {canEdit && inv.status !== 'void' && inv.status !== 'paid' && <button onClick={() => handleVoid(inv)} title={inv.status === 'draft' ? 'Delete draft' : 'Void'} aria-label={inv.status === 'draft' ? `Delete draft ${inv.customerName || ''}`.trim() : `Void ${inv.number}`} className={`${btn} bg-slate-800 hover:bg-rose-900/50 text-slate-400`}><Trash2 className="w-3.5 h-3.5" /></button>}
                      </div>
                    </td>
                  </tr>
                );
              })}</LongList>
            </tbody>
          </table>
        </div>
      )}

      {showWays && (
        <Modal title="Ways customers can pay" onClose={() => setShowWays(false)}>
          <p className="mb-4 text-xs text-slate-300">Your bank details go on every invoice. You can also send a link to pay by card or with PayPal.</p>
          <section aria-label="By card, with Stripe" className="space-y-3 rounded-xl border border-slate-800 p-4"><h4 className="text-sm font-bold text-white">By card, with Stripe</h4><StripeConnection status={stripe} canManage={canConnect} /></section>
          <section aria-label="With PayPal" className="mt-4 space-y-3 rounded-xl border border-slate-800 p-4"><h4 className="text-sm font-bold text-white">With PayPal</h4><PayPalConnection status={paypal} canManage={canConnect} /></section>
        </Modal>
      )}

      {editing && (
        <InvoiceEditor
          invoice={editing}
          contacts={contacts}
          company={settings.company}
          defaultTerms={settings.termsDays}
          onCancel={() => setEditing(null)}
          onSave={async inv => {
            try {
              await saveDraft(inv);
              say('ok', 'Draft saved.');
            } catch (e: any) {
              say('error', e.message);
            }
            setEditing(null);
          }}
        />
      )}
      {paying && (
        <PaymentModal
          invoice={paying}
          error={payError}
          onCancel={() => { setPaying(null); setPayError(null); }}
          onSave={async p => {
            try {
              const { cis, ...money } = p;
              // Checked together first, so one can't be saved without the other.
              if (Math.round((money.amount + (cis || 0)) * 100) > Math.round(invoiceTotals(paying).balance * 100)) throw new Error('The payment and the CIS tax come to more than is owed.');
              let after = money.amount > 0 || !cis ? await payInvoice(paying.id, money) : paying;
              if (cis) after = await payInvoice(paying.id, { date: money.date, amount: cis, amountGBP: cis, method: CIS_METHOD, reference: money.reference });
              await mirror(after);
              setPaying(null);
              setPayError(null);
              say('ok', after.status === 'paid' ? `${after.number} is paid in full.` : `Payment recorded. ${formatMoney(invoiceTotals(after).balance, after.currency)} still owed.`);
            } catch (e: any) {
              setPayError(e.message);
            }
          }}
        />
      )}
      {talking && (() => {
        const inv = invoices?.find((i) => i.id === talking);
        return inv && (
          <Modal title={`${inv.number || 'Draft invoice'}, ${inv.customerName || 'no customer'}`} onClose={() => setTalking(null)}>
            <div className="space-y-3">
              <p className="text-xs text-slate-300">{STATUS_LABEL[displayStatus(inv, today())]}. {inv.status === 'draft' || inv.status === 'void' ? `${formatMoney(invoiceTotals(inv).gross, inv.currency)} in total` : `${formatMoney(invoiceTotals(inv).balance, inv.currency)} still owed of ${formatMoney(invoiceTotals(inv).gross, inv.currency)}`}{inv.dueDate ? `, due ${ukDate(inv.dueDate)}` : ''}.</p>
              <RecordTalk key={inv.id} kind="invoice" id={inv.id} />
            </div>
          </Modal>
        );
      })()}
      {checking && (
        <Modal title="Has this order been invoiced?" onClose={() => setChecking(null)}>
          <div className="space-y-3">
          <p className="text-xs text-slate-300">
            {checking.order.customer} already has {checking.found.length === 1 ? 'an invoice' : 'invoices'} that could be for order <span className="font-mono">{checking.order.orderNumber}</span> ({formatMoney(orderNet(checking.order), home())} + {taxWord()}). Check before billing it, so they aren’t charged twice.
          </p>
          <ul className="space-y-1.5">
            {checking.found.slice(0, 8).map(i => {
              const tot = invoiceTotals(i);
              return (
                <li key={i.id} className="flex items-center justify-between gap-3 p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300">
                  <span><b className="font-mono">{i.number || 'Draft'}</b> · {ukDate(i.issueDate || i.createdAt.slice(0, 10))} · {formatMoney(tot.net, i.currency)} + {taxWord()} · {STATUS_LABEL[displayStatus(i, t)]}{tot.netGBP === orderNet(checking.order) ? ' · same amount' : ''}</span>
                  <button
                    onClick={async () => {
                      try {
                        await linkOrderToInvoice(checking.order.id, i.id);
                        say('ok', `${checking.order.orderNumber} is marked as billed on ${i.number || 'that draft'}.`);
                      } catch (err) { say('error', err instanceof Error ? err.message : String(err)); }
                      setChecking(null);
                    }}
                    className={`${btn} shrink-0 bg-emerald-600 hover:bg-emerald-500 text-white`}
                  >It’s this one</button>
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end gap-2">
            <button onClick={() => setChecking(null)} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}>Cancel</button>
            <button onClick={() => { const o = checking.order; setChecking(null); draftOrder(o); }} className={`${btn} bg-purple-600 hover:bg-purple-500 text-white`}>None of these: make a draft</button>
          </div>
          </div>
        </Modal>
      )}
      {needs && <BusinessDetails settings={settings} why="Customers need to see who an invoice is from, so add these first." onClose={() => setNeeds(null)} onSaved={(s) => { const { then } = needs; setSettings(s); setNeeds(null); then(s); }} />}
      {showSettings && (
        <SettingsModal
          settings={settings}
          mail={mail}
          onCancel={() => setShowSettings(false)}
          onSave={async (s, opened) => {
            setSettings(await saveSettingsForm(s, opened));
            setShowSettings(false);
            say('ok', 'Invoice settings saved.');
          }}
        />
      )}
    </div>
  );
}

function termsFor(c: Contact, fallback: number): number {
  const m = /Net (\d+)/.exec(String((c as any).creditTerms || ''));
  if (m) return Number(m[1]);
  if (String((c as any).creditTerms || '').startsWith('Upfront')) return 0;
  return fallback;
}

// ------------------------------------------------------------------ editor

function InvoiceEditor({ invoice, contacts, company, defaultTerms, onCancel, onSave }: { invoice: Invoice; contacts: Contact[]; company: InvoiceSettings['company']; defaultTerms: number; onCancel: () => void; onSave: (i: Invoice) => void }) {
  const [inv, setInv] = useState<Invoice>(invoice);
  const [rateMsg, setRateMsg] = useState<string | null>(null);
  const tot = invoiceTotals(inv);
  const problems = invoiceProblems(inv);
  const set = (p: Partial<Invoice>) => setInv(x => ({ ...x, ...p }));
  const setLine = (i: number, p: Partial<InvoiceLine>) => set({ lines: inv.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) });

  const pickCustomer = (id: string) => {
    const c = contacts.find(x => String(x.id) === id);
    if (!c) return;
    // Lines still on the last customer's starting rate move to this one's.
    const was = startingVat(company, contacts.find((x) => x.id === inv.contactId)), next = startingVat(company, c);
    set({ ...(was !== next ? { lines: inv.lines.map((l) => (l.vatCode === was ? { ...l, vatCode: next } : l)) } : {}), contactId: c.id, contactSyncId: (c as any).syncId, customerName: c.company || c.name, customerEmail: c.email, billingAddress: c.billingAddress || '', termsDays: termsFor(c, defaultTerms), currency: (c as any).currency || inv.currency, source: (c as any).leadSource || (c as any).source || inv.source });
  };

  const getRate = async () => {
    setRateMsg('Getting today’s rate…');
    try {
      const r = await fetchHomeRate(inv.currency);
      set({ fxRate: r });
      setRateMsg(`Today’s reference rate: 1 ${inv.currency} = ${r} ${home()}. You can change it. ${RATE_FROM}`);
    } catch (e: any) {
      setRateMsg(e.message);
    }
  };

  return (
    <Modal title={inv.number ? `Invoice ${inv.number}` : 'Draft invoice'} onClose={onCancel} wide>
      <div className="grid md:grid-cols-2 gap-3" data-quick-customer={inv.contactId}>
        <label className="space-y-1 text-[11px] text-slate-400">Customer from your contacts
          <select className={input} value={inv.contactId ?? ''} onChange={e => pickCustomer(e.target.value)}>
            <option value="">Choose…</option>
            {contacts.map(c => <option key={c.id} value={c.id}>{c.company || c.name}{c.email ? ` · ${c.email}` : ''}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-[11px] text-slate-400">Customer name
          <input className={input} value={inv.customerName} onChange={e => set({ customerName: e.target.value })} />
        </label>
        <label className="space-y-1 text-[11px] text-slate-400">Send to (email)
          <input className={input} type="email" value={inv.customerEmail} onChange={e => set({ customerEmail: e.target.value })} />
        </label>
        <label className="space-y-1 text-[11px] text-slate-400">Billing address
          <textarea className={input} rows={2} value={inv.billingAddress || ''} onChange={e => set({ billingAddress: e.target.value })} />
        </label>
        <label className="space-y-1 text-[11px] text-slate-400">Supply date
          <input className={input} type="date" value={inv.supplyDate || ''} onChange={e => set({ supplyDate: e.target.value || undefined })} />
          <span className="block">When you did the work or delivered the goods. Leave it empty if that’s the invoice date.</span>
        </label>
        <label className="space-y-1 text-[11px] text-slate-400">Payment terms (days)
          <input className={input} type="number" min={0} max={365} value={inv.termsDays} onChange={e => set({ termsDays: Math.max(0, Number(e.target.value) || 0) })} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-[11px] text-slate-400">Currency
            <select className={input} value={inv.currency} onChange={e => { set({ currency: e.target.value, fxRate: isHome(e.target.value) ? 1 : 0 }); setRateMsg(null); }}>
              {CURRENCIES.map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
          {!isHome(inv.currency) && (
            <label className="space-y-1 text-[11px] text-slate-400">{home()} per {inv.currency}
              <div className="flex gap-1">
                <input className={input} type="number" step="0.0001" min={0} value={inv.fxRate || ''} onChange={e => set({ fxRate: Number(e.target.value) || 0 })} />
                <button type="button" onClick={getRate} className={`${btn} bg-slate-800 text-slate-200 whitespace-nowrap`}>Today</button>
              </div>
            </label>
          )}
        </div>
      </div>
      {rateMsg && <p role="status" className="text-[11px] text-slate-400 mt-1">{rateMsg}</p>}

      <div className="mt-4 space-y-2">
        <div className="hidden sm:grid grid-cols-[1fr_70px_100px_130px_90px_24px] gap-2 text-[10px] text-slate-500 uppercase tracking-wider">
          <span>Description</span><span>Qty</span><span>Unit price</span><span>{TaxWord()}</span><span className="text-right">Amount</span><span />
        </div>
        {inv.lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_24px] sm:grid-cols-[1fr_70px_100px_130px_90px_24px] gap-2 items-center rounded-lg border border-slate-800 p-2 sm:border-0 sm:p-0">
            <input className={`${input} col-span-3 sm:col-span-1`} aria-label="Description" value={l.description} onChange={e => setLine(i, { description: e.target.value })} placeholder="What you supplied" />
            <input className={input} aria-label="Quantity" type="number" min={0} step="any" value={l.quantity} onChange={e => setLine(i, { quantity: Number(e.target.value) })} />
            <input className={`${input} col-span-2 sm:col-span-1`} aria-label="Unit price" type="number" min={0} step="any" value={l.unitPrice} onChange={e => setLine(i, { unitPrice: Number(e.target.value) })} />
            <select className={input} aria-label={TaxWord()} value={l.vatCode} onChange={e => setLine(i, { vatCode: e.target.value as any })}>
              {codesFor(l.vatCode).map(v => <option key={v.code} value={v.code}>{v.label}</option>)}
            </select>
            <span className="text-right font-mono text-xs">{formatMoney(lineNet(l), inv.currency)}</span>
            <button type="button" disabled={inv.lines.length === 1} onClick={() => set({ lines: inv.lines.filter((_, j) => j !== i) })} className="text-slate-500 hover:text-rose-400 disabled:opacity-30" aria-label="Remove line"><X className="w-4 h-4" /></button>
          </div>
        ))}
        <button type="button" onClick={() => set({ lines: [...inv.lines, { description: '', quantity: 1, unitPrice: 0, vatCode: startingVat(company, contacts.find((c) => c.id === inv.contactId)) }] })} className={`${btn} bg-slate-800 text-slate-200`}><Plus className="w-3.5 h-3.5" /> Add line</button>
      </div>

      <div className="mt-4 grid md:grid-cols-2 gap-3 items-start">
        <label className="space-y-1 text-[11px] text-slate-400">Note on the invoice (optional)
          <textarea data-quick-customer={inv.contactId} className={input} rows={3} value={inv.notes || ''} onChange={e => set({ notes: e.target.value })} />
        </label>
        <div className="text-xs space-y-1 font-mono">
          <div className="flex justify-between"><span className="text-slate-400">Subtotal</span><span>{formatMoney(tot.net, inv.currency)}</span></div>
          {taxLines(tot.byVat).map(([what, n]) => <div key={what} className="flex justify-between"><span className="text-slate-400">{what}</span><span>{formatMoney(n, inv.currency)}</span></div>)}
          <div className="flex justify-between font-bold text-white text-sm"><span>Total</span><span>{formatMoney(tot.gross, inv.currency)}</span></div>
          {!isHome(inv.currency) && inv.fxRate > 0 && <div className="flex justify-between text-slate-500"><span>In {booksInPounds() ? 'sterling' : home()}</span><span>{formatMoney(tot.grossGBP, home())}{ukTax() && ` (VAT ${formatMoney(tot.vatGBP, home())})`}</span></div>}
        </div>
      </div>

      {!ukTax() && <p role="note" className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">{chargesTax() ? YOUR_RATES : NO_TAX}</p>}
      {vatProblem(inv.lines, company) && <p role="alert" className="mt-3 text-xs text-rose-300 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" /> {vatProblem(inv.lines, company)}</p>}
      {lateInvoiceNote(inv, company, today()) && <p className="mt-3 text-xs text-amber-300">{lateInvoiceNote(inv, company, today())}</p>}
      {invoiceGaps(inv, company).length > 0 && <p className="mt-3 text-xs text-amber-300">{ukTax() ? 'UK invoices must also show' : 'Invoices usually show'} {invoiceGaps(inv, company).join(', ').replace(/, ([^,]*)$/, ' and $1')}.{invoiceGaps(inv, company).some(g => g.startsWith('your')) ? ' Your details are in Invoice settings.' : ''}</p>}
      {problems.length > 0 && <p className="mt-3 text-[11px] text-amber-300 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" /> Before issuing: {problems.join(' ')}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button onClick={onCancel} className={`${btn} bg-slate-800 text-slate-300`}>Cancel</button>
        <button onClick={() => onSave(inv)} className={`${btn} bg-purple-600 hover:bg-purple-500 text-white`}>Save draft</button>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ payments

function PaymentModal({ invoice, error, onCancel, onSave }: { invoice: Invoice; error?: string | null; onCancel: () => void; onSave: (p: { date: string; amount: number; amountGBP: number; method: string; reference?: string; cis?: number }) => void }) {
  const bal = invoiceTotals(invoice).balance;
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState(bal);
  const [gbp, setGbp] = useState<number | ''>(isHome(invoice.currency) ? '' : Math.round(bal * invoice.fxRate * 100) / 100);
  const [method, setMethod] = useState('Bank transfer');
  const [reference, setReference] = useState('');
  const [cis, setCis] = useState('');
  return (
    <Modal title={`Payment for ${invoice.number}`} onClose={onCancel}>
      <div className="space-y-3">
        <p className="text-xs text-slate-400">Still owed: <b className="text-white font-mono">{formatMoney(bal, invoice.currency)}</b></p>
        <label className="block space-y-1 text-[11px] text-slate-400">Date received<input className={input} type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></label>
        <label className="block space-y-1 text-[11px] text-slate-400">Amount ({invoice.currency})<input className={input} type="number" step="0.01" min={0} max={bal} value={amount} onChange={e => setAmount(Number(e.target.value))} /></label>
        {!isHome(invoice.currency) && (
          <label className="block space-y-1 text-[11px] text-slate-400">What landed in your bank ({home()})
            <input className={input} type="number" step="0.01" min={0} value={gbp} onChange={e => setGbp(e.target.value === '' ? '' : Number(e.target.value))} />
            <span className="block text-[10px] text-slate-500">Any difference from the invoice rate ({invoice.fxRate}) is recorded as an exchange gain or loss.</span>
          </label>
        )}
        {ukTax() && invoice.currency === 'GBP' && <label className="block space-y-1 text-[11px] text-slate-400">CIS tax they kept back ({homeUnit()}), if you’re their subcontractor<input className={input} type="number" step="0.01" min={0} max={bal} value={cis} placeholder="0.00" onChange={e => { setCis(e.target.value); setAmount(Math.max(0, Math.round((bal - (Number(e.target.value) || 0)) * 100) / 100)); }} /></label>}
        <label className="block space-y-1 text-[11px] text-slate-400">How
          <select className={input} value={method} onChange={e => setMethod(e.target.value)}>
            {['Bank transfer', 'Card', 'Direct Debit', 'Cash', 'Cheque', 'Other'].map(m => <option key={m}>{m}</option>)}
          </select>
        </label>
        <label className="block space-y-1 text-[11px] text-slate-400">Reference (optional)<input className={input} value={reference} onChange={e => setReference(e.target.value)} /></label>
        {error && <p role="alert" className="text-[11px] text-rose-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} className={`${btn} bg-slate-800 text-slate-300`}>Cancel</button>
          <button
            onClick={() => onSave({ date, amount, amountGBP: isHome(invoice.currency) ? amount : Number(gbp) || Math.round(amount * invoice.fxRate * 100) / 100, method, reference: reference || undefined, cis: Number(cis) > 0 ? Math.round(Number(cis) * 100) / 100 : undefined })}
            className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`}
          >
            Record payment
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ settings

function SettingsModal({ settings, mail, onCancel, onSave }: { settings: InvoiceSettings; mail: MailStatus; onCancel: () => void; onSave: (s: InvoiceSettings, opened: InvoiceSettings) => void }) {
  const [s, setS] = useState<InvoiceSettings>(settings);
  const [opened] = useState(settings); // team sync can change `settings` while this is open
  const co = s.company;
  const setCo = (p: Partial<typeof co>) => setS(x => ({ ...x, company: { ...x.company, ...p } }));
  const field = (label: string, key: keyof typeof co, type = 'text') => (
    <label className="space-y-1 text-[11px] text-slate-400">{label}<input className={input} type={type} value={(co[key] as string) || ''} onChange={e => setCo({ [key]: e.target.value } as any)} /></label>
  );
  return (
    <Modal title="Invoice settings" onClose={onCancel} wide>
      <h3 className="text-xs font-bold text-white mb-2">On every invoice</h3>
      <div className="grid md:grid-cols-3 gap-3">
        {field('Business name', 'name')}
        {field('Email', 'email', 'email')}
        {field('Phone', 'phone')}
        <label className="space-y-1 text-[11px] text-slate-400 md:col-span-3">Address<textarea className={input} rows={2} placeholder={here().addressExample} value={co.address || ''} onChange={e => setCo({ address: e.target.value })} /></label>
        {(ukTax() || (country() !== 'GB' && country() !== 'XX' && !!here().taxNumber)) && field(here().taxNumber!, 'vatNumber')}
        {field(here().companyNumber, 'companyNumber')}
        {field('Bank name', 'bankName')}
        {here().bankCode && field(here().bankCode!, 'sortCode')}
        {!here().ibanOnly && field('Account number', 'accountNumber')}
        {field(here().ibanOnly ? 'IBAN' : 'IBAN (for foreign customers)', 'iban')}
        {field('BIC', 'bic')}
        <label className="space-y-1 text-[11px] text-slate-400 md:col-span-2">Footer (optional)<input className={input} value={co.footer || ''} onChange={e => setCo({ footer: e.target.value })} /></label>
      </div>

      <h3 className="text-xs font-bold text-white mt-5 mb-2">Numbering and terms</h3>
      <div className="grid md:grid-cols-3 gap-3">
        <label className="space-y-1 text-[11px] text-slate-400">Number prefix<input className={input} value={s.prefix} onChange={e => setS({ ...s, prefix: e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || 'INV' })} /></label>
        <label className="space-y-1 text-[11px] text-slate-400">Default payment terms (days)<input className={input} type="number" min={0} value={s.termsDays} onChange={e => setS({ ...s, termsDays: Math.max(0, Number(e.target.value) || 0) })} /></label>
      </div>

      <h3 className="text-xs font-bold text-white mt-5 mb-2">Reminders</h3>
      <div className="space-y-1.5">
        {s.reminders.map((r, i) => (
          <div key={r.stage} className="flex items-center gap-3 text-xs text-slate-300">
            <input aria-label={`Send: ${STAGE_LABELS[r.stage]}`} type="checkbox" checked={r.enabled} onChange={e => setS({ ...s, reminders: s.reminders.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)) })} />
            <span className="w-32">{STAGE_LABELS[r.stage]}</span>
            <input aria-label="Days" className={`${input} w-20`} type="number" value={Math.abs(r.offset)} min={0} onChange={e => setS({ ...s, reminders: s.reminders.map((x, j) => (j === i ? { ...x, offset: (x.offset < 0 ? -1 : 1) * Math.abs(Number(e.target.value) || 0) } : x)) })} />
            <span className="text-slate-500">days {r.offset < 0 ? 'before' : 'after'} the due date</span>
          </div>
        ))}
        <label className="flex items-start gap-2 text-xs text-slate-300 pt-2">
          <input type="checkbox" checked={s.autoSendReminders} disabled={!mail.canSend} onChange={e => setS({ ...s, autoSendReminders: e.target.checked })} className="mt-0.5" />
          <span>Send reminders by themselves whenever Biscuit CRM is open{!mail.canSend && <span className="block text-[10px] text-slate-500">Allow email sending first.</span>}<span className="block text-[10px] text-slate-500">Biscuit CRM has no server holding your mailbox, so reminders go out the next time someone with finance access opens it.</span></span>
        </label>
      </div>

      <h3 className="text-xs font-bold text-white mt-5 mb-2">Credit holds</h3>
      <label className="flex items-center gap-2 text-xs text-slate-300">
        Hold a customer when an invoice is
        <input className={`${input} w-20`} type="number" min={0} value={s.credit.holdAfterDaysOverdue} onChange={e => setS({ ...s, credit: { ...s.credit, holdAfterDaysOverdue: Math.max(0, Number(e.target.value) || 0) } })} />
        days overdue (0 turns this off). Credit limits are set per customer in Credit Control.
      </label>

      <div className="mt-5 flex justify-end gap-2">
        <button onClick={onCancel} className={`${btn} bg-slate-800 text-slate-300`}>Cancel</button>
        <button onClick={() => onSave(s, opened)} className={`${btn} bg-purple-600 hover:bg-purple-500 text-white`}>Save</button>
      </div>
    </Modal>
  );
}

function Modal({ title, children, onClose, wide }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`w-full ${wide ? 'max-w-4xl' : 'max-w-md'} mt-10 rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl`}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-bold text-white">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
