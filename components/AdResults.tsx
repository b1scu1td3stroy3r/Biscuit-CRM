'use client';

// Marketing → Adverts: what each advert cost, from a file Google or Meta let
// people download, next to the leads and sales that came from it (adSpend.ts).

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Upload } from 'lucide-react';
import { AD_SOURCE, adFigures, type AdFile, type AdLink, type AdSource, type AdSpend, adText, FEW_LEADS, MAX_AD_FILE, placeWords, readAds } from '../packages/storage/src/adSpend';
import { addAds, adProblem, matchAd, planFor, removeAds } from '../packages/storage/src/adSpendStore';
import { locale, taxWord } from '../packages/storage/src/country';
import { type Contact, db } from '../packages/storage/src/db';
import { currencyName, home, homeSign } from '../packages/storage/src/homeCurrency';
import { formatMoney, type Invoice } from '../packages/storage/src/invoicing';
import { tagOf } from '../packages/storage/src/visits';
import type { Enquiry } from '../packages/storage/src/webFormStore';
import { todayHere } from '../packages/storage/src/websiteStore';

const go = 'inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-40';
const quiet = 'rounded-lg bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-40';
const field = 'mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs font-normal text-slate-100';
const cash = (p: number) => formatMoney(p / 100, home());
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const PERIODS: [number | null, string][] = [[30, '30 days'], [90, '90 days'], [365, 'A year'], [null, 'All time']];
const NOBODY = 'none';

function Card({ title, value, note }: { title: string; value: string; note?: string }) {
  return <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"><p className="text-xs text-slate-400">{title}</p><p className="mt-1 text-2xl font-bold tabular-nums text-white">{value}</p>{note && <p className="mt-1 text-[11px] text-slate-400">{note}</p>}</div>;
}

