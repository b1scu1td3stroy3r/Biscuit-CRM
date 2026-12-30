'use client';

// Set-ups to reuse: save how this company's set up, without its customers or
// money, and start another from it with that one's name and colour
// (docs/set-ups.md, setupFile.ts, setupStore.ts).

import React, { useEffect, useRef, useState } from 'react';
import { Copy, Loader2, X } from 'lucide-react';
import { downloadText } from '../lib/downloadText';
import { myCompanies } from '../packages/storage/src/companySwitch';
import { locale } from '../packages/storage/src/country';
import { currencyName, home } from '../packages/storage/src/homeCurrency';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ALL_PARTS, type Brand, contents, type Look, MAX_SETUP, type Part, PARTS, type SetupFile, withNeeds } from '../packages/storage/src/setupFile';
import { applySetup, brandProblems, type Done, type Made, makeSetup, readSetup, setupFileName, usedBefore } from '../packages/storage/src/setupStore';
import { mayChangeSetup } from '../packages/storage/src/sync/businessSetupSync';
import type { Legal } from '../packages/storage/src/website';

const go = 'inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50';
const quiet = 'rounded-lg border border-slate-600 px-4 py-2 text-sm font-semibold text-slate-100 hover:border-amber-500 disabled:opacity-50';
const field = 'mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-normal text-slate-100';
const label = 'block text-sm font-semibold text-slate-100';
const KIND: Record<Look['kind'], string> = { email: 'Email address', phone: 'Phone number', link: 'Link', person: 'A customer’s name' };
const LEGAL: [Legal, string][] = [['company', 'A limited company'], ['sole', 'A sole trader'], ['partners', 'A partnership'], ['other', 'Something else, such as a club or charity']];
/** Where each kind of thing is, for afterwards. */
const WHERE: Partial<Record<Part, string>> = { settings: 'Business set-up', forms: 'Marketing → Website forms', funnels: 'Marketing → Funnels', surveys: 'Marketing → Surveys', groups: 'Marketing → Groups', automations: 'Marketing → Automations', courses: 'Marketing → Courses', website: 'Website', help: 'Customer service → Help articles', templates: 'Templates' };
const count = (part: Part, n: number) => (part === 'settings' ? PARTS[part].label : `${PARTS[part].label}: ${n.toLocaleString(locale())}`);

function Checks({ look, title, hint }: { look: Look[]; title: string; hint: string }) {
  if (!look.length) return null;
  return (
    <section aria-label={title} className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
      <h4 className="text-sm font-semibold text-amber-100">{title}</h4>
      <p className="text-xs text-amber-100">{hint}</p>
      <ul className="max-h-48 space-y-1 overflow-y-auto text-xs text-slate-100" tabIndex={0} aria-label={`${title}: the list`}>
        {look.slice(0, 200).map((l, i) => <li key={i} className="[overflow-wrap:anywhere]"><strong>{KIND[l.kind]}:</strong> {l.text} <span className="text-slate-300">in {PARTS[l.part].label.toLowerCase()}, {l.where || 'no name'}</span></li>)}
      </ul>
      {look.length > 200 && <p className="text-xs text-amber-100">And {(look.length - 200).toLocaleString(locale())} more.</p>}
    </section>
  );
}

