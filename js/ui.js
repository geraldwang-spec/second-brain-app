// 共用的畫面元件：提示訊息、Markdown 轉 HTML、筆記檢視視窗。
import { marked } from '../vendor/marked.esm.js';
import DOMPurify from '../vendor/purify.es.mjs';
import { parseFrontmatter } from './notes.js';
import { vault } from './vault.js';
import { loadSettings } from './store.js';

marked.setOptions({ gfm: true, breaks: true });

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

let toastTimer;
export function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Markdown → 安全的 HTML。[[連結]] 變成可點的連結，![[附件]] 先放佔位，之後再載入圖片。 */
export function renderMarkdown(md) {
  let src = String(md || '')
    .replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, name) => `<span class="embed" data-embed="${esc(name.trim())}">📎 ${esc(name.trim())}</span>`)
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, name, alias) => `<a href="#" class="wikilink" data-note="${esc(name.trim())}">${esc((alias || name).trim())}</a>`)
    .replace(/^> \[!(\w+)\][ \t]*(.*)$/gm, (_, kind, title) => `> **${title || kind}**`);
  return DOMPurify.sanitize(marked.parse(src), { ADD_ATTR: ['data-note', 'data-embed'] });
}

function findPathByName(name) {
  const n = name.toLowerCase().replace(/\.md$/, '');
  const f = vault.files.find((x) => x.path.toLowerCase().replace(/\.md$/, '').endsWith('/' + n) || x.path.toLowerCase().replace(/\.md$/, '') === n);
  return f?.path;
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', heic: 'image/heic' };

/** 讓 Markdown 容器裡的 [[連結]] 可點、圖片附件載入 */
export function hydrate(container) {
  container.querySelectorAll('a.wikilink').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const p = findPathByName(a.dataset.note);
    if (p) openNote(p); else toast(`找不到筆記「${a.dataset.note}」`);
  }));
  container.querySelectorAll('[data-embed]').forEach(async (el) => {
    const name = el.dataset.embed;
    const ext = name.split('.').pop().toLowerCase();
    const path = findPathByName(name) || vault.files.find((f) => f.path.endsWith('/' + name))?.path;
    if (!path) return;
    if (MIME[ext] && ext !== 'heic') {
      try {
        const bytes = await vault.readBytes(path);
        const url = URL.createObjectURL(new Blob([bytes], { type: MIME[ext] }));
        el.replaceWith(h('img', { src: url, alt: name, loading: 'lazy' }));
      } catch { /* 留著佔位文字 */ }
    } else {
      el.replaceWith(h('a', { href: vault.webUrl(path), target: '_blank', rel: 'noopener' }, `📎 ${name}`));
    }
  });
}

/** 打開筆記檢視視窗，highlight 是要標示的段落文字 */
export async function openNote(path, highlight = '') {
  const dlg = document.getElementById('note-dialog');
  const body = document.getElementById('note-body');
  document.getElementById('note-path').textContent = path;
  const gh = document.getElementById('note-github');
  gh.href = vault.webUrl(path);
  const s = loadSettings();
  document.getElementById('note-obsidian').href = `obsidian://open?vault=${encodeURIComponent(s.repo)}&file=${encodeURIComponent(path.replace(/\.md$/i, ''))}`;
  body.innerHTML = '<p class="muted">讀取中…</p>';
  if (!dlg.open) dlg.showModal();
  try {
    const text = await vault.readText(path);
    const { data, body: md } = parseFrontmatter(text);
    const fm = Object.entries(data).filter(([, v]) => v && (!Array.isArray(v) || v.length))
      .map(([k, v]) => `<span class="badge">${esc(k)}: ${esc(Array.isArray(v) ? v.join(', ') : v)}</span>`).join('');
    body.innerHTML = (fm ? `<div class="fm">${fm}</div>` : '') + renderMarkdown(md);
    hydrate(body);
    if (highlight) markText(body, highlight);
  } catch (e) {
    body.innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}

/** 找到段落開頭的文字並捲動過去 */
function markText(root, text) {
  const probe = text.replace(/[#>*`\-[\]!]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!probe) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let best = null;
  while (walker.nextNode()) {
    const el = walker.currentNode;
    if (!/^(P|LI|PRE|BLOCKQUOTE|TD|H[1-6])$/.test(el.tagName)) continue;
    if (el.textContent.replace(/\s+/g, ' ').includes(probe.slice(0, 12))) { best = el; break; }
  }
  if (best) { best.classList.add('hl'); best.scrollIntoView({ block: 'center' }); }
}

export function initNoteDialog() {
  const dlg = document.getElementById('note-dialog');
  document.getElementById('note-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
}
