'use client';

// A free-form whiteboard: sticky notes, boxes, circles, text, connectors that
// follow what they join, and freehand drawing. Drag to move, drag the corner to
// resize, double-click to type, scroll or use the buttons to zoom, Hand (or
// hold Space) to pan. Boards belong to a team, a department, the whole
// company, or just you. Saves as you go; never overwrites a colleague's newer save.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Circle, Copy, Hand, Maximize2, MousePointer2, Pencil, Plus, Redo2, Square, StickyNote, Trash2, Type, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { Board, BoardItem, bounds, bringToFront, COLORS, deleteItems, duplicate, inRect, ItemType, makeItem, moveItems, resizeItem, routeConnectors, scopeLabel } from '../packages/storage/src/whiteboard';
import { createBoard, deleteBoard, listBoards, migrateStickyNotes, saveBoard } from '../packages/storage/src/boardStore';
import { rank } from '../packages/storage/src/progression';

type Tool = 'select' | 'hand' | ItemType;
type Drag =
  | { kind: 'move'; start: { x: number; y: number }; ids: string[]; before: BoardItem[] }
  | { kind: 'resize'; id: string; start: { x: number; y: number }; w: number; h: number; before: BoardItem[] }
  | { kind: 'marquee'; start: { x: number; y: number }; now: { x: number; y: number } }
  | { kind: 'pan'; start: { x: number; y: number }; view: { x: number; y: number } }
  | { kind: 'arrow'; from?: string; start: { x: number; y: number }; now: { x: number; y: number } }
  | { kind: 'pen'; points: number[] }
  | { kind: 'shape'; type: ItemType; start: { x: number; y: number }; now: { x: number; y: number } };

const TOOLS: { id: Tool; label: string; icon: React.ReactNode; key: string }[] = [
  { id: 'select', label: 'Select (V)', icon: <MousePointer2 className="w-4 h-4" />, key: 'v' },
  { id: 'hand', label: 'Pan (H, or hold Space)', icon: <Hand className="w-4 h-4" />, key: 'h' },
  { id: 'sticky', label: 'Sticky note (N)', icon: <StickyNote className="w-4 h-4" />, key: 'n' },
  { id: 'rect', label: 'Box (R)', icon: <Square className="w-4 h-4" />, key: 'r' },
  { id: 'ellipse', label: 'Circle (O)', icon: <Circle className="w-4 h-4" />, key: 'o' },
  { id: 'text', label: 'Text (T)', icon: <Type className="w-4 h-4" />, key: 't' },
  { id: 'arrow', label: 'Connector (A): drag from one item to another', icon: <ArrowUpRight className="w-4 h-4" />, key: 'a' },
  { id: 'pen', label: 'Draw (P)', icon: <Pencil className="w-4 h-4" />, key: 'p' },
];

