// 共用的畫面元件：提示訊息、Markdown 轉 HTML、筆記檢視視窗。
import { marked } from '../vendor/marked.esm.js';
import DOMPurify from '../vendor/purify.es.mjs';
import { parseFrontmatter, sourceSite } from './notes.js';
import { vault } from './vault.js';
import { loadSettings } from './store.js';
import { splitPages, findPage } from './pdftext.js';
import { findRange, matchBlocks, pageOfHeading } from './locate.js';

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

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', bmp: 'image/bmp' };
const extOf = (p) => (p.split('.').pop() || '').toLowerCase();
export const isImagePath = (p) => !!MIME[extOf(p)];

/** 原圖只從私有 repo 下載一次，之後重複使用同一個網址（以檔案的 sha 為準，檔案換了就重抓） */
const imageCache = new Map();
async function imageBlob(path) {
  const sha = vault.files.find((f) => f.path === path)?.sha || path;
  if (!imageCache.has(sha)) {
    const p = vault.readBytes(path).then((bytes) => {
      const blob = new Blob([bytes], { type: MIME[extOf(path)] || 'application/octet-stream' });
      return { blob, url: URL.createObjectURL(blob) };
    });
    imageCache.set(sha, p);
    p.catch(() => imageCache.delete(sha));
  }
  return imageCache.get(sha);
}

function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** 讓 Markdown 容器裡的 [[連結]] 可點、圖片附件載入 */
export function hydrate(container) {
  container.querySelectorAll('a.wikilink').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const p = findPathByName(a.dataset.note);
    if (p) openNote(p); else toast(`找不到筆記「${a.dataset.note}」`);
  }));
  container.querySelectorAll('[data-embed]').forEach(async (el) => {
    const name = el.dataset.embed;
    const path = findPathByName(name) || vault.files.find((f) => f.path.endsWith('/' + name))?.path;
    if (!path) return;
    if (isImagePath(path)) {
      const open = () => openImage(path);
      try {
        const { url } = await imageBlob(path);
        const img = h('img', { src: url, alt: name, loading: 'lazy', class: 'zoomable', title: '點一下看原圖', role: 'button', tabindex: '0',
          onclick: open, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } } });
        // 瀏覽器不支援的格式（例如電腦上的 HEIC）就改成連結，點了一樣可以下載原檔
        img.addEventListener('error', () => img.replaceWith(h('a', { href: '#', class: 'embed-link', onclick: (e) => { e.preventDefault(); open(); } }, `🖼️ ${name}（這個瀏覽器顯示不了，點這裡下載原圖）`)));
        el.replaceWith(h('figure', { class: 'img-wrap' }, img, h('figcaption', {}, '點圖片看原圖，可以放大')));
      } catch { /* 留著佔位文字 */ }
    } else {
      el.replaceWith(h('a', { href: vault.webUrl(path), target: '_blank', rel: 'noopener' }, `📎 ${name}`));
    }
  });
}

