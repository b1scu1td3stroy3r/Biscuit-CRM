'use client';

import React, { useState } from 'react';
import { 
  Upload, FileSpreadsheet, Users, UserCheck, CheckCircle2, 
  AlertCircle, Download, Database, ShieldCheck, ArrowRight, Loader2, Sparkles, RefreshCw
} from 'lucide-react';
import { dayHere, locale } from '../packages/storage/src/country';
import { db, Contact, EmployeeProfile } from '../packages/storage/src/db';
import { randomRef } from '../packages/storage/src/refs';
import { useOwnFields } from './OwnFields';
import { parseContactsCSV, parseStaffCSV } from '../packages/storage/src/importUtils';
import { importQuotes, importStaff, importSuppliers, parseQuotesCSV, parseSuppliersCSV, QuoteImport, SupplierRow } from '../packages/storage/src/importRecords';
import { quoteTotals } from '../packages/storage/src/quoting';
import { loadSharer, sharedTo } from '../packages/storage/src/leadSharingStore';
import { findSelf } from '../packages/storage/src/selfProfile';
import { homeSign } from '../packages/storage/src/homeCurrency';

type Track = 'contacts' | 'staff' | 'suppliers' | 'quotes';
const TEMPLATES: Record<'suppliers' | 'quotes', { file: string; csv: string }> = {
  suppliers: { file: 'biscuit_suppliers_template.csv', csv: `Supplier,Contact,Email,Phone,VAT Number,Payment Terms,Address,Status
"Example Supplies Ltd","Sam Example","orders@example-supplies.test","01632 960000","GB000000000","Net 30","1 Example Road, Anytown","Approved"` },
  quotes: { file: 'biscuit_quotes_template.csv', csv: `Quote Number,Customer,Customer Email,Status,Valid Until,Deposit %,Notes,Description,Quantity,Unit Price,Discount %,VAT,Unit Cost
"Q-0001","Example Enterprise Ltd","billing@example.test","Sent","31/01/2027","0","","Widget",10,100,5,"Standard",60
"Q-0001","Example Enterprise Ltd","billing@example.test","Sent","31/01/2027","0","","Installation",1,250,0,"Standard",` },
};

interface DataImportWizardProps {
  onImportComplete: () => void;
  currentUser: string;
}

