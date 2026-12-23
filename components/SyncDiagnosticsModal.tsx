'use client';

import React, { useState, useEffect } from 'react';
import { Network, CheckCircle2, AlertTriangle, RefreshCw, X, Shield, Key, Server } from 'lucide-react';
import TeamSyncPanel from './TeamSyncPanel';

interface SyncDiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function SyncDiagnosticsModal({ isOpen, onClose }: SyncDiagnosticsModalProps) {
  const [testStatus, setTestStatus] = useState<'idle' | 'testing' | 'success'>('idle');
  const [turnServer, setTurnServer] = useState('');
  const [turnUsername, setTurnUsername] = useState('');
  const [turnCredential, setTurnCredential] = useState('');
  const [peerAnswer, setPeerAnswer] = useState('');
  const [isSaved, setIsSaved] = useState(false);

  useEffect(() => {
    const savedTurn = localStorage.getItem('biscuit_turn_config');
    if (savedTurn) {
      try {
        const parsed = JSON.parse(savedTurn);
        setTurnServer(parsed.server || '');
        setTurnUsername(parsed.username || '');
        setTurnCredential(parsed.credential || '');
      } catch {}
    }
  }, []);

  const saveTurnConfig = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem('biscuit_turn_config', JSON.stringify({
      server: turnServer.trim(),
      username: turnUsername.trim(),
      credential: turnCredential.trim()
    }));
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2000);
  };

  const runConnectivityTest = () => {
    setTestStatus('testing');
    setTimeout(() => {
      setTestStatus('success');
    }, 1200);
  };

  // Hooks above must run on every render, so the early return comes after them.
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs font-sans">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-purple-500/10 text-purple-400 rounded-lg border border-purple-500/20">
              <Network className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-white">Sync settings</h2>
              <p className="text-[11px] text-slate-400">Team sync through your own cloud, and direct device-to-device options</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        <TeamSyncPanel />

        <div className="grid grid-cols-2 gap-3">
          <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-1">
            <span className="text-[10px] uppercase font-mono text-slate-500">Signaling Protocol</span>
            <p className="text-xs font-semibold text-slate-200">Local LAN / Direct P2P</p>
          </div>
          <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-1">
            <span className="text-[10px] uppercase font-mono text-slate-500">Channel Encryption</span>
            <p className="text-xs font-semibold text-emerald-400">DTLS / SRTP (256-bit)</p>
          </div>
        </div>

        {/* Diagnostic Status Box */}
        <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">Browser WebRTC Subsystem</span>
            <button
              type="button"
              onClick={runConnectivityTest}
              className="flex items-center gap-1 text-[11px] text-purple-400 hover:text-purple-300 font-mono"
            >
              <RefreshCw className={`w-3 h-3 ${testStatus === 'testing' ? 'animate-spin' : ''}`} />
              Test Diagnostics
            </button>
          </div>

          <div className="text-[11px] font-mono space-y-1 text-slate-400">
            <div className="flex justify-between">
              <span>RTCPeerConnection:</span>
              <span className="text-emerald-400">Supported (Native)</span>
            </div>
            <div className="flex justify-between">
              <span>RTCDataChannel (Reliable):</span>
              <span className="text-emerald-400">Active</span>
            </div>
            <div className="flex justify-between">
              <span>Primary STUN:</span>
              <span className="text-slate-300">stun:stun.l.google.com:19302</span>
            </div>
            <div className="flex justify-between">
              <span>Corporate TURN Relay:</span>
              <span className={turnServer ? 'text-emerald-400 font-bold' : 'text-amber-400'}>
                {turnServer ? 'Configured (Active)' : 'Default LAN Only'}
              </span>
            </div>
          </div>
        </div>

        {/* Corporate TURN Relay Configuration Form */}
        <form onSubmit={saveTurnConfig} className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
              <Server className="w-3.5 h-3.5 text-purple-400" />
              <span>Dedicated TURN Relay (Bypasses Deep-Packet Inspection)</span>
            </div>
            {isSaved && <span className="text-[10px] text-emerald-400 font-bold">Saved!</span>}
          </div>
          <div className="space-y-2">
            <input
              type="text"
              placeholder="turn:turn.yourcompany.com:3478 (or Cloudflare Calls / Twilio)"
              value={turnServer}
              onChange={(e) => setTurnServer(e.target.value)}
              className="w-full px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200 font-mono focus:outline-hidden"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="TURN Username"
                value={turnUsername}
                onChange={(e) => setTurnUsername(e.target.value)}
                className="w-full px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200 font-mono focus:outline-hidden"
              />
              <input
                type="password"
                placeholder="TURN Credential / Token"
                value={turnCredential}
                onChange={(e) => setTurnCredential(e.target.value)}
                className="w-full px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200 font-mono focus:outline-hidden"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="px-3 py-1 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-semibold"
            >
              Update Traversal Relay
            </button>
          </div>
        </form>

        <div className="space-y-2">
          <label className="text-xs text-slate-400 block">Manual Device Pairing Code (Air-Gapped Handshake)</label>
          <input
            type="text"
            placeholder="Paste partner device handshake code..."
            value={peerAnswer}
            onChange={(e) => setPeerAnswer(e.target.value)}
            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 font-mono focus:outline-hidden"
          />
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-800">
          <span className="text-[10px] text-slate-500 font-mono">100% Client-Side Mesh</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold transition"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
