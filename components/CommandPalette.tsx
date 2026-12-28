'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { CheckSquare, FileText, MessagesSquare, Search, Building2, Calendar, BookOpen, LayoutGrid, Plus, ArrowRight } from 'lucide-react';
import { liveQuery } from 'dexie';
import { db } from '../packages/storage/src/db';
import { cleanDoc } from '../packages/storage/src/documents';
import { Everything, findAll, Found } from '../packages/storage/src/findAll';
import { cleanPage } from '../packages/storage/src/handbook';
import { LinkKind, LINK_NAME } from '../packages/storage/src/messages';
import { useRecordRows } from './useChat';
import { useChat } from './useChat';

const NONE: LinkKind[] = [];
const ICONS: Record<Found['type'], any> = { record: Building2, task: CheckSquare, page: BookOpen, file: FileText, chatDoc: FileText, message: MessagesSquare };

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectView: (view: 'kanban' | 'table' | 'gantt' | 'templates') => void;
  onOpenNewContact: () => void;
  onOpenNewMilestone: () => void;
  onOpenNewTemplate: () => void;
  /** The kinds of record this person has a screen for. */
  kinds: LinkKind[];
  money: boolean;
  onOpenFound: (f: Found) => void;
}

export default function CommandPalette({
  isOpen,
  onClose,
  kinds,
  money,
  onSelectView,
  onOpenNewContact,
  onOpenNewMilestone,
  onOpenNewTemplate,
  onOpenFound,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const chat = useChat();
  const rows = useRecordRows(isOpen ? kinds : NONE);
  const [rest, setRest] = useState<Pick<Everything, 'tasks' | 'pages' | 'files'>>({ tasks: [], pages: [], files: [] });
  useEffect(() => {
    if (!isOpen) return;
    const s = liveQuery(async () => {
      const [tasks, pages, docs] = await Promise.all([db.tasks.toArray(), db.handbook.toArray(), db.documents.toArray()]);
      return { tasks, pages: pages.flatMap((p) => { const x = cleanPage(p); return x?.publishedAt ? [{ id: x.id, title: x.title, text: x.body }] : []; }), files: docs.flatMap((d) => { const x = cleanDoc(d); return x ? [{ id: x.id, title: x.title, about: [x.folder, x.aboutName, ...x.files.slice(0, 1).map((f) => f.name)].filter(Boolean).join(', ') }] : []; }) };
    }).subscribe({ next: setRest, error: () => {} });
    return () => s.unsubscribe();
  }, [isOpen]);
  const found = useMemo(() => (isOpen && query.trim().length > 1 ? findAll(query, { ...rest, rows, money, messages: chat?.messages ?? [], rooms: chat?.rooms ?? [], chatDocs: (chat?.docs ?? []).map((d) => ({ id: d.id, room: d.room, title: d.title, text: chat!.parts.filter((p) => p.docId === d.id).map((p) => p.text).join(' ') })) }) : []), [isOpen, query, rest, rows, money, chat]);

  // Reset query and selection whenever opened
  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
    }
  }, [isOpen]);

  const allActions = useMemo(() => {
    const list: Array<{
      id: string;
      label: string;
      sublabel?: string;
      icon: any;
      category: string;
      action: () => void;
    }> = [];

    found.forEach((f) => list.push({ id: `${f.type}-${f.type === 'record' ? `${f.kind}${f.row.id}` : f.type === 'message' ? `${f.message.room}${f.message.id}` : f.id}`, label: f.name, sublabel: f.about, icon: ICONS[f.type], category: f.type === 'record' ? LINK_NAME[f.kind] : f.type, action: () => onOpenFound(f) }));

    // 2. Action Shortcuts
    const actions = [
      {
        id: 'act-lead',
        label: 'Create New Lead & CRN Intake',
        category: 'Quick Actions',
        icon: Plus,
        action: onOpenNewContact,
      },
      {
        id: 'act-milestone',
        label: 'Schedule Calendar Project Milestone',
        category: 'Quick Actions',
        icon: Calendar,
        action: onOpenNewMilestone,
      },
      {
        id: 'act-template',
        label: 'Write a quick action',
        category: 'Quick Actions',
        icon: BookOpen,
        action: onOpenNewTemplate,
      },
      {
        id: 'nav-kanban',
        label: 'Jump to Pipeline Board',
        category: 'Switch Views',
        icon: LayoutGrid,
        action: () => onSelectView('kanban'),
      },
      {
        id: 'nav-gantt',
        label: 'Jump to Gantt & Milestones',
        category: 'Switch Views',
        icon: Calendar,
        action: () => onSelectView('gantt'),
      },
      {
        id: 'nav-templates',
        label: 'Jump to Quick actions',
        category: 'Switch Views',
        icon: BookOpen,
        action: () => onSelectView('templates'),
      },
    ];

    if (!query.trim()) {
      list.push(...actions);
    } else {
      const q = query.toLowerCase();
      const matched = actions.filter((a) => a.label.toLowerCase().includes(q));
      list.push(...matched);
    }

    return list;
  }, [found, query, onOpenFound, onOpenNewContact, onOpenNewMilestone, onOpenNewTemplate, onSelectView]);

  // Keyboard navigation: Arrows, Enter, Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1 < allActions.length ? prev + 1 : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : allActions.length - 1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (allActions[selectedIndex]) {
          allActions[selectedIndex].action();
          onClose();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, allActions, selectedIndex, onClose]);

  if (!isOpen) return null;

  return (
    <div 
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-start justify-center pt-24 px-4"
      onClick={onClose}
    >
      <div 
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center px-4 border-b border-slate-800">
          <Search className="w-4 h-4 text-slate-400 mr-2 shrink-0" />
          <input aria-label="Search everything"
            type="text"
            placeholder="Search everything: customers, invoices, jobs, messages, documents"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            className="w-full bg-transparent py-3.5 text-sm text-slate-100 focus:outline-hidden placeholder:text-slate-500"
            autoFocus
          />
          <kbd className="hidden sm:inline-block text-[10px] bg-slate-800 text-slate-400 px-2 py-0.5 rounded-sm border border-slate-700">ESC</kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          {allActions.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Nothing matches. It only looks through screens you can open.
            </div>
          ) : (
            allActions.map((item, index) => {
              const Icon = item.icon;
              const isSelected = index === selectedIndex;

              return (
                <div
                  key={item.id}
                  onClick={() => {
                    item.action();
                    onClose();
                  }}
                  onMouseEnter={() => setSelectedIndex(index)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs cursor-pointer transition ${
                    isSelected ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${isSelected ? 'text-slate-950' : 'text-amber-400'}`} />
                    <div className="truncate">
                      <span>{item.label}</span>
                      {item.sublabel && (
                        <span className={`ml-2 text-[11px] font-normal ${isSelected ? 'text-slate-900' : 'text-slate-400'}`}>
                          {item.sublabel}
                        </span>
                      )}
                    </div>
                  </div>
                  {isSelected && <ArrowRight className="w-3.5 h-3.5 shrink-0 text-slate-950 ml-2" />}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