export default function DataImportWizard({ onImportComplete, currentUser }: DataImportWizardProps) {
  const downloadCSVTemplate = (type: 'contacts' | 'inventory' | 'ledger') => {
    let headers = "";
    let fname = "";
    if (type === 'contacts') {
      headers = "First Name,Company Name,Email Address,Phone Number,Deal Stage,Deal Value,Owner\nContact First Name,Trading Entity Ltd,contact@example.test,02079460000,Lead,5000,Account Executive\n";
      fname = "biscuit_crm_contacts_template.csv";
    } else if (type === 'inventory') {
      headers = "SKU,Item Name,Category,OnHand,Reserved,Available,UnitCost,BinLocation\nSKU-001,Premium Widget,Hardware,100,10,90,12.50,A-01\n";
      fname = "biscuit_crm_inventory_template.csv";
    } else {
      headers = "Transaction Date,Description,Debit,Credit,AccountCode,Reference\n2026-11-01,Supplier Payment,0.00,1200.00,2100,INV-9901\n";
      fname = "biscuit_crm_ledger_template.csv";
    }
    const blob = new Blob([headers], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fname;
    a.click();
    URL.revokeObjectURL(url);
  };

  const [activeTrack, setActiveTrack] = useState<Track>('contacts');
  const own = useOwnFields('customer') ?? [];
  const [parsedSuppliers, setParsedSuppliers] = useState<SupplierRow[]>([]);
  const [parsedQuotes, setParsedQuotes] = useState<QuoteImport[]>([]);
  const [fileContent, setFileContent] = useState<string>('');
  const [fileName, setFileName] = useState<string>('');
  const [parsedContacts, setParsedContacts] = useState<Partial<Contact>[]>([]);
  const [parsedStaff, setParsedStaff] = useState<Partial<EmployeeProfile>[]>([]);
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [importSummary, setImportSummary] = useState<string | null>(null);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    setImportSummary(null);
    setParseErrors([]);

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      setFileContent(text);

      if (activeTrack === 'contacts') {
        const res = parseContactsCSV(text, own);
        setParsedContacts(res.valid);
        setParseErrors(res.errors);
      } else if (activeTrack === 'suppliers') {
        const res = parseSuppliersCSV(text);
        setParsedSuppliers(res.valid);
        setParseErrors(res.errors);
      } else if (activeTrack === 'quotes') {
        const res = parseQuotesCSV(text);
        setParsedQuotes(res.valid);
        setParseErrors(res.errors);
      } else {
        const res = parseStaffCSV(text);
        setParsedStaff(res.valid);
        setParseErrors(res.errors);
      }
    };
    reader.readAsText(file);
  };

  const handleDownloadTemplate = () => {
    if (activeTrack === 'suppliers' || activeTrack === 'quotes') {
      const t = TEMPLATES[activeTrack];
      const url = URL.createObjectURL(new Blob([t.csv], { type: 'text/csv;charset=utf-8;' }));
      const a = document.createElement('a'); a.href = url; a.download = t.file; a.click();
      return;
    }
    if (activeTrack === 'contacts') {
      const sampleCSV = 
`Contact Name,Company,Email,Phone,Pipeline Stage,CRN,Deal Value,Account Manager,Billing Address
"Jane Doe","Example Enterprise Ltd","billing@example.test","+44 20 7946 0111","Executive","10000001","0","${currentUser}","1 Business Way, Anytown"
"Primary Contact","Client Enterprise","contact@client.example.test","+44 20 7946 0222","Lead","87654321","3200","${currentUser}","42 Example Lane, Anytown"
"Operations Team","Client Corporation","ops@clientcorp.example.test","+44 161 496 0333","Operations","","0","${currentUser}","2 Example Plaza, Anytown"`;
      
      const blob = new Blob([sampleCSV], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'biscuit_crm_customers_leads_template.csv';
      a.click();
    } else {
      const sampleCSV = 
`Full Name,Job Title,Department,Position,Email,Manager
"Jo Director","Managing Director","MD","Director","jo@example.com",""
"Liam Hughes","Operations Manager","Operations","Manager","liam@example.com","Jo Director"
"Priya Shah","Warehouse Team Leader","Operations","Team Leader","priya@example.com","Liam Hughes"
"Alex Smith","Warehouse Operative","Operations","Staff","alex@example.com","Priya Shah"`;

      const blob = new Blob([sampleCSV], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'biscuit_crm_staff_roster_template.csv';
      a.click();
    }
  };

  const handleCommitImport = async () => {
    setIsProcessing(true);
    const now = new Date().toISOString();

    try {
      if (activeTrack === 'contacts') {
        let importedCount = 0;
        const [existingContacts, roster] = await Promise.all([db.contacts.toArray(), db.employees.toArray()]);
        const seen = new Set(existingContacts.map((c) => `${(c.company || '').toLowerCase()}|${(c.email || '').toLowerCase()}`));
        let duplicates = 0;
        let shared = 0;
        const share = await loadSharer(existingContacts);

        for (let i = 0; i < parsedContacts.length; i++) {
          const item = parsedContacts[i];
          const dupKey = `${(item.company || '').toLowerCase()}|${(item.email || '').toLowerCase()}`;
          if (seen.has(dupKey)) { duplicates++; continue; }
          seen.add(dupKey);
          const accNumber = randomRef('ACC');
          // The account manager becomes the account owner (they get XP when its invoices are paid).
          const owner = item.accountManager ? findSelf(roster, item.accountManager) : undefined;

          const given = item.accountManager ? null : share?.({ billingAddress: item.billingAddress || '', stage: item.stage || 'Lead', dealValue: item.dealValue });
          if (given) shared++;

          const contactPayload: Contact = {
            accountNumber: accNumber,
            name: item.name || 'Unnamed Client',
            company: item.company || '',
            crn: item.crn || '',
            email: item.email || '',
            phone: item.phone || '',
            stage: item.stage || 'Lead',
            dealValue: item.dealValue || 0,
            accountManager: item.accountManager || currentUser,
            ownerId: owner?.id,
            ...(given ? sharedTo(given) : {}),
            ...(item.customFields ? { customFields: item.customFields } : {}),
            billingAddress: item.billingAddress || '',
            shippingAddress: '',
            internalNotes: `[MIGRATION ${dayHere(now)}]: Imported via Biscuit CRM CSV Onboarding Wizard.`,
            synced: false,
            updatedAt: now,
          };

          const id = await db.contacts.add(contactPayload);

          await db.outbox.add({
            type: 'INSERT',
            table: 'contacts',
            payload: { ...contactPayload, id },
            timestamp: Date.now(),
          });

          importedCount++;
        }

        setImportSummary(`Imported ${importedCount} customers.${duplicates ? ` ${duplicates} already there, skipped.` : ''}${shared ? ` ${shared} given to whoever your rules say.` : ''}`);
        setParsedContacts([]);
      } else if (activeTrack === 'suppliers') {
        const r = await importSuppliers(parsedSuppliers);
        setImportSummary(`Imported ${r.added} suppliers.${r.skipped.length ? ` Already there, skipped: ${r.skipped.join(', ')}.` : ''}`);
        setParsedSuppliers([]);
      } else if (activeTrack === 'quotes') {
        const me = findSelf(await db.employees.toArray(), currentUser);
        const r = await importQuotes(parsedQuotes, { id: me?.id, name: me?.name || currentUser });
        setImportSummary(`Imported ${r.added} quotes.${r.skipped.length ? ` Already there, skipped: ${r.skipped.join(', ')}.` : ''}${r.unmatched.length ? ` No matching customer (import customers first, or check the spelling): ${r.unmatched.join(', ')}.` : ''}`);
        setParsedQuotes([]);
      } else {
        const r = await importStaff(parsedStaff as any);
        setImportSummary(`Added ${r.added} staff, ${r.managersLinked} linked to their manager.${r.skipped.length ? ` Already on the roster, skipped: ${r.skipped.join(', ')}.` : ''}${r.managersMissing.length ? ` Manager not found: ${r.managersMissing.join('; ')}.` : ''}`);
        setParsedStaff([]);
      }

      setFileName('');
      setFileContent('');
      onImportComplete();
    } catch (err: any) {
      alert(`Import failed: ${err.message || err}`);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <section className="space-y-6 mb-8">
      {/* Top Banner */}
      <div className="p-6 rounded-2xl bg-linear-to-b from-slate-900 to-slate-950 border border-slate-800 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
              <Upload className="w-5 h-5" />
            </span>
            <h2 className="font-bold text-slate-100 text-base">Import your data</h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Migrate from HubSpot, Salesforce, Pipedrive, or Excel. Files are read in your browser and never uploaded to a Biscuit CRM server.
          </p>
        </div>

        <button
          onClick={handleDownloadTemplate}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition"
        >
          <Download className="w-3.5 h-3.5 text-amber-400" /> Download Blank Template CSV Template
        </button>
      </div>

      {/* Migration Track Selector */}
      <div className="flex bg-slate-900 border border-slate-800 rounded-xl p-1 gap-1">
        <button aria-pressed={activeTrack === 'contacts'}
          onClick={() => {
            setActiveTrack('contacts');
            setParsedContacts([]);
            setParsedStaff([]);
            setFileName('');
          }}
          className={`flex-1 py-2 text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition ${
            activeTrack === 'contacts' ? 'bg-amber-500 text-slate-950 font-bold shadow-sm' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" /> 1. Upload Customers & Leads (Pipeline Data)
        </button>
        <button aria-pressed={activeTrack === 'staff'}
          onClick={() => {
            setActiveTrack('staff');
            setParsedContacts([]);
            setParsedStaff([]);
            setFileName('');
          }}
          className={`flex-1 py-2 text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition ${
            activeTrack === 'staff' ? 'bg-amber-500 text-slate-950 font-bold shadow-sm' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Users className="w-4 h-4" /> 2. Upload Staff Roster & Hierarchy (Org Structure)
        </button>
        {(['suppliers', 'quotes'] as const).map((t, k) => (
          <button aria-pressed={activeTrack === t} key={t} onClick={() => { setActiveTrack(t); setParsedContacts([]); setParsedStaff([]); setParsedSuppliers([]); setParsedQuotes([]); setFileName(''); setParseErrors([]); }}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition ${activeTrack === t ? 'bg-amber-500 text-slate-950 font-bold shadow-sm' : 'text-slate-400 hover:text-slate-200'}`}>
            <FileSpreadsheet className="w-4 h-4" /> {k + 3}. {t === 'suppliers' ? 'Suppliers' : 'Quotes (import customers first)'}
          </button>
        ))}
      </div>

      {/* Drag & Drop File Upload Area */}
      <div className="p-8 border-2 border-dashed border-slate-800 hover:border-amber-500/60 rounded-2xl bg-slate-900/40 text-center transition flex flex-col items-center justify-center space-y-3">
        <div className="p-4 rounded-full bg-slate-950 border border-slate-800 text-amber-400">
          <Upload className="w-6 h-6" />
        </div>
        <div>
          <h4 className="font-semibold text-slate-200 text-sm">
            {fileName ? `Loaded: ${fileName}` : `Choose your ${({ contacts: 'customers', staff: 'staff', suppliers: 'suppliers', quotes: 'quotes' } as const)[activeTrack]} CSV`}
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">UTF-8 Encoded CSV or export file from any external CRM</p>
        </div>

        <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition shadow-sm">
          <span>Select CSV File</span>
          <input type="file" accept=".csv" onChange={handleFileUpload} className="hidden" />
        </label>
      </div>

      {/* Import Result Notification */}
      {importSummary && (
        <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2 font-mono">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{importSummary}</span>
        </div>
      )}

      {/* Parser Warnings / Errors */}
      {parseErrors.length > 0 && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 space-y-1">
          <div className="font-bold flex items-center gap-1.5"><AlertCircle className="w-4 h-4" /> Parser Warnings ({parseErrors.length})</div>
          <ul className="list-disc pl-5 font-mono text-[11px] space-y-0.5 max-h-24 overflow-y-auto">
            {parseErrors.map((err, idx) => (
              <li key={idx}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Preview Table: Customers */}
      {activeTrack === 'contacts' && parsedContacts.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden shadow-xs space-y-4 p-5">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-bold text-slate-100 text-sm">Preview: {parsedContacts.length} Customer Records Detected</h4>
              <p className="text-xs text-slate-400 mt-0.5">Check they look right before you save them.{own.length > 0 && (() => { const found = own.filter((f) => parsedContacts.some((c) => c.customFields?.[f.id] !== undefined)); return found.length ? ` Your own fields found: ${found.map((f) => f.label).join(', ')}.` : ''; })()}</p>
            </div>
            <button
              onClick={handleCommitImport}
              disabled={isProcessing}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition shadow-sm"
            >
              {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              Commit & Ingest {parsedContacts.length} Accounts
            </button>
          </div>

          <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-800">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-2">Customer</th>
                  <th className="px-4 py-2">Company</th>
                  <th className="px-4 py-2">Email</th>
                  <th className="px-4 py-2">Phone</th>
                  <th className="px-4 py-2">Stage</th>
                  <th className="px-4 py-2">CRN</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {parsedContacts.slice(0, 20).map((c, i) => (
                  <tr key={i} className="hover:bg-slate-800/20">
                    <td className="px-4 py-2 font-semibold text-slate-100">{c.name}</td>
                    <td className="px-4 py-2">{c.company || '—'}</td>
                    <td className="px-4 py-2 text-slate-400">{c.email}</td>
                    <td className="px-4 py-2 font-mono text-sky-400">{c.phone || '—'}</td>
                    <td className="px-4 py-2">
                      <span className="px-2 py-0.5 rounded-sm text-[10px] bg-slate-800 text-amber-300 border border-slate-700">
                        {c.stage}
                      </span>
                    </td>
                    <td className="px-4 py-2 font-mono text-slate-400">{c.crn || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {parsedContacts.length > 20 && (
            <p className="text-[11px] text-slate-500 text-center font-mono">+ {parsedContacts.length - 20} more rows ready for batch import</p>
          )}
        </div>
      )}

      {/* Preview Table: Staff Roster */}
      {activeTrack === 'staff' && parsedStaff.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden shadow-xs space-y-4 p-5">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-bold text-slate-100 text-sm">Preview: {parsedStaff.length} Staff Profiles Detected</h4>
              <p className="text-xs text-slate-400 mt-0.5">Staff calibrate automatically on the 10-level ladder; Leaders on the 5-level ladder</p>
            </div>
            <button
              onClick={handleCommitImport}
              disabled={isProcessing}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition shadow-sm"
            >
              {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              Enroll {parsedStaff.length} Team Members
            </button>
          </div>

          <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-800">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-2">Staff Member</th>
                  <th className="px-4 py-2">Job Title</th>
                  <th className="px-4 py-2">Department</th>
                  <th className="px-4 py-2">Position</th>
                  <th className="px-4 py-2">Email and manager</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {parsedStaff.map((s, i) => (
                  <tr key={i} className="hover:bg-slate-800/20">
                    <td className="px-4 py-2 font-semibold text-slate-100">{s.name}</td>
                    <td className="px-4 py-2 text-slate-300">{s.role}</td>
                    <td className="px-4 py-2 font-medium text-indigo-400">{s.department}</td>
                    <td className="px-4 py-2">
                      <span className="px-2 py-0.5 rounded-sm text-[10px] bg-slate-800 text-slate-300 border border-slate-700">
                        {s.tier}
                      </span>
                    </td>
                    <td className="px-4 py-2 font-mono text-amber-400 font-bold">
                      {s.email || ''}{(s as any).managerName ? ` · reports to ${(s as any).managerName}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {(activeTrack === 'suppliers' && parsedSuppliers.length > 0) || (activeTrack === 'quotes' && parsedQuotes.length > 0) ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-slate-100 text-sm">Preview: {activeTrack === 'suppliers' ? `${parsedSuppliers.length} suppliers` : `${parsedQuotes.length} quotes (${parsedQuotes.reduce((n, q) => n + q.lines.length, 0)} lines)`}</h4>
            <button onClick={handleCommitImport} disabled={isProcessing} className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs">
              {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} Import
            </button>
          </div>
          <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-800">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400">
                {activeTrack === 'suppliers'
                  ? <tr><th className="px-4 py-2">Supplier</th><th className="px-4 py-2">Contact</th><th className="px-4 py-2">Email</th><th className="px-4 py-2">Terms</th><th className="px-4 py-2">Status</th></tr>
                  : <tr><th className="px-4 py-2">Quote</th><th className="px-4 py-2">Customer</th><th className="px-4 py-2">Lines</th><th className="px-4 py-2">Total</th><th className="px-4 py-2">Status</th></tr>}
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {activeTrack === 'suppliers'
                  ? parsedSuppliers.map((v, i) => <tr key={i}><td className="px-4 py-2 text-slate-100">{v.name}</td><td className="px-4 py-2">{v.contact}</td><td className="px-4 py-2">{v.email}</td><td className="px-4 py-2">{v.paymentTerms}</td><td className="px-4 py-2">{v.status}</td></tr>)
                  : parsedQuotes.map((q, i) => <tr key={i}><td className="px-4 py-2 text-slate-100">{q.number}</td><td className="px-4 py-2">{q.customer}</td><td className="px-4 py-2">{q.lines.length}</td><td className="px-4 py-2">{homeSign()}{quoteTotals({ lines: q.lines, depositPct: q.depositPct }).total.toLocaleString(locale(), { minimumFractionDigits: 2 })}</td><td className="px-4 py-2">{q.status}</td></tr>)}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}
