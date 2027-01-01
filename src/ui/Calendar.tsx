import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, NotebookPen } from 'lucide-react';
import { store, useStore } from '../core/store';
import { addDays, addMonths, dailyDay, dateOf, dayOf, monthGrid } from '../core/daily';
import { type Note } from '../core/model';
import { Card, visible, type Go } from './App';

const firstDay = () => {
  const l = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  return (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 7;
};
const fmt = (day: string, o: Intl.DateTimeFormatOptions) => dateOf(day).toLocaleDateString([], o);

export function Calendar({ day, go }: { day?: string; go: Go }) {
  const s = useStore();
  const rev = s.snapshot();
  const today = dayOf(new Date());
  const on = day ?? today;
  const [first] = useState(firstDay);
  const pick = (d: string) => go({ view: 'calendar', day: d });
  const grid = monthGrid(on, first);
  const { daily, made } = useMemo(() => {
    const daily = new Map<string, Note>(); const made = new Map<string, Note[]>();
    for (const n of s.notes.values()) {
      if (!visible(n)) continue;
      const d = dailyDay(n, s.settings.daily);
      if (d) daily.set(d, n);
      else { const c = dayOf(n.created); made.set(c, [...(made.get(c) ?? []), n]); }
    }
    return { daily, made };
  }, [rev]);
  const open = (n: Note) => go({ view: 'notes', note: n.id });
  const mine = daily.get(on);
  const others = (made.get(on) ?? []).sort((a, b) => a.created.localeCompare(b.created));
  const key = (e: React.KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!by) return;
    e.preventDefault(); pick(addDays(on, by));
    setTimeout(() => document.querySelector<HTMLElement>('.days [aria-pressed=true]')?.focus());
  };
  return (
    <div className="home calendar">
      <header><h1>{fmt(on, { month: 'long', year: 'numeric' })}</h1>
        <button type="button" className="btn" onClick={() => pick(today)}>Today</button>
        <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => pick(addMonths(on, -1))}><ChevronLeft size={20} /></button>
        <button type="button" className="icon-btn" aria-label="Next month" onClick={() => pick(addMonths(on, 1))}><ChevronRight size={20} /></button></header>
      <div className="cal">
        <section className="widget" aria-label="Month">
          <div className="weekdays" aria-hidden>{grid.slice(0, 7).map((d) => <span key={d}>{fmt(d, { weekday: 'short' })}</span>)}</div>
          <div className="days" onKeyDown={key}>{grid.map((d) => {
            const count = made.get(d)?.length ?? 0;
            const about = [fmt(d, { weekday: 'long', day: 'numeric', month: 'long' }), daily.has(d) && 'daily note', count && `${count} ${count === 1 ? 'note' : 'notes'}`].filter(Boolean).join(', ');
            return <button type="button" key={d} data-day={d} aria-label={about} aria-pressed={d === on} aria-current={d === today ? 'date' : undefined} tabIndex={d === on ? 0 : -1}
              className={`${d.slice(0, 7) === on.slice(0, 7) ? '' : 'out'} ${daily.has(d) ? 'has' : ''}`} onClick={() => pick(d)} onDoubleClick={async () => go({ view: 'notes', note: await store.openDaily(d) })}>
              <b>{+d.slice(8)}</b>{count > 0 && <small>{count}</small>}</button>;
          })}</div>
          <p className="muted">A filled day has a daily note. The small number counts other notes you created that day.</p>
        </section>
        <section className="widget" aria-label="Day"><h2>{fmt(on, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
          {mine ? <div className="stack"><Card n={mine} open={() => open(mine)} /></div>
            : <button type="button" className="btn primary" onClick={async () => go({ view: 'notes', note: await store.openDaily(on) })}><NotebookPen size={17} />{on === today ? 'Start today’s note' : 'Start a note for this day'}</button>}
          {!!others.length && <><h3>Created this day</h3><div className="stack">{others.map((n) => <Card key={n.id} n={n} nb open={() => open(n)} />)}</div></>}
        </section>
      </div>
    </div>
  );
}