function Save({ company }: { company: string }) {
  const [name, setName] = useState(''), [about, setAbout] = useState(''), [picked, setPicked] = useState<Part[]>(ALL_PARTS), [pictures, setPictures] = useState(false);
  const [made, setMade] = useState<Made | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(false);
  const all = withNeeds(picked);
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setMade(null); setSaved(false); setError(''); };
  const make = async () => { setBusy(true); setError(''); try { setMade(await makeSetup({ name, about, picked, pictures })); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } setBusy(false); };
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <p className="text-sm text-slate-300">Saves how {company || 'this company'} is set up in a file. <strong className="text-slate-100">Customers, money, staff, passwords, prices and web addresses never go in.</strong></p>
      <label className={label}>What to call it<input value={name} maxLength={80} placeholder="Trades starter" onChange={(e) => change(setName)(e.target.value)} className={field} /></label>
      <label className={label}>A note, if you like<input value={about} maxLength={300} onChange={(e) => change(setAbout)(e.target.value)} className={field} /></label>
      <fieldset>
        <legend className="text-sm font-semibold text-slate-100">What goes in</legend>
        <div className="mt-2 space-y-2">
          {ALL_PARTS.map((p) => {
            const forced = !picked.includes(p) && all.includes(p);
            return (
              <label key={p} className="flex items-start gap-3 text-sm text-slate-100">
                <input type="checkbox" className="mt-1 h-4 w-4 accent-amber-500" checked={all.includes(p)} disabled={forced} onChange={(e) => change(setPicked)(e.target.checked ? [...picked, p] : picked.filter((x) => x !== p))} />
                <span>{PARTS[p].label}<span className="block text-xs text-slate-400">{PARTS[p].what}{forced ? '. Needed by something else you’ve ticked' : ''}</span></span>
              </label>
            );
          })}
          <label className="flex items-start gap-3 border-t border-slate-800 pt-3 text-sm text-slate-100">
            <input type="checkbox" className="mt-1 h-4 w-4 accent-amber-500" checked={pictures} onChange={(e) => change(setPictures)(e.target.checked)} />
            <span>Pictures too<span className="block text-xs text-slate-400">Only if they’re yours to reuse, and anybody in them has agreed to be on other businesses’ pages</span></span>
          </label>
        </div>
      </fieldset>
      {error && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
      {!made && <button className={go} disabled={busy || !name.trim() || !picked.length}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} See what’s in it</button>}
      {made && (
        <div className="space-y-3 rounded-xl border border-slate-700 bg-slate-950 p-4">
          <h3 className="text-sm font-semibold text-slate-100">What’s in it</h3>
          <ul className="list-disc pl-5 text-sm text-slate-200">{contents(made.file.parts).map((c) => <li key={c.part}>{count(c.part, c.n)}</li>)}</ul>
          <Checks look={made.look} title="Read these before you share it" hint="They’re in the writing, so they’ll be in the file. Change them where they are if they shouldn’t go to another business, then come back." />
          <p className="text-xs text-slate-400">Biscuit CRM can’t spot everything. Anyone you give the file to can read what’s in it.</p>
          <button type="button" className={go} onClick={() => { downloadText(made.text, setupFileName(made.file)); setSaved(true); }}>Save the file</button>
          {saved && <p role="status" className="text-sm text-emerald-300">Saved with your downloads. Open the next company, come back here, and choose Use one here.</p>}
        </div>
      )}
    </form>
  );
}