/** 全螢幕看原圖：可以放大、拖曳、雙擊切換「符合畫面 / 原始大小」、下載原檔 */
let viewer = null;
function buildViewer() {
  const name = h('div', { class: 'iv-name' });
  const info = h('div', { class: 'iv-info' });
  const img = h('img', { alt: '', draggable: 'false' });
  const stage = h('div', { class: 'iv-stage' }, img);
  const pct = h('span', { class: 'iv-pct' }, '');
  const dl = h('a', { class: 'btn small', download: '' }, '⬇ 下載原檔');
  const dlg = h('dialog', { class: 'img-viewer', id: 'img-viewer', 'aria-label': '看原圖' },
    h('header', {},
      h('div', { class: 'iv-title' }, name, info),
      h('div', { class: 'iv-tools' },
        h('button', { type: 'button', class: 'btn small', 'aria-label': '縮小', onclick: () => zoomBy(1 / 1.25) }, '－'),
        pct,
        h('button', { type: 'button', class: 'btn small', 'aria-label': '放大', onclick: () => zoomBy(1.25) }, '＋'),
        h('button', { type: 'button', class: 'btn small', onclick: () => setScale(fit()) }, '符合畫面'),
        h('button', { type: 'button', class: 'btn small', onclick: () => setScale(1) }, '原始大小'),
        dl,
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '關閉', onclick: () => dlg.close() }, '✕'))),
    stage);
  document.body.append(dlg);

  let scale = 1;
  const natW = () => img.naturalWidth || 1;
  const natH = () => img.naturalHeight || 1;
  const fit = () => Math.min(1, (stage.clientWidth - 16) / natW(), (stage.clientHeight - 16) / natH()) || 1;
  const clamp = (s) => Math.max(Math.min(fit(), 1) / 2, Math.min(8, s));

  function setScale(s, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) {
    const old = scale;
    scale = clamp(s);
    // 以手指或滑鼠的位置為中心縮放，畫面不會亂跳
    const px = (stage.scrollLeft + cx - img.offsetLeft) / old;
    const py = (stage.scrollTop + cy - img.offsetTop) / old;
    img.style.width = `${Math.round(natW() * scale)}px`;
    img.style.height = `${Math.round(natH() * scale)}px`;
    stage.classList.toggle('big', natW() * scale > stage.clientWidth || natH() * scale > stage.clientHeight);
    stage.scrollLeft = px * scale + img.offsetLeft - cx;
    stage.scrollTop = py * scale + img.offsetTop - cy;
    pct.textContent = `${Math.round(scale * 100)}%`;
  }
  function zoomBy(f, cx, cy) { setScale(scale * f, cx, cy); }
  const local = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  // 電腦：滾輪縮放；手機平板：兩指縮放、一指拖曳；雙擊或雙點切換
  stage.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, ...local(e)); }, { passive: false });
  const pts = new Map();
  let pinch = null; let lastTap = 0;
  stage.addEventListener('pointerdown', (e) => {
    stage.setPointerCapture?.(e.pointerId);
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: scale };
    } else if (pts.size === 1) {
      const now = Date.now();
      if (now - lastTap < 300) { const [x, y] = local(e); setScale(Math.abs(scale - fit()) < 0.01 ? 1 : fit(), x, y); lastTap = 0; } else lastTap = now;
    }
  });
  stage.addEventListener('pointermove', (e) => {
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2 && pinch) {
      const [a, b] = [...pts.values()];
      const r = stage.getBoundingClientRect();
      setScale(pinch.s * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top);
    } else if (pts.size === 1) {
      stage.scrollLeft -= e.clientX - prev[0];
      stage.scrollTop -= e.clientY - prev[1];
    }
  });
  const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  dlg.addEventListener('keydown', (e) => {
    if (e.key === '+' || e.key === '=') zoomBy(1.25);
    else if (e.key === '-') zoomBy(1 / 1.25);
    else if (e.key === '0') setScale(fit());
  });

  return {
    dlg,
    async show(path) {
      const file = path.split('/').pop();
      name.textContent = file;
      info.textContent = '讀取原圖中…';
      img.removeAttribute('src'); img.style.width = ''; img.style.height = '';
      dl.removeAttribute('href'); dl.setAttribute('download', file);
      if (!dlg.open) dlg.showModal();
      try {
        const { blob, url } = await imageBlob(path);
        dl.href = url;
        img.onload = () => {
          info.textContent = `${img.naturalWidth} × ${img.naturalHeight} 像素 · ${fmtSize(blob.size)}（原圖）`;
          scale = 1; setScale(fit());
        };
        img.onerror = () => { info.textContent = `${fmtSize(blob.size)} · 這個瀏覽器顯示不了這種格式，可以按「下載原檔」用別的程式打開`; };
        img.src = url;
      } catch (e) {
        info.textContent = `讀不到原圖：${e.message}`;
      }
    },
  };
}

/** 打開原圖檢視（書庫裡的圖片檔、筆記裡的圖片都用這個） */
export function openImage(path) {
  if (!viewer) viewer = buildViewer();
  return viewer.show(path);
}

/**
 * 打開筆記檢視視窗。highlight 是要捲過去並標示的那段：
 * 可以是文字，或是搜尋結果的 { text, heading }（點回答裡的引用編號時用）
 */
