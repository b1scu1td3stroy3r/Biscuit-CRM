'use client';

// The ticker: big announcements, wins, level-ups and promotions.
// Only team leaders and above can announce (to their team, department or the
// whole company, by tier). Wins, level-ups and promotions are posted by Biscuit
// itself from real events. Nothing here earns XP.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Award, ChevronLeft, ChevronRight, Flame, Megaphone, Pin, Plus, Send, Trophy, X } from 'lucide-react';
import { db, DepartmentRole, EmployeeProfile, NewsItem } from '../packages/storage/src/db';
import { AnnouncementAudience, audiencesFor, tickerFor, TICKER_DAYS } from '../packages/storage/src/progression';
import { postAnnouncement, react } from '../packages/storage/src/progressionStore';

interface Props {
  currentProfile: EmployeeProfile | null;
  currentDepartment: DepartmentRole;
}

const EMOJI = ['👏', '🎉', '🔥', '🍪', '❤️'];

const STYLE: Record<string, { label: string; icon: React.ReactNode; ring: string }> = {
  Announcement: { label: 'Announcement', icon: <Megaphone className="w-3.5 h-3.5 text-sky-300" />, ring: 'border-sky-500/30' },
  Win: { label: 'Win', icon: <Trophy className="w-3.5 h-3.5 text-emerald-300" />, ring: 'border-emerald-500/30' },
  'Level Up': { label: 'Level up', icon: <Flame className="w-3.5 h-3.5 text-amber-300" />, ring: 'border-amber-500/30' },
  Promotion: { label: 'Promotion', icon: <Award className="w-3.5 h-3.5 text-purple-300" />, ring: 'border-purple-500/30' },
};
// Older categories from before the ticker was rebuilt.
const LEGACY: Record<string, string> = { 'Deal Closed': 'Win', 'Invoice Paid': 'Win' };

const AUDIENCE_LABEL: Record<AnnouncementAudience, string> = { team: 'My team', department: 'My department', company: 'Whole company' };