function Use({ company, onDone }: { company: string; onDone: () => void }) {
  const [file, setFile] = useState<SetupFile | null>(null), [before, setBefore] = useState<string | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState<Done | null>(null);
  const [brand, setBrand] = useState<Brand>({ name: company, colour: '#1f2937', privacyUrl: '', legal: 'company' });
  const after = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (done) after.current?.focus(); }, [done]);
  const open = async (f: File | undefined) => {
    if (!f) return;
    setError(''); setFile(null);
    try { if (f.size > MAX_SETUP) throw new Error('That file’s too big to be a set-up.'); const s = readSetup(await f.text()); setBefore(await usedBefore(s)); setFile(s); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const use = async () => { setBusy(true); setError(''); try { setDone(await applySetup(file!, brand)); onDone(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } setBusy(false); };
  if (done) return (
    <div className="space-y-4">
      <h3 ref={after} tabIndex={-1} className="text-base font-bold text-slate-100 outline-none">{done.added.length ? `Added to ${brand.name}` : 'Nothing was added'}</h3>
      {done.added.length > 0 && <ul className="list-disc pl-5 text-sm text-slate-200">{done.added.map((c) => <li key={c.part}>{count(c.part, c.n)}{WHERE[c.part] && <span className="text-slate-400">, in {WHERE[c.part]}</span>}</li>)}</ul>}
      {done.swapped > 0 && <p className="text-sm text-slate-300">“{file!.from}” was changed to “{brand.name}” in {done.swapped.toLocaleString(locale())} {done.swapped === 1 ? 'place' : 'places'}.</p>}
      {done.left.length > 0 && <section aria-label="Left as it was" className="rounded-xl border border-slate-700 bg-slate-950 p-3"><h4 className="text-sm font-semibold text-slate-100">Left out, or left as it was</h4><ul className="mt-1 list-disc pl-5 text-xs text-slate-300">{done.left.map((l) => <li key={l}>{l}</li>)}</ul></section>}
      <Checks look={done.look} title="Check these" hint="They came with the set-up, so they may belong to the business it was made from." />
      <p className="text-sm text-slate-300"><strong className="text-slate-100">Nothing’s on the web and nothing’s been sent.</strong> Automations are off. Read each thing, fill in the blanks (prices, opening hours, where to pay), then publish it or switch it on.</p>
    </div>
  );
  const problems = file ? brandProblems(brand) : [];
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-300">Adds a set-up to <strong className="text-slate-100">{company || 'this company'}</strong>, the one that’s open now. What’s already here stays as it is.</p>
      <label className={label}>Choose the file<input type="file" accept=".json,application/json" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} className="mt-2 block w-full text-sm font-normal text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-amber-500 file:px-4 file:py-2 file:text-sm file:font-bold file:text-slate-950" /></label>
      {file && (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void use(); }}>
          <div className="rounded-xl border border-slate-700 bg-slate-950 p-4">
            <h3 className="text-sm font-semibold text-slate-100">{file.name}</h3>
            {file.about && <p className="text-xs text-slate-300">{file.about}</p>}
            <p className="mt-1 text-xs text-slate-400">Saved {new Date(file.madeAt).toLocaleDateString(locale(), { dateStyle: 'medium' })}{file.from ? `, from ${file.from}` : ''}</p>
            <ul className="mt-2 list-disc pl-5 text-sm text-slate-200">{contents(file.parts).map((c) => <li key={c.part}>{count(c.part, c.n)}</li>)}</ul>
          </div>
          {before && <p role="note" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-100">You used this one here on {new Date(before).toLocaleDateString(locale(), { dateStyle: 'medium' })}. Using it again adds most of it a second time.</p>}
          {file.currency !== home() && <p role="note" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-100">Its amounts were in {currencyName(file.currency)}, and this company’s are in {currencyName(home())}. Biscuit CRM doesn’t change the figures, so check any in the quote rules, groups and automations.</p>}
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-slate-100">What its customers see</legend>
            <label className={label}>The business’s name<input value={brand.name} maxLength={120} onChange={(e) => setBrand({ ...brand, name: e.target.value })} className={field} />{file.from && <span className="mt-1 block text-xs font-normal text-slate-400">Goes wherever “{file.from}” is now.</span>}</label>
            <label className={label}>Its colour<input type="color" value={brand.colour} onChange={(e) => setBrand({ ...brand, colour: e.target.value })} className="mt-1 block h-10 w-20 rounded border border-slate-700 bg-slate-950" /></label>
            <label className={label}>Its privacy notice, if it’s on the web<input value={brand.privacyUrl} inputMode="url" maxLength={300} placeholder="https://" onChange={(e) => setBrand({ ...brand, privacyUrl: e.target.value })} className={field} /></label>
            {file.parts.site && <label className={label}>What kind of business it is<select value={brand.legal} onChange={(e) => setBrand({ ...brand, legal: e.target.value as Legal })} className={field}>{LEGAL.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select><span className="mt-1 block text-xs font-normal text-slate-400">The law says what each has to show on its website.</span></label>}
          </fieldset>
          {problems.length > 0 && <ul className="list-disc pl-5 text-xs text-amber-200">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          <button className={go} disabled={busy || problems.length > 0}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Add it to {brand.name.trim() || 'this company'}</button>
        </form>
      )}
      {error && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
    </div>
  );
}

export default function Setups({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<'save' | 'use'>('save'), [may, setMay] = useState<boolean | null>(null), [company, setCompany] = useState<string | null>(null);
  const close = useRef<HTMLButtonElement>(null), changed = useRef(false);
  // Screens behind this one read the business's settings when they open, so they start again once something's been added.
  const leave = () => { if (changed.current) window.location.reload(); else onClose(); };
  useEffect(() => {
    mayChangeSetup().then(setMay, () => setMay(false));
    loadInvoiceSettings().then((s) => setCompany(s.company.name || myCompanies().find((c) => c.current)?.name || ''), () => setCompany(''));
    const back = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') leave(); };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); back?.focus?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 md:items-center md:p-6">
      <div role="dialog" aria-modal="true" aria-labelledby="setups-h" className="max-h-[88vh] w-full max-w-xl space-y-5 overflow-y-auto rounded-t-2xl border border-slate-700 bg-slate-900 p-5 md:rounded-2xl">
        <div className="flex items-center justify-between">
          <h2 id="setups-h" className="flex items-center gap-2 text-lg font-bold"><Copy className="h-5 w-5 text-amber-400" /> Set-ups to reuse</h2>
          <button ref={close} onClick={leave} aria-label="Close" className="rounded-lg p-2 text-slate-300 hover:bg-slate-800"><X className="h-5 w-5" /></button>
        </div>
        {may === false && <p role="note" className="text-sm text-slate-300">Only the MD or a director can do this, because it includes how the business is set up.</p>}
        {may && company !== null && (
          <>
            <div className="flex flex-wrap gap-2">
              {([['save', 'Save this one'], ['use', 'Use one here']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={tab === k ? go : quiet}>{t}</button>)}
            </div>
            <div hidden={tab !== 'save'}><Save company={company} /></div>
            <div hidden={tab !== 'use'}><Use company={company} onDone={() => { changed.current = true; }} /></div>
          </>
        )}
      </div>
    </div>
  );
}