export default function WhiteboardCanvas({ me }: { me: EmployeeProfile }) {
  const [boards, setBoards] = useState<Board[]>([]);
  const [board, setBoard] = useState<Board | null>(null);
  const [items, setItems] = useState<BoardItem[]>([]);
  const [sel, setSel] = useState<string[]>([]);
  const [tool, setTool] = useState<Tool>('select');
  const [view, setView] = useState({ x: 0, y: 0, z: 1 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [color, setColor] = useState(COLORS[0]);
  const [status, setStatus] = useState<string>('');
  const [people, setPeople] = useState<EmployeeProfile[]>([]);
  const [newBoard, setNewBoard] = useState<{ name: string; scope: string } | null>(null);
  const [space, setSpace] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const base = useRef<string>('');
  const undo = useRef<BoardItem[][]>([]);
  const redo = useRef<BoardItem[][]>([]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const refresh = useCallback(async (openId?: string) => {
    await migrateStickyNotes(me.name);
    const [list, roster] = await Promise.all([listBoards(me), db.employees.toArray()]);
    setBoards(list); setPeople(roster);
    const pick = list.find((b) => b.id === (openId ?? board?.id)) || list[0] || null;
    if (pick && pick.id !== board?.id) open(pick);
    if (!pick) { setBoard(null); setItems([]); }
  }, [me.id, board?.id]);

  const open = (b: Board) => {
    setBoard(b); setItems(routeConnectors(b.items)); base.current = b.updatedAt;
    setSel([]); setEditing(null); undo.current = []; redo.current = [];
    const bb = bounds(b.items);
    setView(bb.w ? { x: 40 - bb.x, y: 40 - bb.y, z: 1 } : { x: 0, y: 0, z: 1 });
  };

  useEffect(() => { refresh(); }, [me.id]);
  useEffect(() => { if (editing) { const t = setTimeout(() => textRef.current?.focus(), 0); return () => clearTimeout(t); } }, [editing]);

  // Save shortly after changes stop.
  const commit = (next: BoardItem[], record = true) => {
    if (record) { undo.current.push(items); if (undo.current.length > 100) undo.current.shift(); redo.current = []; }
    setItems(next);
    if (!board) return;
    setStatus('Saving…');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const target = board;
    saveTimer.current = setTimeout(async () => {
      try {
        const r = await saveBoard(me, { ...target, items: next }, base.current);
        if (r.ok) { base.current = r.board.updatedAt; setBoard(r.board); setBoards((list) => list.map((x) => (x.id === r.board.id ? r.board : x))); setStatus('Saved'); }
        else { const latest = (r as { ok: false; latest: Board }).latest; open(latest); setStatus(`${latest.updatedBy} changed this board, so their version is showing. Make your change again.`); }
      } catch (e: any) { setStatus(e?.message || 'Couldn’t save.'); }
    }, 700);
  };

  const toBoard = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / view.z - view.x, y: (e.clientY - r.top) / view.z - view.y };
  };
  const hit = (p: { x: number; y: number }) => [...items].reverse().find((i) => i.type !== 'arrow' && i.type !== 'pen' && p.x >= i.x && p.x <= i.x + i.w && p.y >= i.y && p.y <= i.y + i.h);

  // Clicking the board while typing keeps what was typed (the text box closes before it can blur).
  const finishEditing = () => {
    if (!editing) return;
    const v = textRef.current?.value;
    const it = items.find((i) => i.id === editing);
    setEditing(null);
    if (it && v != null && v !== (it.text || '')) commit(items.map((i) => (i.id === it.id ? { ...i, text: v } : i)));
  };

  const onDown = (e: React.PointerEvent) => {
    // Stops the click moving focus away from a text box that this click opens.
    e.preventDefault();
    if (editing) return finishEditing();
    const p = toBoard(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    if (tool === 'hand' || space || e.button === 1) return setDrag({ kind: 'pan', start: { x: e.clientX, y: e.clientY }, view: { x: view.x, y: view.y } });
    const target = (e.target as Element).closest('[data-id]')?.getAttribute('data-id') || undefined;
    if ((e.target as Element).getAttribute('data-handle')) { const it = items.find((i) => i.id === target)!; return setDrag({ kind: 'resize', id: it.id, start: p, w: it.w, h: it.h, before: items }); }
    if (tool === 'select') {
      if (target) {
        const ids = e.shiftKey ? (sel.includes(target) ? sel.filter((s) => s !== target) : [...sel, target]) : sel.includes(target) ? sel : [target];
        setSel(ids);
        setItems(bringToFront(items, ids));
        return setDrag({ kind: 'move', start: p, ids, before: items });
      }
      setSel([]);
      return setDrag({ kind: 'marquee', start: p, now: p });
    }
    if (tool === 'arrow') return setDrag({ kind: 'arrow', from: hit(p)?.id, start: p, now: p });
    if (tool === 'pen') return setDrag({ kind: 'pen', points: [p.x, p.y] });
    if (tool === 'sticky' || tool === 'text') {
      const it = makeItem(tool, p.x - (tool === 'sticky' ? 90 : 10), p.y - 20, { color: tool === 'sticky' ? color : '#e2e8f0', author: me.name });
      commit([...items, it]); setSel([it.id]); setEditing(it.id); setTool('select');
      return;
    }
    setDrag({ kind: 'shape', type: tool, start: p, now: p });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = toBoard(e);
    if (drag.kind === 'pan') return setView({ ...view, x: drag.view.x + (e.clientX - drag.start.x) / view.z, y: drag.view.y + (e.clientY - drag.start.y) / view.z });
    if (drag.kind === 'move') return setItems(moveItems(drag.before, drag.ids, p.x - drag.start.x, p.y - drag.start.y));
    if (drag.kind === 'resize') return setItems(resizeItem(drag.before, drag.id, drag.w + p.x - drag.start.x, drag.h + p.y - drag.start.y));
    if (drag.kind === 'pen') return setDrag({ ...drag, points: [...drag.points, p.x, p.y] });
    setDrag({ ...drag, now: p } as Drag);
  };

  const onUp = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = toBoard(e);
    if (drag.kind === 'move' || drag.kind === 'resize') {
      const moved = JSON.stringify(drag.before) !== JSON.stringify(items);
      if (moved) { undo.current.push(drag.before); redo.current = []; commit(items, false); }
    } else if (drag.kind === 'marquee') {
      setSel(inRect(items, { x: drag.start.x, y: drag.start.y, w: drag.now.x - drag.start.x, h: drag.now.y - drag.start.y }));
    } else if (drag.kind === 'arrow') {
      const to = hit(p)?.id;
      if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > 8 || (drag.from && to && to !== drag.from)) {
        const a = makeItem('arrow', 0, 0, { points: [drag.start.x, drag.start.y, p.x, p.y].map(Math.round), fromId: drag.from, toId: to !== drag.from ? to : undefined, color: '#cbd5e1', author: me.name });
        commit(routeConnectors([...items, a]));
      }
    } else if (drag.kind === 'pen' && drag.points.length >= 4) {
      const xs = drag.points.filter((_, i) => i % 2 === 0), ys = drag.points.filter((_, i) => i % 2 === 1);
      const x = Math.min(...xs), y = Math.min(...ys);
      commit([...items, makeItem('pen', x, y, { points: drag.points.map((v, i) => Math.round(v - (i % 2 === 0 ? x : y))), color: color === COLORS[0] ? '#fbbf24' : color, author: me.name })]);
    } else if (drag.kind === 'shape') {
      const w = Math.abs(p.x - drag.start.x), h = Math.abs(p.y - drag.start.y);
      const it = makeItem(drag.type, Math.min(p.x, drag.start.x), Math.min(p.y, drag.start.y), { color, author: me.name, ...(w > 10 && h > 10 ? { w, h } : {}) });
      commit([...items, it]); setSel([it.id]); setTool('select');
    }
    setDrag(null);
  };

  const zoom = (factor: number, cx?: number, cy?: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    const sx = cx ?? (r ? r.width / 2 : 0), sy = cy ?? (r ? r.height / 2 : 0);
    const z = Math.max(0.2, Math.min(3, view.z * factor));
    const bx = sx / view.z - view.x, by = sy / view.z - view.y;
    setView({ z, x: sx / z - bx, y: sy / z - by });
  };
  const fit = () => {
    const r = svgRef.current?.getBoundingClientRect(); const b = bounds(items);
    if (!r || !b.w) return setView({ x: 0, y: 0, z: 1 });
    const z = Math.max(0.2, Math.min(2, Math.min((r.width - 80) / b.w, (r.height - 80) / b.h)));
    setView({ z, x: (r.width / z - b.w) / 2 - b.x, y: (r.height / z - b.h) / 2 - b.y });
  };

  useEffect(() => {
    const el = svgRef.current; if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top);
      else setView((v) => ({ ...v, x: v.x - e.deltaX / v.z, y: v.y - e.deltaY / v.z }));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (editing || (e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if (e.code === 'Space') { setSpace(true); e.preventDefault(); return; }
      const mod = e.ctrlKey || e.metaKey;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel.length) { commit(deleteItems(items, sel)); setSel([]); e.preventDefault(); }
      else if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { const prev = undo.current.pop(); if (prev) { redo.current.push(items); commit(prev, false); } e.preventDefault(); }
      else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { const nxt = redo.current.pop(); if (nxt) { undo.current.push(items); commit(nxt, false); } e.preventDefault(); }
      else if (mod && e.key.toLowerCase() === 'd' && sel.length) { const d = duplicate(items, sel); commit(d.items); setSel(d.newIds); e.preventDefault(); }
      else if (mod && e.key.toLowerCase() === 'a') { setSel(items.map((i) => i.id)); e.preventDefault(); }
      else if (e.key === 'Escape') { setSel([]); setTool('select'); }
      else if (!mod) { const t = TOOLS.find((x) => x.key === e.key.toLowerCase()); if (t) setTool(t.id); }
    };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') setSpace(false); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  });

  const selected = items.filter((i) => sel.includes(i.id));
  const edited = items.find((i) => i.id === editing);
  const scopes = useMemo(() => {
    const out: { value: string; label: string }[] = [{ value: 'company', label: 'Whole company' }, { value: me.department, label: `${me.department} department` }];
    if (rank(me.tier) >= 1) out.push({ value: `team:${me.id}`, label: 'My team' });
    if (me.primaryManagerId != null) out.push({ value: `team:${me.primaryManagerId}`, label: "My manager's team" });
    out.push({ value: `personal:${me.id}`, label: 'Just me' });
    return out;
  }, [me]);

  const renderItem = (i: BoardItem) => {
    const isSel = sel.includes(i.id);
    const stroke = isSel ? '#f59e0b' : undefined;
    if (i.type === 'arrow' && i.points) {
      const [x1, y1, x2, y2] = i.points.map((v, k) => v + (k % 2 === 0 ? i.x : i.y));
      return <g key={i.id} data-id={i.id}><line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={14} /><line x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke || i.color} strokeWidth={2} markerEnd="url(#wb-arrow)" /></g>;
    }
    if (i.type === 'pen' && i.points) {
      const d = i.points.reduce((acc, v, k) => acc + (k % 2 === 0 ? `${k ? ' L' : 'M'}${v + i.x}` : ` ${v + i.y}`), '');
      return <g key={i.id} data-id={i.id}><path d={d} stroke="transparent" strokeWidth={12} fill="none" /><path d={d} stroke={stroke || i.color} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" /></g>;
    }
    const text = i.text && editing !== i.id ? (
      <foreignObject x={i.x + 8} y={i.y + 8} width={Math.max(0, i.w - 16)} height={Math.max(0, i.h - 16)} pointerEvents="none">
        <div className={`w-full h-full overflow-hidden whitespace-pre-wrap break-words leading-snug ${i.type === 'text' ? 'text-slate-100 text-base font-semibold' : 'text-slate-900 text-[13px]'} ${i.type === 'ellipse' || i.type === 'rect' ? 'flex items-center justify-center text-center' : ''}`} style={i.type === 'rect' || i.type === 'ellipse' ? { color: '#0f172a' } : undefined}>{i.text}</div>
      </foreignObject>
    ) : null;
    return (
      <g key={i.id} data-id={i.id} onDoubleClick={() => { setEditing(i.id); setSel([i.id]); }} style={{ cursor: tool === 'select' ? 'move' : undefined }}>
        {i.type === 'sticky' && <rect x={i.x} y={i.y} width={i.w} height={i.h} rx={6} fill={i.color} stroke={stroke} strokeWidth={isSel ? 2 : 0} filter="url(#wb-shadow)" />}
        {i.type === 'rect' && <rect x={i.x} y={i.y} width={i.w} height={i.h} rx={8} fill={i.color} fillOpacity={0.9} stroke={stroke || '#334155'} strokeWidth={isSel ? 2 : 1} />}
        {i.type === 'ellipse' && <ellipse cx={i.x + i.w / 2} cy={i.y + i.h / 2} rx={i.w / 2} ry={i.h / 2} fill={i.color} fillOpacity={0.9} stroke={stroke || '#334155'} strokeWidth={isSel ? 2 : 1} />}
        {i.type === 'text' && <rect x={i.x} y={i.y} width={i.w} height={i.h} fill="transparent" stroke={stroke} strokeDasharray={isSel ? '4 3' : undefined} />}
        {i.type === 'sticky' && i.author && <text x={i.x + 8} y={i.y + i.h - 8} fontSize={10} fill="#475569" pointerEvents="none">{i.author}</text>}
        {text}
        {isSel && sel.length === 1 && <rect data-handle="1" x={i.x + i.w - 6} y={i.y + i.h - 6} width={12} height={12} fill="#f59e0b" style={{ cursor: 'nwse-resize' }} aria-label="Resize" />}
      </g>
    );
  };

  const preview = (() => {
    if (!drag) return null;
    if (drag.kind === 'marquee' || drag.kind === 'shape') { const x = Math.min(drag.start.x, drag.now.x), y = Math.min(drag.start.y, drag.now.y); return <rect x={x} y={y} width={Math.abs(drag.now.x - drag.start.x)} height={Math.abs(drag.now.y - drag.start.y)} fill="rgba(245,158,11,0.08)" stroke="#f59e0b" strokeDasharray="4 3" />; }
    if (drag.kind === 'arrow') return <line x1={drag.start.x} y1={drag.start.y} x2={drag.now.x} y2={drag.now.y} stroke="#f59e0b" strokeWidth={2} markerEnd="url(#wb-arrow)" />;
    if (drag.kind === 'pen') return <polyline points={drag.points.join(' ')} stroke="#fbbf24" strokeWidth={3} fill="none" />;
    return null;
  })();

  return (
    <div className="grid lg:grid-cols-[220px_1fr] gap-3">
      <aside className="space-y-2" aria-label="Boards">
        <button onClick={() => setNewBoard({ name: '', scope: scopes[scopes.length - 1].value })} className="w-full inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950"><Plus className="w-3.5 h-3.5" /> New board</button>
        {newBoard && (
          <div className="rounded-lg border border-slate-800 bg-slate-950 p-2 space-y-1.5">
            <input aria-label="Board name" autoFocus placeholder="Board name" className="w-full bg-slate-900 border border-slate-800 rounded-md px-2 py-1 text-xs text-slate-100" value={newBoard.name} onChange={(e) => setNewBoard({ ...newBoard, name: e.target.value })} />
            <select aria-label="Who can use it" className="w-full bg-slate-900 border border-slate-800 rounded-md px-2 py-1 text-xs text-slate-200" value={newBoard.scope} onChange={(e) => setNewBoard({ ...newBoard, scope: e.target.value })}>{scopes.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select>
            <div className="flex gap-1"><button onClick={async () => { const b = await createBoard(me, newBoard.name, newBoard.scope); setNewBoard(null); await refresh(b.id); open(b); }} className="px-2 py-1 rounded-md bg-amber-500 text-slate-950 text-xs font-semibold">Create</button><button onClick={() => setNewBoard(null)} className="px-2 py-1 text-xs text-slate-400">Cancel</button></div>
          </div>
        )}
        <ul className="space-y-1">
          {boards.map((b) => (
            <li key={b.id}><button aria-pressed={board?.id === b.id} onClick={() => open(b)} className={`w-full text-left px-3 py-2 rounded-lg text-xs border ${board?.id === b.id ? 'bg-amber-500/15 border-amber-500/30 text-amber-200' : 'border-transparent text-slate-300 hover:bg-slate-900'}`}>{b.name}<span className="block text-[10px] text-slate-500">{scopeLabel(b.scope, people)} · {b.items.length} items</span></button></li>
          ))}
        </ul>
        {boards.length === 0 && !newBoard && <p className="text-[11px] text-slate-500">No boards yet. Make one for your team, your department or just you.</p>}
      </aside>

      <section className="space-y-2 min-w-0">
        {board ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-0.5 bg-slate-950 border border-slate-800 rounded-lg p-0.5" role="toolbar" aria-label="Whiteboard tools">
                {TOOLS.map((t) => <button key={t.id} title={t.label} aria-label={t.label} aria-pressed={tool === t.id} onClick={() => setTool(t.id)} className={`p-1.5 rounded-md ${tool === t.id ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}>{t.icon}</button>)}
              </div>
              <div className="flex gap-1" aria-label="Colour">
                {COLORS.map((c) => <button aria-pressed={color === c} key={c} aria-label={`Colour ${c}`} onClick={() => { setColor(c); if (selected.length) commit(items.map((i) => (sel.includes(i.id) && i.type !== 'text' ? { ...i, color: c } : i))); }} className={`w-5 h-5 rounded-full border ${color === c ? 'border-white' : 'border-slate-700'}`} style={{ background: c }} />)}
              </div>
              <div className="flex gap-0.5 bg-slate-950 border border-slate-800 rounded-lg p-0.5">
                <button title="Undo (Ctrl+Z)" aria-label="Undo" onClick={() => { const prev = undo.current.pop(); if (prev) { redo.current.push(items); commit(prev, false); } }} className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800"><Undo2 className="w-4 h-4" /></button>
                <button title="Redo (Ctrl+Y)" aria-label="Redo" onClick={() => { const nxt = redo.current.pop(); if (nxt) { undo.current.push(items); commit(nxt, false); } }} className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800"><Redo2 className="w-4 h-4" /></button>
                <button title="Duplicate (Ctrl+D)" aria-label="Duplicate" disabled={!sel.length} onClick={() => { const d = duplicate(items, sel); commit(d.items); setSel(d.newIds); }} className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800 disabled:opacity-30"><Copy className="w-4 h-4" /></button>
                <button title="Delete (Del)" aria-label="Delete selected" disabled={!sel.length} onClick={() => { commit(deleteItems(items, sel)); setSel([]); }} className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800 disabled:opacity-30"><Trash2 className="w-4 h-4" /></button>
              </div>
              <div className="flex gap-0.5 bg-slate-950 border border-slate-800 rounded-lg p-0.5 items-center">
                <button aria-label="Zoom out" onClick={() => zoom(1 / 1.2)} className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800"><ZoomOut className="w-4 h-4" /></button>
                <span className="text-[11px] text-slate-400 w-10 text-center">{Math.round(view.z * 100)}%</span>
                <button aria-label="Zoom in" onClick={() => zoom(1.2)} className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800"><ZoomIn className="w-4 h-4" /></button>
                <button aria-label="Fit to screen" title="Fit everything on screen" onClick={fit} className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800"><Maximize2 className="w-4 h-4" /></button>
              </div>
              <span className="text-[11px] text-slate-500 ml-auto" role="status">{status}</span>
              {(board.scope === `personal:${me.id}` || rank(me.tier) >= 2) && <button onClick={async () => { if (confirm(`Delete "${board.name}" for everyone? This can't be undone.`)) { await deleteBoard(me, board.id); setBoard(null); await refresh(''); } }} className="text-[11px] text-slate-500 hover:text-rose-300">Delete board</button>}
            </div>
            <div className="as-dark relative rounded-2xl border border-slate-800 bg-slate-950 overflow-hidden" style={{ height: 'min(70vh, 720px)' }}>
              <svg ref={svgRef} className="w-full h-full touch-none select-none" role="img" aria-label={`Whiteboard: ${board.name}`}
                style={{ cursor: tool === 'hand' || space ? (drag?.kind === 'pan' ? 'grabbing' : 'grab') : tool === 'select' ? 'default' : 'crosshair' }}
                onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}>
                <defs>
                  <pattern id="wb-grid" width={24 * view.z} height={24 * view.z} patternUnits="userSpaceOnUse" x={view.x * view.z} y={view.y * view.z}><circle cx={1} cy={1} r={1} fill="#1e293b" /></pattern>
                  <marker id="wb-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#cbd5e1" /></marker>
                  <filter id="wb-shadow" x="-10%" y="-10%" width="130%" height="130%"><feDropShadow dx="0" dy="2" stdDeviation="2" floodOpacity="0.35" /></filter>
                </defs>
                <rect width="100%" height="100%" fill="url(#wb-grid)" />
                <g transform={`scale(${view.z}) translate(${view.x} ${view.y})`}>
                  {items.map(renderItem)}
                  {preview}
                </g>
              </svg>
              {edited && (
                <textarea ref={textRef} aria-label="Edit text" autoFocus defaultValue={edited.text || ''} maxLength={1000}
                  onBlur={finishEditing}
                  onKeyDown={(e) => { if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur(); }}
                  className="absolute bg-transparent outline-hidden resize-none text-slate-900 text-[13px] leading-snug p-2"
                  style={{ left: (edited.x + view.x) * view.z, top: (edited.y + view.y) * view.z, width: edited.w * view.z, height: edited.h * view.z, fontSize: 13 * view.z, color: edited.type === 'text' ? '#f1f5f9' : '#0f172a', background: edited.type === 'text' ? 'rgba(15,23,42,0.6)' : 'transparent' }} />
              )}
              {items.length === 0 && <p className="absolute inset-0 flex items-center justify-center text-xs text-slate-500 pointer-events-none">Pick a tool above and click on the board. Double-click anything to type on it.</p>}
            </div>
            <p className="text-[10px] text-slate-500">Drag to move · corner handle to resize · Shift-click or drag a box to select several · Del deletes · Ctrl+Z / Ctrl+Y undo and redo · Ctrl+D duplicates · scroll to pan, Ctrl+scroll to zoom · Space+drag pans.</p>
          </>
        ) : <p className="text-xs text-slate-500">Choose or create a board.</p>}
      </section>
    </div>
  );
}
