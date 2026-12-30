import { useState } from 'react';
import { useStore } from '../core/store';
import { tasksOf } from '../core/model';
import { visible, type Go } from './App';
import { TaskRow } from './Home';

export function Tasks({ go }: { go: Go }) {
  const { notes } = useStore();
  const [done, setDone] = useState(false);
  const groups = [...notes.values()].filter(visible).sort((a, b) => b.updated.localeCompare(a.updated)).map((n) => ({ n, t: tasksOf(n.body).filter((x) => x.done === done) })).filter((g) => g.t.length);
  return (
    <div className="home narrow">
      <header><h1>Tasks</h1><div className="seg" role="group" aria-label="Show"><button type="button" aria-pressed={!done} onClick={() => setDone(false)}>Open</button><button type="button" aria-pressed={done} onClick={() => setDone(true)}>Done</button></div></header>
      {groups.map(({ n, t }) => <section key={n.id} className="widget"><h2>{n.title || 'Untitled'}</h2><ul className="tasks">{t.map((x) => <TaskRow key={x.index} n={n} index={x.index} text={x.text} done={x.done} open={() => go({ view: 'notes', note: n.id })} />)}</ul></section>)}
      {!groups.length && <div className="empty"><p>{done ? 'Nothing finished yet.' : 'No open tasks. Add a checklist to any note and its items show up here.'}</p></div>}
    </div>
  );
}