export async function openNote(path, highlight = '') {
  const dlg = document.getElementById('note-dialog');
  const body = document.getElementById('note-body');
  document.getElementById('note-path').textContent = path;
  const gh = document.getElementById('note-github');
  gh.href = vault.webUrl(path);
  const s = loadSettings();
  document.getElementById('note-obsidian').href = `obsidian://open?vault=${encodeURIComponent(s.repo)}&file=${encodeURIComponent(path.replace(/\.md$/i, ''))}`;
  body.innerHTML = '<p class="muted">讀取中…</p>';
  openPanel(dlg);
  try {
    const text = await vault.readText(path);
    const { data, body: md } = parseFrontmatter(text);
    const hl = typeof highlight === 'string' ? { text: highlight, heading: '' } : { text: highlight?.text || '', heading: highlight?.heading || '' };
    if (data.type === 'fulltext') { showFulltext(body, path, data, md, hl); return; }
    const fm = Object.entries(data).filter(([, v]) => v && (!Array.isArray(v) || v.length))
      .map(([k, v]) => `<span class="badge">${esc(k)}: ${esc(Array.isArray(v) ? v.join(', ') : v)}</span>`).join('');
    body.innerHTML = (fm ? `<div class="fm">${fm}</div>` : '') + renderMarkdown(md);
    const src = sourceSite(data.source);
    if (src) body.prepend(h('p', { class: 'note-src' }, '🌐 這篇資料來自 ',
      h('a', { href: src.url, target: '_blank', rel: 'noopener noreferrer' }, src.site), '（點開看原始網頁）'));
    hydrate(body);
    if (hl.text) markBlocks(body, hl);
  } catch (e) {
    body.innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}

/** PDF 全文很長，一次只顯示一頁，可以往前往後翻 */
const pageCache = new Map();
function showFulltext(body, path, data, md, hl) {
  let pages = pageCache.get(path);
  if (!pages || pages.md !== md) { pages = splitPages(md); pages.md = md; pageCache.set(path, pages); }
  if (!pages.length) { body.innerHTML = renderMarkdown(md); hydrate(body); return; }
  const title = String(data.title || path).replace(/（PDF 全文）$/, '');
  // 引用那段的小標就是「第 N 頁」，直接跳過去；沒有才用文字找
  const want = pageOfHeading(hl.heading);
  let i = want != null ? pages.findIndex((p) => p.n === want) : -1;
  if (i < 0 || (hl.text && !findRange(pages[i].text, hl.text))) i = Math.max(0, pages.indexOf(findPage(pages, hl.text)));
  const markAt = i;
  const show = () => {
    const p = pages[i];
    const nav = () => h('div', { class: 'page-nav' },
      h('button', { type: 'button', class: 'btn', disabled: i === 0 ? '' : null, onclick: () => { i--; show(); } }, '◀ 上一頁'),
      h('span', { class: 'muted' }, `第 ${p.n} 頁（共 ${data.pages || pages.length} 頁）`),
      h('button', { type: 'button', class: 'btn', disabled: i >= pages.length - 1 ? '' : null, onclick: () => { i++; show(); } }, '下一頁 ▶'));
    body.innerHTML = '';
    const head = h('div', { class: 'ft-head' }, h('p', {}, `📄《${title}》PDF 全文`));
    const links = h('div', { class: 'md' });
    links.innerHTML = renderMarkdown([data.note && `原筆記：${data.note}`, data.file && `PDF 檔：${data.file}`].filter(Boolean).join('　'));
    head.append(links);
    const page = h('div', { class: 'ft-page' });
    page.textContent = p.text || '（這一頁沒有文字）';
    body.append(head, nav(), page, nav());
    hydrate(head);
    body.closest('article')?.scrollTo?.(0, 0);
    // 只在引用的那一頁標示；翻到別頁就不標
    if (hl.text && i === markAt && !markInPage(page, hl.text)) body.insertBefore(missNote('這一頁找不到引用的那段文字，可能 PDF 全文重新讀過。'), page);
  };
  show();
}

/** 在純文字頁面裡標出引用的那一段，捲過去；找不到回傳 false */
function markInPage(page, text) {
  const raw = page.textContent;
  const r = findRange(raw, text);
  if (!r) return false;
  const mark = h('mark', { class: 'hl' }, raw.slice(r.start, r.end));
  page.textContent = '';
  page.append(raw.slice(0, r.start), mark, raw.slice(r.end));
  reveal(mark);
  return true;
}

const BLOCKS = 'p, li, pre, blockquote, td, th, h1, h2, h3, h4, h5, h6, dd, dt';

/** 在筆記畫面裡標出引用的那幾段，捲到第一段 */
function markBlocks(root, hl) {
  // 只取最內層的段落，例如清單項目裡又有段落時取裡面那個
  const els = [...root.querySelectorAll(BLOCKS)].filter((el) => !el.querySelector(BLOCKS) && !el.closest('.fm, .note-src'));
  const { first, marks } = matchBlocks(els.map((el) => el.textContent), hl.text, hl.heading, (i) => /^H[1-6]$/.test(els[i].tagName));
  marks.forEach((k) => els[k].classList.add('hl'));
  if (first >= 0) reveal(els[first]);
  if (!marks.length) root.prepend(missNote('找不到引用的那段，可能筆記改過了。'));
}

function missNote(msg) { return h('p', { class: 'hl-miss muted' }, msg); }

/** 等面板排好版再捲，不然手機的彈出視窗會捲錯位置 */
function reveal(el) {
  const go = () => el.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => requestAnimationFrame(go)) : go();
}

/** 平板橫放和電腦（寬度 900px 以上）用右側面板，手機用全螢幕彈出視窗 */
const WIDE = '(min-width: 900px)';
function isWide() { return typeof matchMedia === 'function' && matchMedia(WIDE).matches; }

function openPanel(dlg) {
  if (dlg.open) {
    // 已經開著：換成另一篇就好，不用重開
    if (dlg.classList.contains('panel') || !isWide()) return;
    dlg.close();
  }
  if (isWide()) {
    dlg.classList.add('panel');
    document.body.classList.add('panel-open');
    dlg.show();
  } else {
    dlg.classList.remove('panel');
    dlg.showModal();
  }
  dlg.querySelector('article')?.scrollTo?.(0, 0);
}

export function initNoteDialog() {
  const dlg = document.getElementById('note-dialog');
  document.getElementById('note-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg && !dlg.classList.contains('panel')) dlg.close(); });
  dlg.addEventListener('close', () => { document.body.classList.remove('panel-open'); dlg.classList.remove('panel'); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dlg.open && dlg.classList.contains('panel')) dlg.close(); });
  // 視窗從寬變窄（例如平板轉直）時，把右側面板換成一般視窗
  if (typeof matchMedia === 'function') {
    const mq = matchMedia(WIDE);
    const onChange = () => { if (dlg.open && dlg.classList.contains('panel') !== mq.matches) { dlg.close(); openPanel(dlg); } };
    mq.addEventListener ? mq.addEventListener('change', onChange) : mq.addListener?.(onChange);
  }
}
