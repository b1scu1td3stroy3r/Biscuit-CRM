'use client';

// Sync settings. Team sync (through the business's own Google Drive or
// SharePoint) is the only sync Biscuit runs. An earlier device-to-device
// (WebRTC) section here was not connected to anything and has been removed.

import React from 'react';
import { RefreshCw, X } from 'lucide-react';
import TeamSyncPanel from './TeamSyncPanel';

interface SyncDiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function SyncDiagnosticsModal({ isOpen, onClose }: SyncDiagnosticsModalProps) {
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs font-sans">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-emerald-500/10 text-emerald-400 rounded-lg border border-emerald-500/20">
              <RefreshCw className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-white">Sync settings</h2>
              <p className="text-[11px] text-slate-400">Share records with your team through your own Google Drive or SharePoint</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-200" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <TeamSyncPanel />

        <div className="flex justify-end pt-2 border-t border-slate-800">
          <button type="button" onClick={onClose} className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold transition">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
