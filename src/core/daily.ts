import { inNotebook, type Note } from './model';

const two = (n: number) => String(n).padStart(2, '0');
/** The local calendar day, such as "2026-12-31". */
export const dayOf = (d: Date | string) => { const x = new Date(d); return `${x.getFullYear()}-${two(x.getMonth() + 1)}-${two(x.getDate())}`; };
/** Noon, so daylight saving can never move it to a neighbouring day. */
export const dateOf = (day: string) => new Date(`${day}T12:00:00`);
export const addDays = (day: string, n: number) => { const d = dateOf(day); d.setDate(d.getDate() + n); return dayOf(d); };
export const addMonths = (day: string, n: number) => {
  const d = dateOf(day); const want = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(want, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return dayOf(d);
};
/** The same on every device, so two devices that start the day offline still end up with one note. */
export const dailyId = (day: string) => `daily-${day}`;
/** Whole weeks covering the month of `day`. `first` is 1 for Monday to 7 for Sunday. */
export function monthGrid(day: string, first: number): string[] {
  const start = day.slice(0, 8) + '01';
  const lead = ((dateOf(start).getDay() || 7) - first + 7) % 7;
  const days = new Date(+day.slice(0, 4), +day.slice(5, 7), 0).getDate();
  return Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => addDays(start, i - lead));
}
export function dailyDay(n: Note, notebook: string): string | null {
  const m = /^daily-(\d{4}-\d\d-\d\d)$/.exec(n.id);
  if (m) return m[1];
  // Daily notes written by other Markdown apps.
  return /^\d{4}-\d\d-\d\d$/.test(n.title) && !!notebook && inNotebook(n.notebook, notebook) ? n.title : null;
}
