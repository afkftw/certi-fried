import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';

export function when(iso: string) {
  const d = new Date(iso);
  const mins = (Date.now() - +d) / 60000;
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${Math.floor(mins)} min ago`;
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}

export interface MenuItem { label: string; run: () => void; danger?: boolean }
export function Menu({ items, label = 'More actions', icon }: { items: (MenuItem | null | false)[]; label?: string; icon?: ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    const el = box.current!;
    el.querySelector('button')?.focus();
    const r = el.getBoundingClientRect();
    if (r.bottom > innerHeight - 8) el.style.top = `${Math.max(8, innerHeight - r.height - 8)}px`;
    const off = (e: Event) => { if (!el.contains(e.target as Node)) setAt(null); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setAt(null); }
      const b = [...el.querySelectorAll('button')];
      const i = b.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length].focus(); }
    };
    addEventListener('pointerdown', off); addEventListener('keydown', key, true);
    return () => { removeEventListener('pointerdown', off); removeEventListener('keydown', key, true); };
  }, [at]);
  return (
    <span className="menu-wrap">
      <button type="button" className="icon-btn" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!at}
        onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: Math.min(r.left, innerWidth - 228), y: r.bottom + 4 }); }}>
        {icon ?? <MoreHorizontal size={18} />}
      </button>
      {at && <div ref={box} className="menu" role="menu" style={{ left: at.x, top: at.y }}>
        {items.filter((i): i is MenuItem => !!i).map((i) => (
          <button key={i.label} type="button" role="menuitem" className={i.danger ? 'danger' : ''} onClick={(e) => { e.stopPropagation(); setAt(null); i.run(); }}>{i.label}</button>
        ))}
      </div>}
    </span>
  );
}

export function Dialog({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current!.showModal(); }, []);
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}
      onPointerDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="dialog-in"><h2>{title}</h2>{children}</div>
    </dialog>
  );
}

// Imperative prompts, because Electron has no window.prompt and both should look the same everywhere.
export interface Ask { title: string; text?: string; value?: string; ok: string; danger?: boolean; suggestions?: string[]; allowEmpty?: boolean; done: (v: string | null) => void }
let open: ((a: Ask) => void) | undefined;
export const ask = (a: Omit<Ask, 'done'>) => new Promise<string | null>((done) => open?.({ ...a, done }));
export const confirm = async (title: string, text: string, ok: string) => (await ask({ title, text, ok, danger: true })) !== null;
let say: ((m: string) => void) | undefined;
export const toast = (m: string) => say?.(m);

export function Asker() {
  const [a, setA] = useState<Ask | null>(null);
  const [v, setV] = useState('');
  const [msg, setMsg] = useState('');
  open = (x) => { setV(x.value ?? ''); setA(x); };
  say = setMsg;
  useEffect(() => { if (msg) { const t = setTimeout(() => setMsg(''), 6000); return () => clearTimeout(t); } }, [msg]);
  const end = (r: string | null) => { a?.done(r); setA(null); };
  return <>
    {a && <Dialog title={a.title} onClose={() => end(null)}>
      <form onSubmit={(e) => { e.preventDefault(); if (a.value === undefined || a.allowEmpty || v.trim()) end(v.trim()); }}>
        {a.text && <p>{a.text}</p>}
        {a.value !== undefined && <input autoFocus aria-label={a.title} value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()} list="ask-list" />}
        {a.suggestions && <datalist id="ask-list">{a.suggestions.map((s) => <option key={s} value={s} />)}</datalist>}
        <div className="row end"><button type="button" className="btn" onClick={() => end(null)}>Cancel</button><button className={`btn ${a.danger ? 'danger' : 'primary'}`}>{a.ok}</button></div>
      </form>
    </Dialog>}
    <div className="toast" role="status">{msg && <span>{msg}</span>}</div>
  </>;
}
