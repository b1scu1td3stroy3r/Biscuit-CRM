'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../packages/storage/src/db';
import { localDocs } from '../packages/storage/src/localDocs';
import { buildPaymentCsv, buildStandard18, checkBatch, PayerAccount, SupplierPayment } from '../packages/storage/src/bacs';
import { randomRef } from '../packages/storage/src/refs';
import { 
  ShieldCheck, Calculator, Download, CheckCircle2, 
  AlertTriangle, Plus, X, Layers, Building, RefreshCw 
} from 'lucide-react';

export default function EnterpriseFinanceOperationsDesk() {
  const [activeTab, setActiveTab] = useState<'threeWay' | 'assets' | 'bacs'>('threeWay');
  const [matches, setMatches] = useState<any[]>([]);
  const [assets, setAssets] = useState<any[]>([]);
  const [bills, setBills] = useState<any[]>([]);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // BACS: the business's own account, and each supplier's bank details by name.
  const [payer, setPayer] = useState<PayerAccount>(() => {
    try { return { accountName: '', sortCode: '', accountNumber: '', ...JSON.parse(localDocs.getItem('biscuit_crm_bank_details') || '{}') }; } catch { return { accountName: '', sortCode: '', accountNumber: '' }; }
  });
  const [supplierBank, setSupplierBank] = useState<Record<string, { sortCode: string; accountNumber: string }>>(() => {
    try { return JSON.parse(localDocs.getItem('biscuit_crm_supplier_bank_details') || '{}'); } catch { return {}; }
  });
  const [paymentRefs, setPaymentRefs] = useState<Record<string, string>>({});
  
  // New Asset Modal
  const [showAssetModal, setShowAssetModal] = useState(false);
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] = useState<'Equipment' | 'Vehicles' | 'Computers & IT' | 'Leasehold' | 'Fixtures & Fittings'>('Computers & IT');
  const [assetCost, setAssetCost] = useState('');
  const [assetSalvage, setAssetSalvage] = useState('0');
  const [assetLife, setAssetLife] = useState('3');
  const [assetMethod, setAssetMethod] = useState<'Straight Line' | 'Reducing Balance'>('Straight Line');

  // New Three-Way Match Modal
  const [showMatchModal, setShowMatchModal] = useState(false);
  const [matchSupplier, setMatchSupplier] = useState('');
  const [matchPoRef, setMatchPoRef] = useState('');
  const [matchPoAmt, setMatchPoAmt] = useState('');
  const [matchGrnAmt, setMatchGrnAmt] = useState('');
  const [matchBillAmt, setMatchBillAmt] = useState('');

  const loadAll = async () => {
    try {
      if ((db as any)?.fixedAssets) {
        const loadedAssets = await (db as any).fixedAssets.toArray();
        setAssets(loadedAssets || []);
      }
      if ((db as any)?.threeWayMatches) {
        const loadedMatches = await (db as any).threeWayMatches.toArray();
        setMatches(loadedMatches || []);
      }
      if ((db as any)?.journalEntries) {
        const loadedJournals = await (db as any).journalEntries.toArray();
        // Extract unpaid supplier accounts (code 2100 / Trade Creditors)
        const unpaidBills = (loadedJournals || []).filter((j: any) => j.accountCode === '2100' && !j.reconciled);
        setBills(unpaidBills);
      }
    } catch {
      setAssets([]);
      setMatches([]);
      setBills([]);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  // Three-Way Match Evaluation Logic (Oracle Parity)
  const handleCreateMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const po = parseFloat(matchPoAmt) || 0;
    const grn = parseFloat(matchGrnAmt) || 0;
    const bill = parseFloat(matchBillAmt) || 0;

    const maxDelta = Math.max(Math.abs(po - grn), Math.abs(grn - bill), Math.abs(po - bill));
    const variancePct = po > 0 ? (maxDelta / po) * 100 : 0;

    let status = 'Matched';
    if (variancePct > 1.0) {
      if (grn !== po) status = 'Quantity Mismatch';
      else if (bill !== po) status = 'Price Mismatch';
      else status = 'Tolerance Exception';
    }

    const record = {
      id: `3WM-${Date.now().toString(36).toUpperCase()}`,
      purchaseOrderId: matchPoRef.trim(),
      goodsReceiptId: `GRN-${matchPoRef.trim()}`,
      billId: `BILL-${matchPoRef.trim()}`,
      supplierName: matchSupplier.trim(),
      poAmount: po,
      grnAmount: grn,
      billAmount: bill,
      variancePct: parseFloat(variancePct.toFixed(2)),
      status,
      approved: status === 'Matched',
      matchedAt: new Date().toISOString()
    };

    if ((db as any)?.threeWayMatches) {
      await (db as any).threeWayMatches.put(record);
    }
    setMatches(prev => [...prev, record]);
    setShowMatchModal(false);
    setMatchSupplier('');
    setMatchPoRef('');
    setMatchPoAmt('');
    setMatchGrnAmt('');
    setMatchBillAmt('');
  };

  // Fixed Asset Depreciation Logic (Xero/Oracle Parity)
  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    const cost = parseFloat(assetCost) || 0;
    const salvage = parseFloat(assetSalvage) || 0;
    const life = parseInt(assetLife) || 3;

    const assetRecord = {
      id: `AST-${Date.now().toString(36).toUpperCase()}`,
      name: assetName.trim(),
      category: assetCategory,
      purchaseDate: new Date().toISOString().split('T')[0],
      costBasis: cost,
      salvageValue: salvage,
      usefulLifeYears: life,
      method: assetMethod,
      accumulatedDepreciation: 0,
      currentBookValue: cost,
      lastDepreciationDate: new Date().toISOString().split('T')[0]
    };

    if ((db as any)?.fixedAssets) {
      await (db as any).fixedAssets.put(assetRecord);
    }
    setAssets(prev => [...prev, assetRecord]);
    setShowAssetModal(false);
    setAssetName('');
    setAssetCost('');
    setAssetSalvage('0');
  };

  // Execute Periodic Depreciation Run
  const handleExecuteDepreciationRun = async () => {
    if (assets.length === 0) {
      setNotice({ kind: 'error', text: 'No fixed assets registered. Add assets to calculate depreciation.' });
      return;
    }

    let totalDepreciation = 0;
    const updatedAssets = [];

    for (const a of assets) {
      // Monthly straight-line calculation: (Cost - Salvage) / (Years * 12)
      const depreciableAmount = Math.max(0, a.costBasis - a.salvageValue);
      const monthlyDep = depreciableAmount / (a.usefulLifeYears * 12);
      const newAccumulated = Math.min(depreciableAmount, a.accumulatedDepreciation + monthlyDep);
      const newBookValue = Math.max(a.salvageValue, a.costBasis - newAccumulated);

      totalDepreciation += monthlyDep;
      const updated = {
        ...a,
        accumulatedDepreciation: parseFloat(newAccumulated.toFixed(2)),
        currentBookValue: parseFloat(newBookValue.toFixed(2)),
        lastDepreciationDate: new Date().toISOString().split('T')[0]
      };
      updatedAssets.push(updated);

      if ((db as any)?.fixedAssets) {
        await (db as any).fixedAssets.put(updated);
      }
    }

    // Auto-post adjusting entry to double-entry ledger (DR 7000 Depreciation / CR 0020 Acc Dep)
    if ((db as any)?.journalEntries) {
      // One double-entry posting in the ledger's normal shape. Depreciation is
      // not a purchase, so it is outside the scope of VAT and stays out of Box 7.
      await (db as any).journalEntries.add({
        entryDate: new Date().toISOString().split('T')[0],
        reference: 'SYS-DEP-RUN',
        memo: 'Monthly depreciation (fixed asset register)',
        debitAccount: '7000 Depreciation Expense',
        creditAccount: '0020 Accumulated Depreciation',
        amount: parseFloat(totalDepreciation.toFixed(2)),
        reconciled: true,
        createdAt: new Date().toISOString(),
        vatCode: 'outside_scope',
        vatRate: 0,
      });
    }

    setAssets(updatedAssets);
    setNotice({ kind: 'ok', text: `Depreciation run complete: posted £${totalDepreciation.toFixed(2)} to the general ledger.` });
  };

  // BACS supplier payments: approved, matched bills not yet in a payment batch.
  const supplierKey = (name: string) => String(name || '').trim().toLowerCase();
  const payable = matches.filter((m) => m.approved && m.status === 'Matched' && !m.bacsBatchRef);
  const batchPayments: SupplierPayment[] = payable.map((m) => {
    const bank = supplierBank[supplierKey(m.supplierName)] || { sortCode: '', accountNumber: '' };
    return {
      id: m.id,
      payeeName: m.supplierName,
      sortCode: bank.sortCode,
      accountNumber: bank.accountNumber,
      amount: m.billAmount,
      reference: paymentRefs[m.id] ?? (m.purchaseOrderId || m.billId || ''),
    };
  });
  const batchProblems = payable.length ? checkBatch(payer, batchPayments) : [];

  const savePayer = (next: PayerAccount) => {
    setPayer(next);
    localDocs.setItem('biscuit_crm_bank_details', JSON.stringify(next));
  };
  const saveSupplierBank = (name: string, field: 'sortCode' | 'accountNumber', value: string) => {
    const key = supplierKey(name);
    const next = { ...supplierBank, [key]: { sortCode: '', accountNumber: '', ...supplierBank[key], [field]: value } };
    setSupplierBank(next);
    localDocs.setItem('biscuit_crm_supplier_bank_details', JSON.stringify(next));
  };

  const handleExportBatch = async (format: 'std18' | 'csv') => {
    setNotice(null);
    let built;
    try {
      built = format === 'std18' ? buildStandard18(payer, batchPayments) : buildPaymentCsv(payer, batchPayments);
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'The batch could not be built.' });
      return;
    }
    const batchRef = randomRef('BACS', 8);
    const date = new Date().toISOString().split('T')[0];
    const blob = new Blob([built.content], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=us-ascii' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${batchRef}_${date}.${format === 'csv' ? 'csv' : 'txt'}`;
    link.click();
    URL.revokeObjectURL(url);

    // Mark the bills as batched so the next export can't pay them twice.
    const exportedAt = new Date().toISOString();
    const updated = matches.map((m) => (payable.some((p) => p.id === m.id) ? { ...m, bacsBatchRef: batchRef, bacsExportedAt: exportedAt } : m));
    setMatches(updated);
    if ((db as any)?.threeWayMatches) {
      await (db as any).threeWayMatches.bulkPut(updated.filter((m) => m.bacsBatchRef === batchRef));
    }
    setNotice({
      kind: 'ok',
      text: `Batch ${batchRef}: ${built.count} payment${built.count === 1 ? '' : 's'}, £${(built.totalPence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })}. Upload the file to your bank and approve it there; nothing is paid until you do.`,
    });
  };

  return (
    <div className="p-6 bg-slate-950 min-h-screen text-slate-100 font-sans">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6 pb-6 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-emerald-500/10 text-emerald-400 rounded-lg border border-emerald-500/20">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <h1 className="text-xl font-bold tracking-tight text-white">Enterprise Financial Operations Desk</h1>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Three-way matching (PO, goods received, bill), fixed asset register, and Bacs supplier payment files
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex bg-slate-900 border border-slate-800 rounded-xl p-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('threeWay')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === 'threeWay' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Three-Way Matching
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('assets')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === 'assets' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Fixed Asset Register
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('bacs')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === 'bacs' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              BACS Payment Files
            </button>
          </div>
        </div>
      </div>

      {notice && (
        <div className={`mb-4 p-3 rounded-xl border text-xs whitespace-pre-line flex items-start justify-between gap-3 ${notice.kind === 'ok' ? 'bg-emerald-500/5 border-emerald-500/20 text-emerald-300' : 'bg-rose-500/5 border-rose-500/20 text-rose-300'}`}>
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-slate-400 hover:text-white"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Tab 1: Three-Way Matching (Oracle Tolerance Parity) */}
      {activeTab === 'threeWay' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-400">
              Automated fraud prevention: Enforces ±1.0% tolerance match across Purchase Order, Warehouse Goods Receipt Note (GRN), and Supplier Invoice before authorizing disbursement.
            </p>
            <button
              type="button"
              onClick={() => setShowMatchModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold shadow-lg shadow-emerald-600/20 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Match Audit
            </button>
          </div>

          <div className="bg-slate-900/40 border border-slate-800/80 rounded-2xl overflow-hidden">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800 bg-slate-900/80">
                  <th className="p-3.5">Audit ID</th>
                  <th className="p-3.5">Supplier Name</th>
                  <th className="p-3.5">PO Ref</th>
                  <th className="p-3.5">PO Value</th>
                  <th className="p-3.5">GRN Received</th>
                  <th className="p-3.5">Bill Amount</th>
                  <th className="p-3.5">Variance</th>
                  <th className="p-3.5">Audit Verdict</th>
                  <th className="p-3.5 text-center">Payment Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {matches.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-slate-600">
                      No active Three-Way matching audits. Click 'Add Match Audit' to reconcile incoming supplier bills against purchase orders.
                    </td>
                  </tr>
                ) : (
                  matches.map(m => (
                    <tr key={m.id} className="text-slate-300 hover:bg-slate-900/30">
                      <td className="p-3.5 font-bold text-white">{m.id}</td>
                      <td className="p-3.5">{m.supplierName}</td>
                      <td className="p-3.5 text-slate-400">{m.purchaseOrderId}</td>
                      <td className="p-3.5 font-bold text-slate-200">£{m.poAmount.toLocaleString('en-GB', { minimumFractionDigits: 2 })}</td>
                      <td className="p-3.5 text-slate-200">£{m.grnAmount.toLocaleString('en-GB', { minimumFractionDigits: 2 })}</td>
                      <td className="p-3.5 font-bold text-white">£{m.billAmount.toLocaleString('en-GB', { minimumFractionDigits: 2 })}</td>
                      <td className="p-3.5">
                        <span className={m.variancePct > 1 ? 'text-rose-400 font-bold' : 'text-emerald-400'}>
                          {m.variancePct}%
                        </span>
                      </td>
                      <td className="p-3.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          m.status === 'Matched' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                          'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                        }`}>
                          {m.status}
                        </span>
                      </td>
                      <td className="p-3.5 text-center">
                        {m.approved ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Authorized
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-rose-400 font-bold">
                            <AlertTriangle className="w-3.5 h-3.5" /> Payment Hold
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Fixed Asset Register & Depreciation (Xero/Oracle Parity) */}
      {activeTab === 'assets' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-400">
              Capital asset tracking: Maintains cost basis, accumulated depreciation, and automated monthly journal postings to Account 7000/0020.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExecuteDepreciationRun}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold transition"
              >
                <Calculator className="w-3.5 h-3.5 text-emerald-400" />
                Execute Depreciation Run
              </button>
              <button
                type="button"
                onClick={() => setShowAssetModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold shadow-lg shadow-emerald-600/20 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Register Asset
              </button>
            </div>
          </div>

          <div className="bg-slate-900/40 border border-slate-800/80 rounded-2xl overflow-hidden">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800 bg-slate-900/80">
                  <th className="p-3.5">Asset Code</th>
                  <th className="p-3.5">Asset Description</th>
                  <th className="p-3.5">Category</th>
                  <th className="p-3.5">Cost Basis</th>
                  <th className="p-3.5">Useful Life</th>
                  <th className="p-3.5">Method</th>
                  <th className="p-3.5">Accumulated Dep.</th>
                  <th className="p-3.5 text-right">Net Book Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {assets.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-600">
                      No capitalized assets recorded. Register hardware, machinery, or fixtures to automate statutory write-down schedules.
                    </td>
                  </tr>
                ) : (
                  assets.map(a => (
                    <tr key={a.id} className="text-slate-300 hover:bg-slate-900/30">
                      <td className="p-3.5 font-bold text-white">{a.id}</td>
                      <td className="p-3.5 font-semibold text-slate-200">{a.name}</td>
                      <td className="p-3.5 text-slate-400">{a.category}</td>
                      <td className="p-3.5 font-bold">£{a.costBasis.toLocaleString('en-GB', { minimumFractionDigits: 2 })}</td>
                      <td className="p-3.5">{a.usefulLifeYears} Years</td>
                      <td className="p-3.5 text-slate-400">{a.method}</td>
                      <td className="p-3.5 text-rose-400">£{a.accumulatedDepreciation.toLocaleString('en-GB', { minimumFractionDigits: 2 })}</td>
                      <td className="p-3.5 text-right font-bold text-emerald-400">
                        £{a.currentBookValue.toLocaleString('en-GB', { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: BACS Standard 18 Batch Export */}
      {activeTab === 'bacs' && (
        <div className="space-y-4">
          <p className="text-xs text-slate-400 max-w-3xl">
            Pays approved, matched supplier bills by Bacs. Export a Standard 18 file (or CSV) and upload it to your business bank, such as NatWest Bankline, Barclays.net or Lloyds Commercial Banking Online, where you approve the payments. Biscuit checks the format of bank details; your bank runs the full account check on upload.
          </p>

          <div className="bg-slate-900/40 border border-slate-800/80 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2"><Building className="w-4 h-4 text-emerald-400" /> Paying from</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {([
                ['accountName', 'Account name', 'e.g. Acme Ltd'],
                ['sortCode', 'Sort code', '12-34-56'],
                ['accountNumber', 'Account number', '12345678'],
              ] as const).map(([field, label, placeholder]) => (
                <label key={field} className="text-[10px] uppercase font-bold text-slate-500">
                  {label}
                  <input
                    value={payer[field]}
                    onChange={(e) => savePayer({ ...payer, [field]: e.target.value })}
                    placeholder={placeholder}
                    className="block w-full mt-1 px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 font-mono normal-case focus:outline-hidden focus:border-emerald-500"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="bg-slate-900/40 border border-slate-800/80 rounded-2xl overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800 bg-slate-900/80">
                  <th className="p-3">Supplier</th>
                  <th className="p-3">Sort code</th>
                  <th className="p-3">Account number</th>
                  <th className="p-3">Reference they’ll see</th>
                  <th className="p-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {payable.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-slate-500">No approved bills waiting to be paid. Bills appear here once they pass three-way matching.</td>
                  </tr>
                ) : (
                  batchPayments.map((p) => (
                    <tr key={p.id} className="text-slate-300">
                      <td className="p-3 font-semibold text-white">{p.payeeName}</td>
                      <td className="p-3">
                        <input value={p.sortCode} onChange={(e) => saveSupplierBank(p.payeeName, 'sortCode', e.target.value)} placeholder="12-34-56" className="w-24 px-2 py-1 bg-slate-950 border border-slate-800 rounded-lg font-mono focus:outline-hidden focus:border-emerald-500" />
                      </td>
                      <td className="p-3">
                        <input value={p.accountNumber} onChange={(e) => saveSupplierBank(p.payeeName, 'accountNumber', e.target.value)} placeholder="12345678" className="w-28 px-2 py-1 bg-slate-950 border border-slate-800 rounded-lg font-mono focus:outline-hidden focus:border-emerald-500" />
                      </td>
                      <td className="p-3">
                        <input value={p.reference} maxLength={18} onChange={(e) => setPaymentRefs((r) => ({ ...r, [p.id]: e.target.value }))} className="w-40 px-2 py-1 bg-slate-950 border border-slate-800 rounded-lg font-mono uppercase focus:outline-hidden focus:border-emerald-500" />
                      </td>
                      <td className="p-3 text-right font-mono font-bold text-white">£{p.amount.toLocaleString('en-GB', { minimumFractionDigits: 2 })}</td>
                    </tr>
                  ))
                )}
              </tbody>
              {payable.length > 0 && (
                <tfoot>
                  <tr className="border-t border-slate-800 text-slate-300">
                    <td colSpan={4} className="p-3 text-right text-slate-400">Batch total</td>
                    <td className="p-3 text-right font-mono font-bold text-emerald-400">£{payable.reduce((a, m) => a + m.billAmount, 0).toLocaleString('en-GB', { minimumFractionDigits: 2 })}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {batchProblems.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-500/5 border border-amber-500/20 text-[11px] text-amber-300 space-y-0.5">
              <p className="font-semibold">Fix these before exporting:</p>
              {batchProblems.map((p) => <p key={p}>{p}</p>)}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => handleExportBatch('std18')} disabled={!payable.length || batchProblems.length > 0} className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold">
              <Download className="w-3.5 h-3.5" /> Export Standard 18 file
            </button>
            <button type="button" onClick={() => handleExportBatch('csv')} disabled={!payable.length || batchProblems.length > 0} className="flex items-center gap-1.5 px-4 py-2 border border-slate-700 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-slate-200 rounded-xl text-xs font-bold">
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
            <span className="text-[11px] text-slate-500">Exported bills leave this list so they can’t be paid twice.</span>
          </div>

          {matches.some((m) => m.bacsBatchRef) && (
            <div className="space-y-1">
              <p className="text-[10px] uppercase font-bold text-slate-500">Exported batches</p>
              {[...new Set(matches.filter((m) => m.bacsBatchRef).map((m) => m.bacsBatchRef))].map((ref) => {
                const inBatch = matches.filter((m) => m.bacsBatchRef === ref);
                return (
                  <p key={ref} className="text-[11px] text-slate-400">
                    <span className="font-mono text-slate-200">{ref}</span> · {inBatch.length} bill{inBatch.length === 1 ? '' : 's'} · £{inBatch.reduce((a, m) => a + m.billAmount, 0).toLocaleString('en-GB', { minimumFractionDigits: 2 })} · {new Date(inBatch[0].bacsExportedAt).toLocaleString('en-GB')}
                  </p>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal: Register Fixed Asset */}
      {showAssetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <form onSubmit={handleCreateAsset} className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-white">Register Capitalized Fixed Asset</h3>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Asset Description</label>
              <input
                type="text"
                required
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
                placeholder="e.g. Dell PowerEdge Enterprise Rack Server"
                className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-hidden"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400 block mb-1">Category</label>
                <select
                  value={assetCategory}
                  onChange={(e) => setAssetCategory(e.target.value as any)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-hidden"
                >
                  <option value="Computers & IT">Computers & IT</option>
                  <option value="Equipment">Equipment</option>
                  <option value="Vehicles">Vehicles</option>
                  <option value="Fixtures & Fittings">Fixtures & Fittings</option>
                  <option value="Leasehold">Leasehold</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Cost Basis (£)</label>
                <input
                  type="number"
                  required
                  step="0.01"
                  value={assetCost}
                  onChange={(e) => setAssetCost(e.target.value)}
                  placeholder="e.g. 4500.00"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-hidden"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400 block mb-1">Useful Life (Years)</label>
                <input
                  type="number"
                  min="1"
                  max="50"
                  value={assetLife}
                  onChange={(e) => setAssetLife(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-hidden"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Salvage Value (£)</label>
                <input
                  type="number"
                  step="0.01"
                  value={assetSalvage}
                  onChange={(e) => setAssetSalvage(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-hidden"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAssetModal(false)}
                className="px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold shadow-lg shadow-emerald-600/20 transition"
              >
                Save to Register
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Three-Way Match Audit */}
      {showMatchModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <form onSubmit={handleCreateMatch} className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-white">Perform Three-Way Match Reconcile</h3>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Supplier Name</label>
              <input
                type="text"
                required
                value={matchSupplier}
                onChange={(e) => setMatchSupplier(e.target.value)}
                placeholder="e.g. British Telecom PLC"
                className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-hidden"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">PO Reference Code</label>
              <input
                type="text"
                required
                value={matchPoRef}
                onChange={(e) => setMatchPoRef(e.target.value)}
                placeholder="e.g. PO-8842"
                className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-hidden"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-xs text-slate-400 block mb-1">PO Total (£)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={matchPoAmt}
                  onChange={(e) => setMatchPoAmt(e.target.value)}
                  className="w-full px-2 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-hidden"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">GRN Val (£)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={matchGrnAmt}
                  onChange={(e) => setMatchGrnAmt(e.target.value)}
                  className="w-full px-2 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-hidden"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Bill Total (£)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={matchBillAmt}
                  onChange={(e) => setMatchBillAmt(e.target.value)}
                  className="w-full px-2 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-hidden"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowMatchModal(false)}
                className="px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold shadow-lg shadow-emerald-600/20 transition"
              >
                Execute Reconcile
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
