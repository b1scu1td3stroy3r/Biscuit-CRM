'use client';

// HMRC Making Tax Digital for VAT: connect, see open VAT periods, check the
// 9 boxes Biscuit calculated for a period, and submit them with the
// business's declaration. In the sandbox it can also create a test business.

import React, { useCallback, useEffect, useState } from 'react';
import { OpenTills } from './TillDesk';
import HmrcAppConnection from './HmrcAppConnection';
import { CheckCircle2, Landmark, Loader2, RefreshCw, ShieldCheck, Unplug } from 'lucide-react';
import { hmrc, HmrcError, HmrcLiability, HmrcObligation, HmrcPayment, HmrcReceipt, HmrcStatus, HmrcSubmittedReturn, lastYearRange } from '../packages/storage/src/hmrcClient';
import { checkHmrcReturnBody, toHmrcReturnBody } from '../packages/storage/src/hmrcVat';
import { localDocs } from '../packages/storage/src/localDocs';
import type { VatReturn } from '../packages/storage/src/vat';

const RECEIPTS_KEY = 'biscuit_crm_hmrc_receipts';

interface SavedReceipt extends HmrcReceipt {
  vrn: string;
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  submittedBy: string;
  sandbox: boolean;
}

interface Props {
  vrn: string;
  onVrnChange: (vrn: string) => void;
  /** Biscuit's 9 boxes for a date range (inclusive, YYYY-MM-DD). */
  computeReturn: (from: string, to: string) => VatReturn;
  currentUser: string;
  canSubmit: boolean;
}

const money = (n: number) => n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });
const whole = (n: number) => n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 0 });
const ukDate = (iso: string) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

function loadReceipts(): SavedReceipt[] {
  try {
    return JSON.parse(localDocs.getItem(RECEIPTS_KEY) || '[]');
  } catch {
    return [];
  }
}