/** What a file says, to look over before it's added. */
function Preview({ file, onDone }: { file: AdFile; onDone: (said: string) => void }) {
  const [source, setSource] = useState<AdSource>(file.source), [from, setFrom] = useState(file.from), [to, setTo] = useState(file.to);
  const [plan, setPlan] = useState<{ replaces: boolean; problem: string } | null>(null), [busy, setBusy] = useState(false);
  const f = useMemo(() => ({ ...file, from, to }), [file, from, to]), wrong = adProblem(f);
  useEffect(() => {
    let on = true;
    setPlan(null);
    if (!wrong) planFor(f, source).then((p) => on && setPlan({ replaces: p.replaces, problem: '' }), (e) => on && setPlan({ replaces: false, problem: e.message }));
    return () => { on = false; };
  }, [f, source, wrong]);
  const add = async () => { setBusy(true); try { await addAds(f, source); onDone(`Added ${cash(f.spend)} from ${AD_SOURCE[source]}, ${day(from)} to ${day(to)}.`); } catch (e: any) { setPlan({ replaces: false, problem: e.message }); setBusy(false); } };
  const problem = wrong || plan?.problem;
  return (
    <section aria-label="What’s in the file" className="space-y-3 rounded-xl border border-slate-700 bg-slate-950 p-4 text-xs text-slate-300">
      <h2 className="text-sm font-bold text-white">What’s in the file</h2>
      <p><strong className="text-white">{cash(f.spend)}</strong> on {f.campaigns.length.toLocaleString(locale())} {f.campaigns.length === 1 ? 'campaign' : 'campaigns'}{from && to ? `, ${day(from)} to ${day(to)}` : ''}{f.daily ? ', day by day' : ''}.</p>
      {f.said !== null && Math.abs(f.said - f.spend) > 1 && <p role="note" className="text-amber-200">The file’s own total is {cash(f.said)}. That can happen if it was filtered. Check it’s what you meant to download.</p>}
      {!f.currency && <p role="note" className="text-amber-200">The file doesn’t say its currency. Only add it if it’s in {currencyName(home())}.</p>}
      {!f.daily && from && to && from !== to && <p>It has one figure for the whole of that time, so it only counts in a period that covers all of it. For better results, download it by day.</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="font-semibold">Where from<select className={field} value={source} onChange={(e) => setSource(e.target.value as AdSource)}>{Object.entries(AD_SOURCE).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        {!file.from && <><label className="font-semibold">First day<input type="date" className={field} value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className="font-semibold">Last day<input type="date" className={field} value={to} onChange={(e) => setTo(e.target.value)} /></label></>}
      </div>
      {plan?.replaces && <p role="note" className="text-amber-200">You’ve added some of these days before. This replaces them, so nothing’s counted twice.</p>}
      {problem && <p role="alert" className="text-rose-300">{problem}</p>}
      <div className="flex gap-2"><button className={go} disabled={busy || !!problem || !plan} onClick={add}>Add it</button><button className={quiet} onClick={() => onDone('')}>Cancel</button></div>
    </section>
  );
}

export default function AdResults({ contacts, invoices }: { contacts: Contact[]; invoices: Invoice[] }) {
  const [days, setDays] = useState<number | null>(90), [rest, setRest] = useState<{ spend: AdSpend[]; links: AdLink[]; enquiries: Enquiry[] } | null>(null);
  const [file, setFile] = useState<AdFile | null>(null), [error, setError] = useState(''), [said, setSaid] = useState(''), [going, setGoing] = useState('');
  useEffect(() => {
    const sub = liveQuery(async () => { const [spend, links, enquiries] = await Promise.all([db.adSpend.toArray(), db.adLinks.toArray(), db.enquiries.toArray()]); return { spend, links, enquiries }; }).subscribe({ next: setRest, error: () => setError('Your adverts couldn’t be read. Reload the page to try again.') });
    return () => sub.unsubscribe();
  }, []);
  const f = useMemo(() => rest && adFigures({ ...rest, contacts, invoices, currency: home() }, days, todayHere()), [rest, contacts, invoices, days]);
  const open = async (x: File | undefined) => {
    if (!x) return;
    setError(''); setSaid(''); setFile(null);
    try { if (x.size > MAX_AD_FILE) throw new Error('That file’s too big. Download a shorter period.'); setFile(readAds(adText(new Uint8Array(await x.arrayBuffer())))); } catch (e: any) { setError(e.message); }
  };
  const act = async (fn: () => Promise<unknown>) => { setError(''); try { await fn(); } catch (e: any) { setError(e.message); } };
  if (!f || !rest) return <p className="text-xs text-slate-400">{error || 'Adding it up…'}</p>;

  const files = [...new Map(rest.spend.map((x) => [`${x.source}|${x.from}|${x.to}`, x])).values()].sort((a, b) => b.from.localeCompare(a.from) || a.source.localeCompare(b.source));
  const spent = (x: AdSpend) => rest.spend.filter((y) => y.source === x.source && y.from === x.from && y.to === x.to).reduce((a, y) => a + y.spend, 0);
  const each = (n: number, of: number) => (of ? cash(n / of) : '–'), few = f.rows.some((r) => r.to && r.leads < FEW_LEADS);
  const heads = ['Advert campaign', 'Spent', 'Clicks', 'Leads', 'Cost per lead', 'Bought', 'Cost per sale', `Paid before ${taxWord()}`, `Back per ${homeSign()}1`];
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <p className="text-xs text-slate-300">See which adverts brought in customers, not just clicks. Download a report from Google Ads or Meta Ads Manager as a CSV, by day if you can, and choose it here. Biscuit CRM doesn’t connect to either.</p>
        <label className={`${go} cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-white`}><Upload className="h-3.5 w-3.5" /> Add a file<input type="file" accept=".csv,.tsv,text/csv" className="sr-only" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} /></label>
        {error && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200">{error}</p>}
        {said && <p role="status" className="text-xs text-emerald-300">{said}</p>}
        {file && <Preview file={file} onDone={(t) => { setFile(null); setSaid(t); }} />}
      </div>

      {rest.spend.length > 0 && <>
        <div role="group" aria-label="Period" className="flex flex-wrap gap-1">{PERIODS.map(([n, t]) => <button key={t} aria-pressed={days === n} onClick={() => setDays(n)} className={`rounded-lg px-3 py-1.5 text-xs font-bold ${days === n ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'}`}>{t}</button>)}</div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card title="Spent on adverts" value={cash(f.spend)} note={f.matched < f.spend ? `${cash(f.spend - f.matched)} of it isn’t matched to any leads yet` : undefined} />
          <Card title="New leads from them" value={f.leads.toLocaleString(locale())} note={f.leads ? `${each(f.matched, f.leads)} each` : undefined} />
          <Card title="Bought so far" value={f.bought.toLocaleString(locale())} note={f.bought ? `${each(f.matched, f.bought)} each` : undefined} />
          <Card title={`Paid by them, before ${taxWord()}`} value={cash(f.paid)} note={f.matched ? `${cash((f.paid / f.matched) * 100)} back for each ${homeSign()}1` : undefined} />
        </div>
        {f.leftOut > 0 && <p role="note" className="text-xs text-amber-200">{cash(f.leftOut)} isn’t counted here, because it’s in a file with one figure for a longer time than this. Choose All time, or add that file again by day.</p>}

        <section aria-label="By advert campaign" className="space-y-2">
          <h2 className="text-xs font-bold text-white">By advert campaign</h2>
          {f.rows.length === 0 ? <p className="text-xs text-slate-400">Nothing was spent in this period.</p> : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table aria-label="By advert campaign" className="stack-on-phone w-full text-left text-xs text-slate-300">
                <thead className="border-b border-slate-800 bg-slate-950 text-slate-400"><tr>{heads.map((h, i) => <th key={h} className={`px-3 py-2.5 ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
                  {f.rows.map((r) => {
                    const cells = [cash(r.spend), r.clicks.toLocaleString(locale()), ...(r.to ? [r.leads, each(r.spend, r.leads), r.bought, each(r.spend, r.bought), cash(r.paid), r.spend ? cash((r.paid / r.spend) * 100) : '–'] : Array(6).fill('–'))];
                    return (
                      <tr key={r.key}>
                        <td className="space-y-1.5 px-3 py-2 align-top font-semibold text-white">
                          {r.campaigns.map((c) => (
                            <div key={`${c.source}|${c.name}`} className="break-words">{c.name} <span className="font-normal text-slate-400">{AD_SOURCE[c.source]}</span>
                              <label className="mt-1 block text-[11px] font-normal text-slate-400">Its leads{c.auto ? ', matched by name' : ''}
                                <select aria-label={`Which leads came from ${c.name}`} className={field} value={r.to ?? NOBODY} onChange={(e) => act(() => matchAd(c.source, c.name, e.target.value === NOBODY ? '' : e.target.value))}>
                                  <option value={NOBODY}>Not matched</option>{f.places.map((p) => <option key={p} value={p}>{placeWords(p)}</option>)}
                                </select>
                              </label>
                              {!r.to && tagOf(c.name) && <p className="mt-1 text-[11px] font-normal text-slate-400">Put <span className="font-mono text-slate-300">?from={tagOf(c.name)}</span> on the end of the form’s link in this advert, and new leads match by themselves.</p>}
                            </div>
                          ))}
                          {r.campaigns.length > 1 && <p className="text-[11px] font-normal text-slate-400">Added together, because they share the same leads.</p>}
                        </td>
                        {cells.map((c, i) => <td key={i} data-label={heads[i + 1]} className="px-3 py-2 text-right align-top tabular-nums">{c}</td>)}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {few && <p role="note" className="text-xs text-slate-300">Some of these have fewer than {FEW_LEADS} leads. One sale either way would change them a lot, so don’t switch an advert off on this alone.</p>}
          <p className="text-[11px] text-slate-400">Leads count from the first day the advert cost anything, and what they’ve paid since counts too, so a recent period will still grow. Neither side includes {taxWord()}. What’s back isn’t profit: the work or the goods cost you something too. Google and Meta count results their own way, so their figures won’t match these.</p>
        </section>

        <section aria-label="What you’ve added" className="space-y-2">
          <h2 className="text-xs font-bold text-white">What you’ve added</h2>
          <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 text-xs text-slate-300">
            {files.map((x) => { const k = `${x.source}|${x.from}|${x.to}`, what = `${AD_SOURCE[x.source]}, ${day(x.from)} to ${day(x.to)}`; return (
              <li key={k} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"><span>{what}: {cash(spent(x))}{x.days ? ', day by day' : ''}</span>
                {going === k ? <span className="flex gap-2"><button className={quiet} onClick={() => { setGoing(''); void act(() => removeAds(x.source, x.from, x.to)); }}>Yes, remove it</button><button className={quiet} onClick={() => setGoing('')}>Keep it</button></span> : <button className={quiet} aria-label={`Remove ${what}`} onClick={() => setGoing(k)}>Remove</button>}</li>
            ); })}
          </ul>
          <p className="text-[11px] text-slate-400">This is only for results. It doesn’t go in your books: record the bill from Google or Meta as you would any other.</p>
        </section>
      </>}
    </div>
  );
}
