'use client';

import React, { useState } from 'react';
import { SHAREABLE_TABS, DepartmentExtraTabs, saveDepartmentExtraTabs } from '../lib/departmentConfig';

const TAB_LABELS: Record<string, string> = {
  kanban: 'Sales Pipeline',
  table: 'Accounts Table',
  gantt: 'Project Timeline',
  templates: 'Quick actions',
  hub: 'Employee Hub',
  telephony: 'Telephony',
  mailchimp: 'Marketing',
  procurement: 'Procurement',
  'customer-services': 'Customer Service',
  operations: 'Operations',
  jobs: 'Jobs',
  making: 'Making',
  quality: 'Quality',
  warehouse: 'Warehouse',
};

interface DeptInfo { role: string; label: string; defaultTabs: string[]; }

interface Props {
  departments: DeptInfo[];
  extras: DepartmentExtraTabs;
  onClose: () => void;
  onSaved: (e: DepartmentExtraTabs) => void;
}

export default function DepartmentToolsModal({ departments, extras, onClose, onSaved }: Props) {
  const [draft, setDraft] = useState<DepartmentExtraTabs>(() => JSON.parse(JSON.stringify(extras || {})));
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState(departments[0]?.role || '');

  const dept = departments.find((d) => d.role === selected);
  const defaults = new Set(dept?.defaultTabs || []);
  const granted = new Set(draft[selected] || []);

  const toggle = (tab: string) => {
    setDraft((d) => {
      const cur = new Set(d[selected] || []);
      if (cur.has(tab)) cur.delete(tab);
      else cur.add(tab);
      return { ...d, [selected]: Array.from(cur) };
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveDepartmentExtraTabs(draft);
      onSaved(draft);
    } finally {
      setSaving(false);
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl p-5 max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-base font-bold text-white">Department Tool Access</h3>
          <button aria-label="Close" onClick={onClose} className="text-slate-400 hover:text-white text-sm">✕</button>
        </div>
        <p className="text-xs text-slate-500 mb-4">
          Grant extra operational tools to a department. Sensitive surfaces (finance, user roster,
          management, IT admin, data import) can&apos;t be shared here — they stay governed by role
          permissions.
        </p>
        <div className="flex gap-4">
          <div className="w-40 shrink-0 space-y-1">
            {departments.map((d) => (
              <button aria-pressed={selected === d.role}
                key={d.role}
                onClick={() => setSelected(d.role)}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs transition ${
                  selected === d.role
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                {d.role}
              </button>
            ))}
          </div>
          <div className="flex-1 space-y-1.5">
            {SHAREABLE_TABS.map((tab) => {
              const isDefault = defaults.has(tab);
              const isOn = isDefault || granted.has(tab);
              return (
                <label
                  key={tab}
                  className="flex items-center justify-between px-3 py-2 rounded-lg border border-slate-800"
                >
                  <span className="text-xs text-slate-200">{TAB_LABELS[tab] || tab}</span>
                  {isDefault ? (
                    <span className="text-[10px] text-slate-500">default</span>
                  ) : (
                    <input
                      type="checkbox"
                      checked={isOn}
                      onChange={() => toggle(tab)}
                      className="rounded-sm border-slate-700 text-amber-500 focus:ring-0"
                    />
                  )}
                </label>
              );
            })}
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white">
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
