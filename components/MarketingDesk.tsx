'use client';

// Marketing: email campaigns sent from the business's own Gmail or Outlook,
// consent and unsubscribes kept properly, and results traced from campaign to
// lead to paid invoice. Replaces the Mailchimp connector: no subscription needed.

import { inUK } from '../packages/storage/src/country';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { Building2, CalendarDays, ClipboardList, AlertTriangle, BarChart3, Megaphone, Mail, Pause, Play, Plus, Globe, Send, ShieldCheck, Trash2, Users, X, Zap, Star, Gift, BadgePercent, Filter, MessageSquareQuote, Share2, BookOpen, Handshake } from 'lucide-react';
import { db, Contact } from '../packages/storage/src/db';
import {
  CONSENT_LABELS, Campaign, Consent, MERGE_FIELDS, Suppression, buildRecipients, campaignCode, campaignResult, newCampaign,
  renderCampaignEmail, segmentContacts, unknownMergeFields,
} from '../packages/storage/src/marketing';
import { Invoice, formatMoney } from '../packages/storage/src/invoicing';
import { BUSINESS_DETAILS_EVENT, loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { MailStatus, mailStatus, sendMail } from '../packages/storage/src/mailer';
import { connectGoogleMail } from '../packages/storage/src/googleSession';
import { connectMicrosoftMail } from '../packages/storage/src/microsoftSync';
import { dailyLimit, sendCampaign, sentToday, SendProgress } from '../packages/storage/src/campaignSender';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import { resubscribe, suppress } from '../packages/storage/src/unsubscribes';
import { loadIdentity } from '../packages/storage/src/identity';
import FindBusinesses from './FindBusinesses';
import Automations from './Automations';
import CustomerGroups from './CustomerGroups';
import { useGroups } from './useGroups';
import Webhooks from './Webhooks';
import ApiKeys from './ApiKeys';
import AdResults from './AdResults';
import MarketingResults from './MarketingResults';
import Partners from './Partners';
import WebForms from './WebForms';
import Surveys from './Surveys';
import Reviews from './Reviews';
import Funnels from './Funnels';
import CustomerCourses from './CustomerCourses';
import Happenings from './Happenings';
import Website from './Website';
import type { EmployeeProfile } from '../packages/storage/src/db';
import SocialPosts, { nowHere } from './SocialPosts';
import { isDue, SocialPost } from '../packages/storage/src/socialPosts';
import { ReferralsPanel } from './Referrals';
import { LoyaltyTab } from './LoyaltyPanel';
import { needsCall, SurveyResponse } from '../packages/storage/src/surveyStore';
import { needsReply, PublicReview } from '../packages/storage/src/reviews';
import type { CourseAsk } from '../packages/storage/src/memberClient';
import type { Enquiry } from '../packages/storage/src/webFormStore';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-rose-400';
export const leadSources = () => ['Website', 'Referral', 'Partner', 'Event', 'Cold call', 'Phone call', 'Social media', 'Advert', 'Existing customer', ...(inUK() ? ['Companies House'] : []), 'Local search', 'Other'];

function useLive<T>(query: () => Promise<T[]>): T[] | undefined {
  const [rows, setRows] = useState<T[] | undefined>(undefined);
  useEffect(() => {
    const sub = liveQuery(query).subscribe({ next: setRows, error: () => setRows([]) });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return rows;
}

export default function MarketingDesk({ contacts, onDataChanged, onOpenContact, by, me, money = false }: { /** Whether they see the money side of Biscuit CRM. */ money?: boolean; me: Pick<EmployeeProfile, 'id' | 'name' | 'department'>; /** Whoever's using it, for the record of who asked. */ by: string; contacts: Contact[]; onDataChanged: () => void; onOpenContact?: (c: Contact) => void }) {
  const waiting = (useLive<Enquiry>(() => db.enquiries.where('status').equals('new').toArray()) || []).length;
  const calls = (useLive<SurveyResponse>(() => db.surveyResponses.toArray()) || []).filter(needsCall).length;
  const toReply = (useLive<PublicReview>(() => db.publicReviews.toArray()) || []).filter(needsReply).length;
  const due = (useLive<SocialPost>(() => db.socialPosts.toArray()) || []).filter((p) => isDue(p, nowHere())).length;
  const asks = (useLive<CourseAsk>(() => db.courseAsks.filter((a) => !a.done).toArray()) || []).length;
  const campaigns = useLive<Campaign>(() => db.campaigns.toArray());
  const suppressions = useLive<Suppression>(() => db.marketingSuppressions.toArray());
  const invoices = useLive<Invoice>(() => db.invoices.toArray());
  const [tab, setTab] = useState<'campaigns' | 'find' | 'website' | 'events' | 'social' | 'forms' | 'funnels' | 'courses' | 'surveys' | 'reviews' | 'automations' | 'groups' | 'referrals' | 'partners' | 'loyalty' | 'audience' | 'adverts' | 'results'>('campaigns');
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [mail, setMail] = useState<MailStatus>({ provider: null, canSend: false });
  const [business, setBusiness] = useState({ name: '', address: '' });

  useEffect(() => {
    mailStatus().then(setMail).catch(() => {});
    const read = () => { loadInvoiceSettings().then(s => setBusiness({ name: s.company.name, address: s.company.address || '' })).catch(() => {}); };
    read();
    window.addEventListener(BUSINESS_DETAILS_EVENT, read);
    return () => window.removeEventListener(BUSINESS_DETAILS_EVENT, read);
  }, []);

  if (!campaigns || !suppressions || !invoices) return <div className="p-6 text-xs text-slate-400">Loading marketing…</div>;
  const live = contacts.filter(c => !c.isDeleted);

  return (
    <div className="p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2"><Mail className="w-5 h-5 text-rose-400" /> Marketing</h1>
          <p className="text-xs text-slate-400 mt-1">Campaigns go out from your own {mail.provider === 'microsoft' ? 'Outlook' : mail.provider === 'google' ? 'Gmail' : 'mailbox'}. Consent and unsubscribes are kept here, and results are traced to paid invoices.</p>
        </div>
        <div className="flex flex-wrap gap-1">
          {([['campaigns', 'Campaigns', Send], ...(inUK() ? [['find', 'Find businesses', Building2] as const] : []), ['website', 'Website', Globe], ['events', 'Events', CalendarDays], ['social', due ? `Social posts (${due} due)` : 'Social posts', Share2], ['forms', waiting ? `Website forms (${waiting} new)` : 'Website forms', ClipboardList], ['funnels', 'Funnels', Filter], ['courses', asks ? `Courses (${asks} asking)` : 'Courses', BookOpen], ['surveys', calls ? `Surveys (${calls} to call)` : 'Surveys', Star], ['reviews', toReply ? `Reviews (${toReply} to answer)` : 'Reviews', MessageSquareQuote], ['automations', 'Automations', Zap], ['groups', 'Groups', Users], ['referrals', 'Referrals', Gift], ['partners', 'Partners', Handshake], ['loyalty', 'Loyalty', BadgePercent], ['audience', 'Audience & consent', ShieldCheck], ['adverts', 'Adverts', Megaphone], ['results', 'Results', BarChart3]] as const).map(([id, label, Icon]) => (
            <button aria-pressed={tab === id} key={id} onClick={() => setTab(id)} className={`${btn} ${tab === id ? 'bg-rose-600 text-white' : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'}`}><Icon className="w-3.5 h-3.5" /> {label}</button>
          ))}
        </div>
      </div>

      {!mail.canSend && mail.provider && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-amber-500/5 border border-amber-500/25 text-xs text-amber-200">
          <span>Allow Biscuit CRM to send email from your {mail.provider === 'google' ? 'Gmail' : 'Outlook'} to send campaigns.</span>
          <button onClick={() => (mail.provider === 'google' ? connectGoogleMail() : connectMicrosoftMail())} className={`${btn} bg-amber-500 text-slate-950`}>Allow email sending</button>
        </div>
      )}

      {tab === 'campaigns' && (
        <CampaignList
          campaigns={campaigns}
          contacts={live}
          invoices={invoices}
          onNew={() => setEditing(newCampaign())}
          onOpen={setEditing}
        />
      )}
      {tab === 'find' && inUK() && <FindBusinesses me={me} onAdded={onDataChanged} onOpenContact={onOpenContact} />}
      {tab === 'website' && <Website me={me} />}
      {tab === 'events' && <Happenings canSend={mail.canSend} money={money} />}
      {tab === 'social' && <SocialPosts by={by} />}
      {tab === 'forms' && <WebForms campaigns={campaigns} business={business.name} contacts={live} onOpenContact={onOpenContact} />}
      {tab === 'funnels' && <Funnels business={business.name} contacts={live} invoices={invoices} />}
      {tab === 'courses' && <CustomerCourses by={by} seesMoney={money} />}
      {tab === 'surveys' && <Surveys business={business.name} contacts={live} by={by} onOpenContact={onOpenContact} />}
      {tab === 'reviews' && <Reviews business={business.name} contacts={live} by={by} canSend={mail.canSend} />}
      {tab === 'automations' && <Automations sources={[...campaigns.filter(c => c.code).map(c => c.code), ...leadSources()]} canSend={mail.canSend} contacts={live} />}
      {tab === 'groups' && <CustomerGroups contacts={live} campaigns={campaigns} sources={[...campaigns.filter(c => c.code).map(c => c.code), ...leadSources()]} onOpenContact={onOpenContact} onEmail={g => { /* Not named after the group: the name makes the code, and customers see that in links. */ const c = newCampaign(); setEditing({ ...c, segment: { ...c.segment, groupId: g.id } }); }} />}
      {tab === 'automations' && <Webhooks />}
      {tab === 'automations' && <ApiKeys />}
      {tab === 'referrals' && <ReferralsPanel contacts={live} by={by} onOpenContact={onOpenContact} onChanged={onDataChanged} />}
      {tab === 'partners' && <Partners me={me} />}
      {tab === 'loyalty' && <LoyaltyTab contacts={live} by={by} onOpenContact={onOpenContact} />}
      {tab === 'audience' && <Audience contacts={live} suppressions={suppressions} campaigns={campaigns} onChanged={onDataChanged} />}
      {tab === 'adverts' && <AdResults contacts={live} invoices={invoices} />}
      {tab === 'results' && <MarketingResults campaigns={campaigns} contacts={live} invoices={invoices} />}

      {editing && (
        <CampaignEditor
          initial={editing}
          contacts={live}
          suppressions={suppressions}
          mail={mail}
          business={business}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ list

function CampaignList({ campaigns, contacts, invoices, onNew, onOpen }: { campaigns: Campaign[]; contacts: Contact[]; invoices: Invoice[]; onNew: () => void; onOpen: (c: Campaign) => void }) {
  const sorted = [...campaigns].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><button onClick={onNew} className={`${btn} bg-rose-600 hover:bg-rose-500 text-white`}><Plus className="w-3.5 h-3.5" /> New campaign</button></div>
      {sorted.length === 0 ? (
        <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">No campaigns yet. Start one, choose who it goes to, and send it from your own mailbox.</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr><th className="py-2.5 px-3">Campaign</th><th className="py-2.5 px-3">Status</th><th className="py-2.5 px-3 text-right">Sent</th><th className="py-2.5 px-3 text-right">Leads</th><th className="py-2.5 px-3 text-right">Customers</th><th className="py-2.5 px-3 text-right">Paid</th><th className="py-2.5 px-3" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
              {sorted.map(c => {
                const r = campaignResult(c, contacts as any, invoices);
                return (
                  <tr key={c.id} className="hover:bg-slate-800/40">
                    <th scope="row" className="py-2.5 px-3"><div className="font-bold text-white">{c.name || 'Untitled'}</div><div className="text-[10px] text-slate-500 font-mono">{c.code}</div></th>
                    <td className="py-2.5 px-3 capitalize">{c.status}{r.queued > 0 && c.status !== 'draft' ? ` · ${r.queued} to go` : ''}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{r.sent}{r.failed ? <span className="text-rose-400"> ({r.failed} failed)</span> : null}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{r.leads}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{r.customers}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-300">{formatMoney(r.paidGBP, home())}</td>
                    <td className="py-2.5 px-3 text-right"><button onClick={() => onOpen(c)} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}>{c.status === 'draft' ? 'Edit' : 'Open'}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ editor

function CampaignEditor({ initial, contacts, suppressions, mail, business, onClose }: { initial: Campaign; contacts: Contact[]; suppressions: Suppression[]; mail: MailStatus; business: { name: string; address: string }; onClose: () => void }) {
  const [c, setC] = useState<Campaign>(initial);
  const [previewId, setPreviewId] = useState<number | undefined>(undefined);
  const [progress, setProgress] = useState<SendProgress | null>(null);
  const [sending, setSending] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const stop = useRef(false);
  const locked = c.status !== 'draft';
  const set = (p: Partial<Campaign>) => setC(x => ({ ...x, ...p, updatedAt: new Date().toISOString() }));
  const setSeg = (p: Partial<Campaign['segment']>) => set({ segment: { ...c.segment, ...p } });

  const stages = useMemo(() => [...new Set(contacts.map(x => x.stage).filter(Boolean))], [contacts]);
  const sources = useMemo(() => [...new Set(contacts.map(x => x.leadSource).filter(Boolean) as string[])], [contacts]);
  const groups = useGroups(contacts), group = groups?.groups.find(g => g.id === c.segment.groupId);
  // Until the groups have been read, or if this one has gone, nobody: never everybody.
  const seg = useMemo(() => segmentContacts((c.segment.groupId ? groups?.find(group) || [] : contacts) as any, c.segment, suppressions), [contacts, groups, group, c.segment, suppressions]);
  const reasons = useMemo(() => {
    const m = new Map<string, number>();
    seg.excluded.forEach(e => m.set(e.reason, (m.get(e.reason) || 0) + 1));
    return [...m.entries()];
  }, [seg]);
  const bad = [...unknownMergeFields(c.subject), ...unknownMergeFields(c.body)];
  const previewContact = (contacts.find(x => x.id === previewId) || seg.included[0] || { name: 'Alex Example', company: 'Example Ltd', email: 'alex@example.com' }) as any;
  const sender = loadIdentity()?.name || 'Your name';
  const ctx = { senderName: sender, businessName: business.name || 'Your business', businessAddress: business.address };
  const relay = loadRelaySettings();
  const preview = renderCampaignEmail(c, previewContact, { ...ctx, unsubscribeUrl: relay ? `${relay.url.replace(/\/+$/, '')}/u?…` : undefined, unsubscribeMailto: `mailto:${mail.from || 'you@example.com'}` });
  const problems = [
    !c.name.trim() && 'Give the campaign a name.',
    !c.subject.trim() && 'Write a subject line.',
    c.body.replace(/\{\{[^}]*\}\}/g, '').trim().length < 20 && 'Write the message.',
    bad.length > 0 && `Unknown merge fields: ${bad.join(', ')}.`,
    !business.name && 'Your business name goes in the footer, and it’s missing. Finance or the MD can add it in Finance → Invoices → Invoice settings.',
  ].filter(Boolean) as string[];
  const left = Math.max(0, dailyLimit(mail.provider, mail.from) - sentToday());

  const save = async (next = c) => {
    const withCode = { ...next, code: next.code || campaignCode(next.name) };
    await db.campaigns.put(withCode);
    setC(withCode);
    return withCode;
  };

  const sendTest = async () => {
    if (!mail.canSend || !mail.from) return setMsg({ kind: 'error', text: 'Allow email sending first.' });
    try {
      const e = renderCampaignEmail(c, previewContact, { ...ctx, unsubscribeMailto: `mailto:${mail.from}` });
      await sendMail({ to: [mail.from], subject: `[Test] ${e.subject}`, text: e.text, html: e.html });
      setMsg({ kind: 'ok', text: `Test sent to ${mail.from}.` });
    } catch (err: any) {
      setMsg({ kind: 'error', text: err.message });
    }
  };

  const start = async () => {
    if (!mail.canSend) return setMsg({ kind: 'error', text: 'Allow email sending first.' });
    let current = c;
    if (current.status === 'draft') {
      if (problems.length) return setMsg({ kind: 'error', text: problems.join(' ') });
      if (!seg.included.length) return setMsg({ kind: 'error', text: 'Nobody in this audience can receive marketing email.' });
      if (!confirm(`Send "${current.name}" to ${seg.included.length} ${seg.included.length === 1 ? 'person' : 'people'} from ${mail.from}?\n\nThis can't be unsent.${!relay ? '\n\nUnsubscribes will come back as email replies (no relay set up), and you record them under Audience.' : ''}`)) return;
      current = await save({ ...current, recipients: buildRecipients(current, seg.included as any), status: 'paused' });
    }
    stop.current = false;
    setSending(true);
    setMsg(null);
    try {
      const p = await sendCampaign(current.id, ctx, setProgress, () => stop.current);
      setProgress(p);
      const fresh = await db.campaigns.get(current.id);
      if (fresh) setC(fresh);
      setMsg(p.stoppedBecause ? { kind: 'error', text: p.stoppedBecause } : { kind: 'ok', text: `Done: ${p.sent} sent${p.failed ? `, ${p.failed} failed` : ''}.` });
    } catch (e: any) {
      setMsg({ kind: 'error', text: e.message });
    } finally {
      setSending(false);
    }
  };

  const remove = async () => {
    if (c.status !== 'draft') return;
    if (confirm('Delete this draft campaign?')) {
      await db.campaigns.delete(c.id);
      onClose();
    }
  };

  const queued = c.recipients.filter(r => r.status === 'queued').length;
  const done = c.recipients.filter(r => r.status === 'sent').length;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Campaign">
      <div className="w-full max-w-5xl mt-6 rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-bold text-white">{c.name || 'New campaign'} <span className="ml-2 text-[10px] font-normal text-slate-400 capitalize">{c.status}</span></h2>
          <button onClick={() => { if (!sending) onClose(); }} aria-label="Close" className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
        </div>
        {msg && <div role="status" className={`mb-3 p-2.5 rounded-lg text-xs ${msg.kind === 'ok' ? 'bg-emerald-500/10 text-emerald-200 border border-emerald-500/30' : 'bg-rose-500/10 text-rose-200 border border-rose-500/30'}`}>{msg.text}</div>}

        <div className="grid lg:grid-cols-2 gap-5">
          <div className="space-y-3">
            <div className="grid grid-cols-[1fr_140px] gap-2">
              <label className="space-y-1 text-[11px] text-slate-400">Name (for you)<input disabled={locked} className={input} value={c.name} onChange={e => set({ name: e.target.value })} /></label>
              <label className="space-y-1 text-[11px] text-slate-400">Lead code<input disabled={locked} className={`${input} font-mono`} placeholder={campaignCode(c.name)} value={c.code} onChange={e => set({ code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) })} /><span className="block text-[10px] text-slate-500">Customers can see this in links</span></label>
            </div>
            <label className="block space-y-1 text-[11px] text-slate-400">Subject<input disabled={locked} className={input} value={c.subject} onChange={e => set({ subject: e.target.value })} /></label>
            <label className="block space-y-1 text-[11px] text-slate-400">Message
              <textarea disabled={locked} className={`${input} font-mono`} rows={10} value={c.body} onChange={e => set({ body: e.target.value })} />
              <span className="block text-[10px] text-slate-500">Merge fields: {MERGE_FIELDS.map(f => `{{${f}}}`).join(' ')}. Add a fallback like {'{{firstName|there}}'}. The footer with your business name and an unsubscribe link is added for you.</span>
            </label>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
              <div className="text-xs font-bold text-white flex items-center gap-1.5"><Users className="w-3.5 h-3.5" /> Who gets it</div>
              {(!!groups?.groups.length || c.segment.groupId) && <label className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300">Group<select disabled={locked} className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px]" value={c.segment.groupId || ''} onChange={e => setSeg({ groupId: e.target.value || undefined })}><option value="">Everyone</option>{groups?.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}{c.segment.groupId && !group && <option value={c.segment.groupId}>{groups ? 'A group that’s been deleted' : 'Loading…'}</option>}</select>{groups && c.segment.groupId && !group && <span className="text-amber-300">Nobody gets this until you choose again.</span>}</label>}
              <div className="flex flex-wrap gap-1.5">
                {stages.map(s => (
                  <label key={s} className={`px-2 py-1 rounded-md border text-[10px] cursor-pointer ${c.segment.stages.includes(s!) ? 'bg-rose-500/20 border-rose-500/40 text-rose-100' : 'border-slate-700 text-slate-400'}`}>
                    <input disabled={locked} type="checkbox" className="hidden" checked={c.segment.stages.includes(s!)} onChange={e => setSeg({ stages: e.target.checked ? [...c.segment.stages, s!] : c.segment.stages.filter(x => x !== s) })} />{s}
                  </label>
                ))}
                <span className="text-[10px] text-slate-500 self-center">{c.segment.stages.length ? '' : 'All stages'}</span>
              </div>
              {sources.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {sources.map(s => (
                    <label key={s} className={`px-2 py-1 rounded-md border text-[10px] cursor-pointer ${c.segment.leadSources.includes(s) ? 'bg-sky-500/20 border-sky-500/40 text-sky-100' : 'border-slate-700 text-slate-400'}`}>
                      <input disabled={locked} type="checkbox" className="hidden" checked={c.segment.leadSources.includes(s)} onChange={e => setSeg({ leadSources: e.target.checked ? [...c.segment.leadSources, s] : c.segment.leadSources.filter(x => x !== s) })} />{s}
                    </label>
                  ))}
                  <span className="text-[10px] text-slate-500 self-center">{c.segment.leadSources.length ? '' : 'Any lead source'}</span>
                </div>
              )}
              <label className="flex items-start gap-2 text-[11px] text-slate-300">
                <input disabled={locked} type="checkbox" className="mt-0.5" checked={c.segment.includeBusinessUnknown} onChange={e => setSeg({ includeBusinessUnknown: e.target.checked })} />
                <span>Include business addresses with no consent recorded<span className="block text-[10px] text-slate-500">UK rules allow B2B marketing to company addresses unless they object. Personal addresses (Gmail, Hotmail and so on) always need consent.</span></span>
              </label>
              <div className="text-xs"><b className="text-white">{seg.included.length}</b> can receive it{reasons.length > 0 && <span className="text-slate-500"> · left out: {reasons.map(([r, n]) => `${n} ${r.toLowerCase()}`).join(', ')}</span>}</div>
            </div>
            <label className="block space-y-1 text-[11px] text-slate-400">Cost of this campaign, if any ({homeUnit()})<input className={input} type="number" min={0} step="0.01" value={c.cost ?? ''} onChange={e => set({ cost: e.target.value === '' ? undefined : Math.max(0, Number(e.target.value)) })} /></label>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-white">Preview</span>
              <select aria-label="Preview for" className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-slate-300 max-w-[60%]" value={previewId ?? ''} onChange={e => setPreviewId(e.target.value ? Number(e.target.value) : undefined)}>
                <option value="">{seg.included[0] ? `${seg.included[0].name}` : 'Example person'}</option>
                {seg.included.slice(1, 50).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </div>
            <div className="rounded-xl bg-white text-slate-900 p-4 text-sm max-h-[420px] overflow-y-auto">
              <div className="text-xs text-slate-500 border-b border-slate-200 pb-2 mb-3">From {mail.from || 'you'} · To {previewContact.email}<br /><b className="text-slate-900 text-sm">{preview.subject || '(no subject)'}</b></div>
              <div dangerouslySetInnerHTML={{ __html: preview.html }} />
            </div>
            {!relay && <p className="text-[10px] text-amber-300 flex gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0" /> No webhook relay set up, so the unsubscribe option is "reply to unsubscribe". Set up the relay (Telephony → Incoming call pop-ups) for one-click unsubscribe links that come back to Biscuit CRM by themselves.</p>}
            {problems.length > 0 && c.status === 'draft' && <p className="text-[11px] text-amber-300">Before sending: {problems.join(' ')}</p>}
            {c.status !== 'draft' && (
              <div className="text-xs text-slate-300 space-y-1">
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${c.recipients.length ? (done / c.recipients.length) * 100 : 0}%` }} /></div>
                <div>{done} of {c.recipients.length} sent{queued ? `, ${queued} to go` : ''}{progress?.failed ? `, ${progress.failed} failed` : ''}.</div>
              </div>
            )}
            <p className="text-[10px] text-slate-500">Your mailbox can send about {left} more today. Biscuit CRM sends one at a time and stops before the limit.</p>
            <div className="flex flex-wrap justify-end gap-2">
              {c.status === 'draft' && <button onClick={remove} className={`${btn} bg-slate-800 text-slate-400`}><Trash2 className="w-3.5 h-3.5" /> Delete</button>}
              {c.status === 'draft' && <button onClick={() => save().then(() => setMsg({ kind: 'ok', text: 'Saved.' }))} className={`${btn} bg-slate-800 text-slate-200`}>Save draft</button>}
              <button onClick={sendTest} disabled={!mail.canSend || sending} className={`${btn} bg-slate-800 text-slate-200`}>Send me a test</button>
              {sending ? (
                <button onClick={() => { stop.current = true; }} className={`${btn} bg-amber-500 text-slate-950`}><Pause className="w-3.5 h-3.5" /> Pause</button>
              ) : (c.status === 'draft' || queued > 0) && (
                <button onClick={start} disabled={!mail.canSend} className={`${btn} bg-rose-600 hover:bg-rose-500 text-white`}>{c.status === 'draft' ? <><Send className="w-3.5 h-3.5" /> Send to {seg.included.length}</> : <><Play className="w-3.5 h-3.5" /> Carry on ({queued})</>}</button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ audience

function Audience({ contacts, suppressions, campaigns, onChanged }: { contacts: Contact[]; suppressions: Suppression[]; campaigns: Campaign[]; onChanged: () => void }) {
  const [q, setQ] = useState('');
  const [addEmail, setAddEmail] = useState('');
  const shown = contacts.filter(c => `${c.name} ${c.company || ''} ${c.email}`.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  const suppressed = new Set(suppressions.map(s => s.id));
  const sourceOptions = [...campaigns.filter(c => c.code).map(c => c.code), ...leadSources()];

  const setConsent = async (c: Contact, consent: Consent) => {
    if (!c.id) return;
    if (consent === 'opted_out') { if (c.email) await suppress(c.email, 'manual'); else await db.contacts.update(c.id, { marketingConsent: 'opted_out', updatedAt: new Date().toISOString() }); }
    else if (suppressed.has(String(c.email).toLowerCase())) {
      if (!confirm(`${c.email} unsubscribed before. Only mark them as opted in if they've asked to hear from you again.`)) return;
      await resubscribe(c.email, 'Recorded by hand');
    }
    if (consent !== 'opted_out') await db.contacts.update(c.id, { marketingConsent: consent, consentSource: 'Recorded by hand', consentAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    onChanged();
  };
  const setSource = async (c: Contact, src: string) => {
    if (!c.id) return;
    const camp = campaigns.find(x => x.code === src);
    await db.contacts.update(c.id, { leadSource: src || undefined, leadCampaignId: camp?.id, updatedAt: new Date().toISOString() });
    onChanged();
  };

  const counts = contacts.reduce((m, c) => { const k = suppressed.has(String(c.email).toLowerCase()) ? 'opted_out' : (c.marketingConsent || 'unknown'); m[k] = (m[k] || 0) + 1; return m; }, {} as Record<string, number>);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {(Object.keys(CONSENT_LABELS) as Consent[]).map(k => (
          <div key={k} className="p-3 rounded-xl bg-slate-900/60 border border-slate-800"><div className="text-[10px] text-slate-400">{CONSENT_LABELS[k]}</div><div className="text-lg font-black text-white font-mono">{counts[k] || 0}</div></div>
        ))}
      </div>
      <input aria-label="Search contacts" className={`${input} max-w-sm`} placeholder="Search contacts" value={q} onChange={e => setQ(e.target.value)} />
      {contacts.length === 0 ? (
        <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">No contacts yet. Add or import some first.</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800"><tr><th className="py-2.5 px-3">Contact</th><th className="py-2.5 px-3">Consent</th><th className="py-2.5 px-3">Recorded</th><th className="py-2.5 px-3">Lead source</th></tr></thead>
            <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
              {shown.map(c => {
                const isOut = suppressed.has(String(c.email).toLowerCase());
                return (
                  <tr key={c.id}>
                    <th scope="row" className="py-2 px-3"><div className="font-bold text-white">{c.company || c.name}</div><div className="text-[10px] text-slate-500">{c.name} · {c.email || 'no email'}</div></th>
                    <td className="py-2 px-3">
                      <select aria-label={`Consent for ${c.name}`} className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px]" value={isOut ? 'opted_out' : c.marketingConsent || 'unknown'} onChange={e => setConsent(c, e.target.value as Consent)}>
                        {(Object.keys(CONSENT_LABELS) as Consent[]).map(k => <option key={k} value={k}>{CONSENT_LABELS[k]}</option>)}
                      </select>
                    </td>
                    <td className="py-2 px-3 text-[10px] text-slate-500">{c.consentSource ? `${c.consentSource}${c.consentAt ? `, ${c.consentAt.slice(0, 10)}` : ''}` : '—'}</td>
                    <td className="py-2 px-3">
                      <select aria-label={`Where ${c.name} came from`} className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px]" value={c.leadSource || ''} onChange={e => setSource(c, e.target.value)}>
                        <option value="">Not set</option>
                        {[...new Set([...(c.leadSource && !sourceOptions.includes(c.leadSource) ? [c.leadSource] : []), ...sourceOptions])].map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
        <div className="text-xs font-bold text-white flex items-center gap-1.5"><ShieldCheck className="w-4 h-4 text-emerald-400" /> Unsubscribe list ({suppressions.length})</div>
        <p className="text-[11px] text-slate-400">Nobody on this list gets marketing email, even if they're added again as a contact. Record "unsubscribe" replies here.</p>
        <form className="flex gap-2" onSubmit={async e => { e.preventDefault(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addEmail)) return; await suppress(addEmail, 'manual'); setAddEmail(''); onChanged(); }}>
          <input aria-label="Email address to add" className={`${input} max-w-xs`} type="email" placeholder="name@example.com" value={addEmail} onChange={e => setAddEmail(e.target.value)} />
          <button className={`${btn} bg-slate-800 text-slate-200`}>Add</button>
        </form>
        <div className="max-h-48 overflow-y-auto divide-y divide-slate-800 text-[11px]">
          {suppressions.sort((a, b) => b.at.localeCompare(a.at)).map(s => (
            <div key={s.id} className="flex items-center justify-between py-1.5">
              <span className="text-slate-300">{s.id} <span className="text-slate-500">· {s.reason === 'unsubscribed' ? 'clicked unsubscribe' : s.reason} · {s.at.slice(0, 10)}</span></span>
              <button onClick={async () => { if (confirm(`Take ${s.id} off the list? Only do this if they've asked to hear from you again.`)) { await resubscribe(s.id, 'Asked to resubscribe'); onChanged(); } }} className="text-slate-500 hover:text-slate-200">Remove</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
