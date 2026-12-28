'use client';

import React, { useState } from 'react';
import { StageOverride, StageOverrides, saveStageOverrides } from '../lib/workspaceConfig';

interface BaseStage { key: string; label: string; desc: string; }

interface Props {
  baseStages: readonly BaseStage[];
  overrides: StageOverrides;
  onClose: () => void;
  onSaved: (o: StageOverrides) => void;
}

export default function WorkspaceConfigModal({ baseStages, overrides, onClose, onSaved }: Props) {
  const [draft, setDraft] = useState<StageOverrides>(() => ({ ...overrides }));
  const [saving, setSaving] = useState(false);

  const set = (key: string, field: 'label' | 'desc', val: string) => {
    setDraft((d) => ({ ...d, [key]: { ...d[key], [field]: val } }));
  };
  const resetKey = (key: string) => {
    setDraft((d) => {
      const n = { ...d };
      delete n[key];
      return n;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    const clean: StageOverrides = {};
    for (const [k, v] of Object.entries(draft)) {
      const o: StageOverride = {};
      if (v?.label && v.label.trim()) o.label = v.label.trim();
      if (v?.desc && v.desc.trim()) o.desc = v.desc.trim();
      if (Object.keys(o).length) clean[k] = o;
    }
    try {
      await saveStageOverrides(clean);
      onSaved(clean);
    } finally {
      setSaving(false);
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl p-5 max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-base font-bold text-white">Customise Pipeline Labels</h3>
          <button aria-label="Close" onClick={onClose} className="text-slate-400 hover:text-white text-sm">✕</button>
        </div>
        <p className="text-xs text-slate-500 mb-4">
          Rename your sales pipeline stages to match your business. Leave a field blank to use the
          default. The underlying workflow and automations are unchanged.
        </p>
        <div className="space-y-3">
          {baseStages.map((s) => (
            <div key={s.key} className="border border-slate-800 rounded-xl p-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10px] font-mono text-slate-500">{s.key}</span>
                {draft[s.key] && (
                  <button
                    onClick={() => resetKey(s.key)}
                    className="text-[10px] text-amber-400 hover:text-amber-300"
                  >
                    Reset to default
                  </button>
                )}
              </div>
              <input aria-label={`Name for the ${s.label} step`}
                type="text"
                value={draft[s.key]?.label ?? ''}
                placeholder={s.label}
                onChange={(e) => set(s.key, 'label', e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-600 focus:outline-hidden focus:border-amber-400"
              />
              <input aria-label={`Description of the ${s.label} step`}
                type="text"
                value={draft[s.key]?.desc ?? ''}
                placeholder={s.desc}
                onChange={(e) => set(s.key, 'desc', e.target.value)}
                className="w-full mt-1.5 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-300 placeholder-slate-600 focus:outline-hidden focus:border-amber-400"
              />
            </div>
          ))}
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