function ago(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export default function DepartmentNewsfeed({ currentProfile, currentDepartment }: Props) {
  const [items, setItems] = useState<NewsItem[]>([]);
  const [roster, setRoster] = useState<EmployeeProfile[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', content: '', audience: 'team' as AnnouncementAudience, pinDays: 0 });
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const me = useMemo(() => currentProfile || null, [currentProfile]);
  const audiences = me ? audiencesFor(me.tier) : [];

  const load = async () => {
    const [news, people] = await Promise.all([db.newsFeed.toArray(), db.employees.toArray()]);
    setRoster(people);
    setItems(news.map((n) => ({ ...n, category: LEGACY[n.category] || n.category })));
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [currentDepartment, currentProfile?.id, currentProfile?.xp]);

  useEffect(() => {
    if (audiences.length && !audiences.includes(form.audience)) setForm((f) => ({ ...f, audience: audiences[audiences.length - 1] }));
  }, [audiences.join()]);

  const visible = useMemo(() => {
    const person = me ? { ...me, department: me.department || currentDepartment } : null;
    return tickerFor(items.filter((i) => STYLE[i.category]), person, roster);
  }, [items, me, roster, currentDepartment]);

  const announce = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!me) return;
    setError(null);
    try {
      await postAnnouncement(me, { title: form.title, content: form.content, audience: form.audience, pinDays: form.pinDays || undefined });
      setForm({ title: '', content: '', audience: form.audience, pinDays: 0 });
      setOpen(false);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not post that.');
    }
  };

  const scroll = (dir: -1 | 1) => scrollRef.current?.scrollBy({ left: dir * 340, behavior: 'smooth' });
  const nowIso = new Date().toISOString();

  return (
    <section aria-label="Company ticker" className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4 mb-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-100 text-sm flex items-center gap-2"><Megaphone className="w-4 h-4 text-amber-400" /> Ticker</h3>
          <p className="text-[11px] text-slate-400">Announcements, wins, level-ups and promotions from the last {TICKER_DAYS} days.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-lg p-0.5">
            <button aria-label="Scroll left" onClick={() => scroll(-1)} className="p-1 rounded-sm text-slate-400 hover:text-slate-100 hover:bg-slate-800"><ChevronLeft className="w-4 h-4" /></button>
            <button aria-label="Scroll right" onClick={() => scroll(1)} className="p-1 rounded-sm text-slate-400 hover:text-slate-100 hover:bg-slate-800"><ChevronRight className="w-4 h-4" /></button>
          </div>
          {audiences.length > 0 && (
            <button onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 text-xs font-semibold">
              {open ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />} {open ? 'Close' : 'Announce'}
            </button>
          )}
        </div>
      </div>

      {open && (
        <form onSubmit={announce} className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2.5">
          <input aria-label="Headline" required maxLength={120} placeholder="Headline, e.g. We've signed our biggest contract yet" value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-hidden focus:border-amber-400" />
          <textarea aria-label="Details" rows={2} maxLength={600} placeholder="Details (optional)" value={form.content}
            onChange={(e) => setForm({ ...form, content: e.target.value })}
            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-hidden focus:border-amber-400" />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
              <label className="flex items-center gap-1">Who sees it
                <select aria-label="Who sees it" value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value as AnnouncementAudience })} className="bg-slate-900 border border-slate-800 rounded-md px-2 py-1 text-slate-200">
                  {audiences.map((a) => <option key={a} value={a}>{AUDIENCE_LABEL[a]}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-1">Pin to the front
                <select aria-label="Pin" value={form.pinDays} onChange={(e) => setForm({ ...form, pinDays: Number(e.target.value) })} className="bg-slate-900 border border-slate-800 rounded-md px-2 py-1 text-slate-200">
                  <option value={0}>No</option><option value={1}>1 day</option><option value={7}>1 week</option><option value={30}>30 days</option>
                </select>
              </label>
            </div>
            <button type="submit" className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs"><Send className="w-3.5 h-3.5" /> Post</button>
          </div>
          {error && <p role="alert" className="text-[11px] text-rose-300">{error}</p>}
        </form>
      )}

      <div ref={scrollRef} className="flex gap-3 overflow-x-auto pb-1 snap-x" style={{ scrollbarWidth: 'none' }}>
        {visible.length === 0 && (
          <p className="text-xs text-slate-500 py-3">Nothing yet. Wins, level-ups and promotions appear here automatically{audiences.length ? ', and you can post announcements' : ''}.</p>
        )}
        {visible.map((item) => {
          const st = STYLE[item.category];
          const pinned = !!item.pinnedUntil && item.pinnedUntil >= nowIso;
          const reach = item.teamOf != null ? 'Team' : item.department === 'Company-Wide' ? 'Company' : item.department;
          return (
            <article key={item.id} className={`min-w-[300px] max-w-[340px] shrink-0 snap-start p-3.5 rounded-xl border ${st.ring} bg-slate-950/70 flex flex-col justify-between gap-2`}>
              <div>
                <div className="flex items-center justify-between mb-1.5 text-[10px] font-semibold">
                  <span className="flex items-center gap-1 text-slate-300">{st.icon} {st.label}{pinned && <Pin className="w-3 h-3 text-amber-400" aria-label="Pinned" />}</span>
                  <span className="text-slate-500">{reach}</span>
                </div>
                <h4 className="font-semibold text-xs text-slate-100 leading-snug">{item.title}</h4>
                {item.content && <p className="text-[11px] text-slate-400 mt-1 line-clamp-3 whitespace-pre-line">{item.content}</p>}
              </div>
              <div className="pt-2 border-t border-slate-800/60 flex items-center justify-between">
                <div className="flex items-center gap-1">
                  {EMOJI.map((e) => (
                    <button key={e} aria-label={`React ${e}`} onClick={async () => { await react(item.id!, e); load(); }}
                      className="px-1 py-0.5 rounded-md text-[11px] hover:bg-slate-800 text-slate-300">
                      {e}{item.reactions?.[e] ? <span className="ml-0.5 text-[10px] text-slate-400">{item.reactions[e]}</span> : null}
                    </button>
                  ))}
                </div>
                <span className="text-[10px] text-slate-500">{item.actor === 'Biscuit' ? '' : `${item.actor} · `}{ago(item.createdAt)}</span>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