export default function HmrcVatPanel({ vrn, onVrnChange, computeReturn, currentUser, canSubmit }: Props) {
  const [status, setStatus] = useState<HmrcStatus | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [obligations, setObligations] = useState<HmrcObligation[] | null>(null);
  const [selected, setSelected] = useState<HmrcObligation | null>(null);
  const [declared, setDeclared] = useState(false);
  const [testBusiness, setTestBusiness] = useState<{ userId: string; password: string; vrn: string } | null>(null);
  const [headerCheck, setHeaderCheck] = useState<any>(null);
  const [receipts, setReceipts] = useState<SavedReceipt[]>(() => loadReceipts());
  const [range, setRange] = useState(() => lastYearRange());
  const [history, setHistory] = useState<{ fulfilled: HmrcObligation[]; liabilities: HmrcLiability[]; payments: HmrcPayment[] } | null>(null);
  const [viewing, setViewing] = useState<{ obligation: HmrcObligation; ret: HmrcSubmittedReturn } | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await hmrc.status());
    } catch {
      setStatus({ configured: false, connected: false, sandbox: true });
    }
  }, []);

  useEffect(() => {
    refreshStatus();
    // Result of the HMRC sign-in redirect.
    let result: string | null = null;
    try {
      result = sessionStorage.getItem('biscuit_hmrc_result');
      sessionStorage.removeItem('biscuit_hmrc_result');
    } catch {}
    if (result) {
      const text: Record<string, [string, 'ok' | 'error']> = {
        connected: ['Connected to HMRC.', 'ok'],
        cancelled: ['HMRC sign-in was cancelled.', 'error'],
        invalid_state: ['HMRC sign-in could not be checked. Please try again.', 'error'],
        not_configured: ['There’s no HMRC application to connect with. Add your own above.', 'error'],
        error: ['HMRC sign-in failed. Please try again.', 'error'],
      };
      const [msg, kind] = text[result] || text.error;
      setNotice({ kind, text: msg });
    }
  }, [refreshStatus]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      if (err instanceof HmrcError && err.code === 'HMRC_SIGN_IN_REQUIRED') {
        setStatus((s) => (s ? { ...s, connected: false } : s));
        setNotice({ kind: 'error', text: 'Your HMRC authority has expired. Connect to HMRC again.' });
      } else {
        setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Something went wrong.' });
      }
    } finally {
      setBusy(null);
    }
  };

  const loadObligations = () =>
    run('obligations', async () => {
      const list = await hmrc.obligations(currentUser, vrn);
      setObligations(list);
      setSelected(list.find((o) => o.status === 'O') || null);
      setDeclared(false);
      if (!list.length) setNotice({ kind: 'ok', text: 'HMRC has no open VAT periods for this VRN.' });
    });

  const loadHistory = () =>
    run('history', async () => {
      const [obligations, liabilities, payments] = await Promise.all([
        hmrc.obligationsBetween(currentUser, vrn, range.from, range.to),
        hmrc.liabilities(currentUser, vrn, range.from, range.to),
        hmrc.payments(currentUser, vrn, range.from, range.to),
      ]);
      setHistory({ fulfilled: obligations.filter((o) => o.status === 'F'), liabilities, payments });
      setViewing(null);
    });

  const viewReturn = (o: HmrcObligation) =>
    run(`view-${o.periodKey}`, async () => {
      const ret = await hmrc.viewReturn(currentUser, vrn, o.periodKey);
      setViewing({ obligation: o, ret });
    });

  const vatReturn = selected ? computeReturn(selected.start, selected.end) : null;
  const body = selected && vatReturn ? toHmrcReturnBody(vatReturn, selected.periodKey, declared) : null;
  const problems = body ? checkHmrcReturnBody(body) : [];

  const submit = () =>
    run('submit', async () => {
      if (!selected || !body) return;
      const receipt = await hmrc.submitReturn(currentUser, vrn, body);
      const saved: SavedReceipt = {
        ...receipt,
        vrn,
        periodKey: selected.periodKey,
        periodStart: selected.start,
        periodEnd: selected.end,
        submittedBy: currentUser,
        sandbox: Boolean(status?.sandbox),
      };
      const next = [saved, ...receipts];
      setReceipts(next);
      localDocs.setItem(RECEIPTS_KEY, JSON.stringify(next));
      setObligations((list) => (list || []).filter((o) => o.periodKey !== selected.periodKey));
      setSelected(null);
      setDeclared(false);
      setNotice({ kind: 'ok', text: `Return for ${ukDate(saved.periodStart)} to ${ukDate(saved.periodEnd)} received by HMRC. Reference ${receipt.formBundleNumber}.` });
    });

  if (!status?.filing) return null; // switched off: VatNextSteps says how to send it instead

  const vrnOk = /^\d{9}$/.test(vrn.replace(/\s+/g, '').replace(/^GB/i, ''));

  return (
    <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <Landmark className="w-4 h-4 text-emerald-400" /> Submit to HMRC (Making Tax Digital)
            {status?.sandbox && <span className="text-[10px] uppercase tracking-wide px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/30">Sandbox</span>}
          </h4>
          <p className="text-xs text-slate-400 mt-0.5">
            {status?.sandbox
              ? 'Connected to HMRC’s test service. Nothing sent here is a real tax return.'
              : 'Sends your VAT return straight to HMRC. Check the figures with your accountant first.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {status?.connected ? (
            <>
              <span className="text-xs text-emerald-400 font-semibold inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Connected</span>
              <button
                onClick={() => run('disconnect', async () => { await hmrc.disconnect(currentUser); setObligations(null); setSelected(null); await refreshStatus(); })}
                className="px-3 py-1.5 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Unplug className="w-3.5 h-3.5" /> Disconnect
              </button>
            </>
          ) : (
            <button
              onClick={() => hmrc.connect()}
              disabled={!status?.configured}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold"
            >
              Connect to HMRC
            </button>
          )}
        </div>
      </div>

      <HmrcAppConnection onChanged={() => { setObligations(null); setSelected(null); refreshStatus(); }} />

      {notice && <p role="status" className={`text-xs ${notice.kind === 'ok' ? 'text-emerald-400' : 'text-rose-400'}`}>{notice.text}</p>}

      {status?.sandbox && status.configured && (
        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => run('test', async () => { const t = await hmrc.createTestBusiness(currentUser); setTestBusiness(t); onVrnChange(t.vrn); })}
              disabled={busy !== null}
              className="px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 text-xs font-bold"
            >
              {busy === 'test' ? 'Creating…' : 'Create a test business'}
            </button>
            <button
              onClick={() => run('headers', async () => setHeaderCheck(await hmrc.validateHeaders(currentUser)))}
              disabled={busy !== null}
              className="px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5" /> {busy === 'headers' ? 'Checking…' : 'Check fraud prevention headers'}
            </button>
          </div>
          {testBusiness && (
            <div className="text-[11px] text-slate-300 font-mono space-y-0.5">
              <p className="font-sans text-slate-400">Sign in to HMRC with these test details. They only work in the sandbox. The VRN has been filled in for you.</p>
              <p>User ID: {testBusiness.userId}</p>
              <p>Password: {testBusiness.password}</p>
              <p>VRN: {testBusiness.vrn}</p>
            </div>
          )}
          {headerCheck && (
            <div className="text-[11px] space-y-1">
              <p className={headerCheck.code === 'VALID_HEADERS' ? 'text-emerald-400' : 'text-amber-300'}>{headerCheck.message || headerCheck.code}</p>
              {[...(headerCheck.errors || []), ...(headerCheck.warnings || [])].map((e: any, i: number) => (
                <p key={i} className="text-slate-400"><span className="font-mono">{(e.headers || []).join(', ')}</span>: {e.message}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {status?.connected && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[10px] uppercase font-bold text-slate-500">
              VAT registration number
              <input
                value={vrn}
                onChange={(e) => onVrnChange(e.target.value)}
                placeholder="123456789"
                className="block mt-1 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white w-40 focus:outline-hidden focus:border-emerald-500"
              />
            </label>
            <button
              onClick={loadObligations}
              disabled={!vrnOk || busy !== null}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              {busy === 'obligations' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Get open VAT periods
            </button>
          </div>

          {obligations && obligations.length > 0 && (
            <div className="space-y-1.5">
              {obligations.map((o) => (
                <label key={o.periodKey} className={`flex items-center gap-3 p-2.5 rounded-lg border cursor-pointer text-xs ${selected?.periodKey === o.periodKey ? 'border-emerald-500/60 bg-emerald-500/5' : 'border-slate-800 bg-slate-950'}`}>
                  <input type="radio" name="hmrc-period" checked={selected?.periodKey === o.periodKey} onChange={() => { setSelected(o); setDeclared(false); }} />
                  <span className="text-white font-semibold">{ukDate(o.start)} to {ukDate(o.end)}</span>
                  <span className="text-slate-400">due {ukDate(o.due)}</span>
                  <span className="ml-auto font-mono text-slate-500">{o.periodKey}</span>
                </label>
              ))}
            </div>
          )}

          {selected && body && vatReturn && (
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
              <p className="text-xs text-slate-300">What Biscuit CRM will send for {ukDate(selected.start)} to {ukDate(selected.end)}, worked out from your ledger:</p>
              <table className="w-full text-xs">
                <tbody className="divide-y divide-slate-800">
                  {[
                    ['1', 'VAT due on sales', money(body.vatDueSales)],
                    ['2', 'VAT due on EU acquisitions (Northern Ireland)', money(body.vatDueAcquisitions)],
                    ['3', 'Total VAT due', money(body.totalVatDue)],
                    ['4', 'VAT reclaimed on purchases', money(body.vatReclaimedCurrPeriod)],
                    ['5', vatReturn.payable ? 'Net VAT to pay HMRC' : 'Net VAT HMRC owes you', money(body.netVatDue)],
                    ['6', 'Sales excluding VAT', whole(body.totalValueSalesExVAT)],
                    ['7', 'Purchases excluding VAT', whole(body.totalValuePurchasesExVAT)],
                    ['8', 'Goods supplied to the EU (Northern Ireland)', whole(body.totalValueGoodsSuppliedExVAT)],
                    ['9', 'Goods acquired from the EU (Northern Ireland)', whole(body.totalAcquisitionsExVAT)],
                  ].map(([box, label, value]) => (
                    <tr key={box}>
                      <td className="py-1.5 pr-2 text-slate-500 font-mono">Box {box}</td>
                      <td className="py-1.5 text-slate-300">{label}</td>
                      <td className="py-1.5 text-right font-mono text-white">{value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {vatReturn.warnings.map((w) => <p key={w} className="text-[11px] text-amber-400">{w}</p>)}
              <OpenTills to={selected.end} />
              {problems.filter((p) => !p.includes('declaration')).map((p) => <p key={p} className="text-[11px] text-rose-400">{p}</p>)}
              <label className="flex items-start gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={declared} onChange={(e) => setDeclared(e.target.checked)} className="mt-0.5" disabled={!canSubmit} />
                <span>When you submit this VAT information you are making a legal declaration that the information is true and complete. A false declaration can result in prosecution.</span>
              </label>
              <p className="text-xs text-amber-200">Biscuit CRM worked these out from what’s been entered, so check them against your records and <a href="https://www.gov.uk/vat-returns" target="_blank" rel="noopener noreferrer" className="underline">HMRC’s guidance</a> before you send them. It isn’t tax advice.</p>
              <button
                onClick={submit}
                disabled={!canSubmit || !declared || problems.length > 0 || busy !== null}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold"
              >
                {busy === 'submit' ? 'Submitting…' : 'Submit VAT return to HMRC'}
              </button>
              {!canSubmit && <p className="text-[11px] text-slate-500">Only people who can edit tax information can submit returns.</p>}
            </div>
          )}
        </div>
      )}

      {status?.connected && (
        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <p className="text-[10px] uppercase font-bold text-slate-500 w-full">History from HMRC</p>
            <label className="text-[10px] text-slate-500">
              From
              <input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} className="block mt-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-xs text-white" />
            </label>
            <label className="text-[10px] text-slate-500">
              To
              <input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} className="block mt-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-xs text-white" />
            </label>
            <button onClick={loadHistory} disabled={!vrnOk || busy !== null} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5">
              {busy === 'history' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Load returns, liabilities and payments
            </button>
            <span className="text-[10px] text-slate-500">Up to a year at a time.</span>
          </div>

          {history && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-[11px]">
              <div className="space-y-1">
                <p className="font-semibold text-slate-300">Submitted returns</p>
                {history.fulfilled.length === 0 && <p className="text-slate-500">None in these dates.</p>}
                {history.fulfilled.map((o) => (
                  <div key={o.periodKey} className="flex items-center justify-between gap-2 text-slate-400">
                    <span>{ukDate(o.start)} to {ukDate(o.end)}{o.received ? `, filed ${ukDate(o.received)}` : ''}</span>
                    <button onClick={() => viewReturn(o)} disabled={busy !== null} className="underline text-slate-300 hover:text-white">{busy === `view-${o.periodKey}` ? '…' : 'View'}</button>
                  </div>
                ))}
              </div>
              <div className="space-y-1">
                <p className="font-semibold text-slate-300">What you owe (liabilities)</p>
                {history.liabilities.length === 0 && <p className="text-slate-500">None in these dates.</p>}
                {history.liabilities.map((l, i) => (
                  <div key={i} className="text-slate-400">
                    <span className="text-slate-200">{money(l.outstandingAmount ?? 0)}</span> outstanding of {money(l.originalAmount)} · {l.type}
                    {l.taxPeriod ? ` · ${ukDate(l.taxPeriod.from)} to ${ukDate(l.taxPeriod.to)}` : ''}
                    {l.due ? ` · due ${ukDate(l.due)}` : ''}
                  </div>
                ))}
              </div>
              <div className="space-y-1">
                <p className="font-semibold text-slate-300">Payments HMRC received</p>
                {history.payments.length === 0 && <p className="text-slate-500">None in these dates.</p>}
                {history.payments.map((p, i) => (
                  <div key={i} className="text-slate-400"><span className="text-slate-200">{money(p.amount)}</span>{p.received ? ` on ${ukDate(p.received)}` : ''}</div>
                ))}
              </div>
            </div>
          )}

          {viewing && (
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-2">
              <p className="text-xs text-slate-300">Return HMRC holds for {ukDate(viewing.obligation.start)} to {ukDate(viewing.obligation.end)} ({viewing.ret.periodKey})</p>
              <table className="w-full text-xs">
                <tbody className="divide-y divide-slate-800">
                  {[
                    ['1', 'VAT due on sales', money(viewing.ret.vatDueSales)],
                    ['2', 'VAT due on EU acquisitions', money(viewing.ret.vatDueAcquisitions)],
                    ['3', 'Total VAT due', money(viewing.ret.totalVatDue)],
                    ['4', 'VAT reclaimed', money(viewing.ret.vatReclaimedCurrPeriod)],
                    ['5', 'Net VAT', money(viewing.ret.netVatDue)],
                    ['6', 'Sales excluding VAT', whole(viewing.ret.totalValueSalesExVAT)],
                    ['7', 'Purchases excluding VAT', whole(viewing.ret.totalValuePurchasesExVAT)],
                    ['8', 'Goods supplied to the EU', whole(viewing.ret.totalValueGoodsSuppliedExVAT)],
                    ['9', 'Goods acquired from the EU', whole(viewing.ret.totalAcquisitionsExVAT)],
                  ].map(([box, label, value]) => (
                    <tr key={box}>
                      <td className="py-1 pr-2 text-slate-500 font-mono">Box {box}</td>
                      <td className="py-1 text-slate-300">{label}</td>
                      <td className="py-1 text-right font-mono text-white">{value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {receipts.length > 0 && (
        <div className="space-y-1">
          <p className="text-[10px] uppercase font-bold text-slate-500">Submitted returns</p>
          {receipts.slice(0, 8).map((r) => (
            <div key={`${r.formBundleNumber}-${r.periodKey}`} className="flex flex-wrap gap-x-3 text-[11px] text-slate-400">
              <span className="text-slate-200">{ukDate(r.periodStart)} to {ukDate(r.periodEnd)}</span>
              <span>received {new Date(r.processingDate).toLocaleString('en-GB')}</span>
              <span className="font-mono">ref {r.formBundleNumber}</span>
              {r.chargeRefNumber && <span className="font-mono">charge {r.chargeRefNumber}</span>}
              {r.sandbox && <span className="text-amber-300">sandbox</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
