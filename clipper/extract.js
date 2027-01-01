// Runs inside the page the user is clipping, only after they press the button. Returns Markdown.
import { isProbablyReaderable, Readability } from '@mozilla/readability';
import TurndownService from 'turndown';
import { gfm } from '@joplin/turndown-plugin-gfm';

const abs = (u) => { try { return new URL(u, document.baseURI).href; } catch { return ''; } };
// Brackets would end a Markdown link early.
const safe = (u) => u.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');
const web = (u) => /^https?:/i.test(u);

function toMarkdown(html) {
  const t = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*', hr: '---' });
  t.use(gfm);
  t.remove(['script', 'style', 'noscript', 'iframe', 'form', 'button', 'input', 'select', 'textarea', 'template']);
  t.addRule('image', { filter: 'img', replacement: (_c, n) => {
    const src = abs(n.getAttribute('src') || n.getAttribute('data-src') || '');
    return web(src) ? `![${(n.getAttribute('alt') || '').replace(/[[\]\n]/g, ' ').trim()}](${safe(src)})` : '';
  } });
  t.addRule('link', { filter: (n) => n.nodeName === 'A', replacement: (c, n) => {
    const href = abs(n.getAttribute('href') || '');
    return c.trim() && /^(https?|mailto):/i.test(href) ? `[${c.trim().replace(/\n+/g, ' ')}](${safe(href)})` : c;
  } });
  return t.turndown(html).replace(/\n{3,}/g, '\n\n').trim();
}
/** Lazy images only say what they show in properties, which a copy does not carry over. */
function copyOf(root, copy) {
  const from = [...root.querySelectorAll('img')];
  copy.querySelectorAll('img').forEach((img, i) => { const src = from[i]?.currentSrc || from[i]?.src; if (src && web(src)) img.setAttribute('src', src); img.removeAttribute('srcset'); });
  return copy;
}
export function info() {
  const s = getSelection();
  return { title: document.title.trim(), url: location.href, selection: !!s && !s.isCollapsed && !!s.toString().trim(), article: isProbablyReaderable(document) };
}
export function extract(what) {
  if (what === 'selection') {
    const s = getSelection(); const box = document.createElement('div');
    for (let i = 0; s && i < s.rangeCount; i++) box.append(s.getRangeAt(i).cloneContents());
    return { markdown: toMarkdown(box.innerHTML) };
  }
  const article = new Readability(copyOf(document, document.cloneNode(true))).parse();
  const body = article?.content ?? copyOf(document.body, document.body.cloneNode(true)).innerHTML;
  return { markdown: toMarkdown(body) };
}
