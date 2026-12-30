import { describe, expect, it } from 'vitest';
import { cleanKey, matches, payload, send, type Rule } from '../src/core/ifttt';
import { makeNote, plainText, tasksOf, toggleTask } from '../src/core/model';
import { search } from '../src/core/search';

const rule = (p: Partial<Rule>): Rule => ({ id: '1', enabled: true, when: 'tag', tag: 'share', notebook: '', event: 'ev', format: 'html', ...p });
describe('IFTTT', () => {
  it('fires tag rules once, including nested tags', () => {
    const n = makeNote({ title: 'x', tags: ['Share/work'] });
    const [m] = matches([rule({})], n, { at: 0, created: false });
    expect(m.mark).toBe('tag:ev');
    expect(matches([rule({})], { ...n, sent: [m.mark!] }, { at: 0, created: false })).toEqual([]);
  });
  it('separates created from edited and respects notebooks', () => {
    const n = makeNote({ notebook: 'Work/A' });
    const rules = [rule({ when: 'created', notebook: 'Work' }), rule({ when: 'updated', notebook: 'Work' }), rule({ when: 'updated', notebook: 'Wor' })];
    expect(matches(rules, n, { at: 0, created: true }).map((m) => m.rule.when)).toEqual(['created']);
    expect(matches(rules, n, { at: 0, created: false }).map((m) => m.rule.when)).toEqual(['updated']);
  });
  it('builds the three values and leaves local files out', () => {
    const p = payload(makeNote({ title: 'T', body: '**b** ![pic](_attachments/a.png) [other](note:123)', notebook: 'N', tags: ['t'] }), 'html');
    expect(p).toEqual({ value1: 'T', value2: '<p><strong>b</strong> [image: pic] other</p>', value3: 'N #t' });
  });
  it('posts to the documented address and classifies failures', async () => {
    let seen: any;
    const reply = (status: number) => async (r: any) => { seen = r; return { status, headers: {}, body: new Uint8Array() }; };
    expect((await send(reply(200), 'KEY', 'ev', {})).ok).toBe(true);
    expect(seen).toMatchObject({ method: 'POST', url: 'https://maker.ifttt.com/trigger/ev/with/key/KEY' });
    expect(await send(reply(401), 'K', 'ev', {})).toMatchObject({ ok: false, retry: false });
    expect(await send(reply(503), 'K', 'ev', {})).toMatchObject({ ok: false, retry: true });
    expect(cleanKey(' https://maker.ifttt.com/use/abc-123 ')).toBe('abc-123');
  });
});
it('finds and toggles tasks outside code blocks', () => {
  const b = '- [ ] a\n```\n- [ ] code\n```\n  - [x] b';
  expect(tasksOf(b).map((t) => t.text)).toEqual(['a', 'b']);
  expect(toggleTask(b, 0)).toBe(b.replace('[ ] a', '[x] a'));
  expect(plainText('## Hi\n- [ ] **do** [it](http://x)')).toBe('Hi do it');
  expect(plainText('*a b* 2*3*4 snake_case_x\n\n| Item | Cost |\n| --- | --- |\n| Wood | 5 |')).toBe('a b 2*3*4 snake_case_x Item, Cost Wood, 5');
});
it('searches with operators', () => {
  const notes = [makeNote({ title: 'Plan', body: '- [ ] go', tags: ['work/x'], notebook: 'A/B' }), makeNote({ title: 'Other plan', body: 'exact words' })];
  const t = (q: string) => search(notes, q).map((n) => n.title);
  expect(t('plan')).toHaveLength(2); expect(t('tag:work')).toEqual(['Plan']); expect(t('notebook:a')).toEqual(['Plan']);
  expect(t('todo:open')).toEqual(['Plan']); expect(t('"exact words"')).toEqual(['Other plan']); expect(t('plan -tag:work')).toEqual(['Other plan']);
});
