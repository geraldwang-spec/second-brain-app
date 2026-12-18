// 從網址做筆記：判斷網址種類、直接讀網頁（網站允許時）、把 HTML 轉成 Markdown、下載圖片原檔。
// 網頁在瀏覽器裡執行，大部分網站不允許別的網站直接讀它的內容（CORS），這時改由 AI（Gemini 或 Claude）讀網址。
import { attachmentName } from './notes.js';

export const MAX_URLS = 10;
export const MAX_IMAGES = 20;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_PAGE_BYTES = 25 * 1024 * 1024;

/** 文字裡只有網址（一個或多個，用空白或換行分開）時回傳網址清單；混了其他文字就回傳 [] */
export function parseUrls(text) {
  const parts = String(text || '').split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const out = [];
  for (const p of parts) {
    let u;
    try { u = new URL(p); } catch { return []; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return [];
    if (!out.includes(u.href)) out.push(u.href);
  }
  return out.slice(0, MAX_URLS);
}

/** 網址種類：youtube / video / pdf / image / gdoc / page */
export function classifyUrl(url) {
  let u;
  try { u = new URL(url); } catch { return 'page'; }
  const host = u.hostname.replace(/^(www|m)\./, '');
  const path = u.pathname.toLowerCase();
  if (host === 'youtu.be' || (host.endsWith('youtube.com') && /^\/(watch|shorts|live|embed)/.test(path))) return 'youtube';
  if (host === 'vimeo.com' || /\.(mp4|webm|mov|m4v|m3u8|mkv|avi)$/.test(path)) return 'video';
  if (/\.(mp3|m4a|wav|ogg|flac|aac)$/.test(path)) return 'audio';
  if (/\.pdf$/.test(path)) return 'pdf';
  if (/\.(png|jpe?g|gif|webp|bmp|svg)$/.test(path)) return 'image';
  if (host === 'docs.google.com' || host === 'drive.google.com') return 'gdoc';
  return 'page';
}

/** 一定讀不到的網址：本機或內部網路 */
export function unreachableReason(url) {
  let u;
  try { u = new URL(url); } catch { return '網址格式不對'; }
  const h = u.hostname;
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h === '[::1]') {
    return '這是本機或內部網路的網址，雲端的 AI 和這個網頁都連不到';
  }
  return '';
}

/** Gemini 讀網址的結果代碼轉成白話 */
export function urlStatusMessage(status) {
  const s = String(status || '');
  if (/SUCCESS/.test(s)) return '';
  if (/PAYWALL/.test(s)) return '這個網頁要付費或登入才能看，AI 讀不到';
  if (/UNSAFE/.test(s)) return 'Google 判斷這個網頁不安全，沒有讀取';
  if (/ERROR/.test(s)) return 'AI 讀不到這個網頁（可能要登入、網站擋了機器讀取，或網址錯了）';
  return '';
}

/** Claude 讀網址的錯誤代碼轉成白話 */
export function fetchErrorMessage(code) {
  switch (code) {
    case 'url_not_accessible': return 'Claude 讀不到這個網頁（可能要登入、網站擋了機器讀取，或網址錯了）';
    case 'url_not_allowed': return 'Claude 不允許讀這個網址';
    case 'unsupported_content_type': return 'Claude 讀不了這種內容（例如影片或音樂檔）';
    case 'too_many_requests': return 'Claude 讀網址的次數太多，請稍後再試';
    case 'max_uses_exceeded': return 'Claude 讀網址的次數用完了';
    case 'invalid_input': return '網址格式不對';
    default: return code ? `Claude 讀網址失敗（${code}）` : '';
  }
}

/** 試著直接讀網址。網站不允許（CORS）或連不上時回傳 null；HTTP 錯誤回傳 { error } */
export async function fetchDirect(url, { signal, fetchImpl = (...a) => fetch(...a), timeout = 15000 } = {}) {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  signal?.addEventListener('abort', stop);
  const timer = setTimeout(stop, timeout);
  try {
    const res = await fetchImpl(url, { signal: ctl.signal, redirect: 'follow', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) return { error: `網站回應 ${res.status}` };
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_PAGE_BYTES) return { error: '檔案超過 25 MB' };
    return { contentType, bytes, finalUrl: res.url || url };
  } catch (e) {
    if (signal?.aborted) throw e;
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

const DROP = 'script,style,noscript,template,nav,header,footer,aside,form,button,svg,canvas,select,input,textarea,[hidden],[aria-hidden="true"],[role="navigation"],[role="banner"],[role="contentinfo"],.sidebar,.nav,.menu,.comments,.advertisement,.ad';

function absUrl(u, base) {
  if (!u) return '';
  try {
    const x = new URL(u.trim(), base);
    return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : '';
  } catch { return ''; }
}

function imgSrc(img, base) {
  for (const a of ['data-src', 'data-original', 'data-lazy-src', 'data-actualsrc', 'src']) {
    const v = img.getAttribute(a);
    if (v && !v.startsWith('data:')) return absUrl(v, base);
  }
  const set = img.getAttribute('srcset') || img.getAttribute('data-srcset');
  if (set) return absUrl(set.split(',').pop().trim().split(/\s+/)[0], base);
  return '';
}

function videoSrc(el, base) {
  const s = el.getAttribute('src') || el.getAttribute('data-src') || el.querySelector?.('source')?.getAttribute('src') || '';
  const u = absUrl(s, base);
  if (!u) return '';
  if (el.tagName === 'IFRAME' && !/youtube|youtu\.be|vimeo|bilibili|dailymotion|wistia|loom/.test(u)) return '';
  return u.replace('youtube.com/embed/', 'youtube.com/watch?v=').replace('youtube-nocookie.com/embed/', 'youtube.com/watch?v=');
}

/**
 * 把網頁 HTML 轉成 { title, markdown, images: [{ url, alt }], videos: [url] }。
 * parser 是瀏覽器的 DOMParser（測試時可以換成別的）。
 */
export function htmlToArticle(html, baseUrl, parser = new DOMParser()) {
  const doc = parser.parseFromString(String(html), 'text/html');
  const meta = (sel) => doc.querySelector(sel)?.getAttribute('content')?.trim() || '';
  const title = meta('meta[property="og:title"]') || doc.querySelector('title')?.textContent?.trim() || doc.querySelector('h1')?.textContent?.trim() || '';
  const description = meta('meta[property="og:description"]') || meta('meta[name="description"]');
  const base = absUrl(doc.querySelector('base')?.getAttribute('href') || '', baseUrl) || baseUrl;

  const videos = [];
  for (const el of doc.querySelectorAll('iframe, video')) {
    const v = videoSrc(el, base);
    if (v && !videos.includes(v)) videos.push(v);
  }
  const ogVideo = absUrl(meta('meta[property="og:video:url"]') || meta('meta[property="og:video"]'), base);
  if (ogVideo && !videos.includes(ogVideo)) videos.push(ogVideo);

  const pick = doc.querySelector('article') || doc.querySelector('main') || doc.querySelector('[role="main"]') || doc.body;
  const root = pick || doc.documentElement;
  root.querySelectorAll(DROP).forEach((e) => e.remove());
  root.querySelectorAll('iframe, video, audio').forEach((e) => e.remove());

  const images = [];
  const md = blocks(root, base, images).replace(/\n{3,}/g, '\n\n').trim();
  const ogImage = absUrl(meta('meta[property="og:image"]'), base);
  if (ogImage && !images.length) images.push({ url: ogImage, alt: '' });
  return { title, description, markdown: md, images: images.slice(0, MAX_IMAGES * 2), videos: videos.slice(0, 20) };
}

function inline(node, base, images) {
  let out = '';
  for (const n of node.childNodes) {
    if (n.nodeType === 3) { out += n.nodeValue.replace(/\s+/g, ' '); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName;
    if (tag === 'BR') out += '\n';
    else if (tag === 'IMG') out += image(n, base, images);
    else if (tag === 'A') {
      const t = inline(n, base, images).trim();
      const href = absUrl(n.getAttribute('href'), base);
      out += href && t && !t.startsWith('![') ? `[${t}](${href})` : t;
    } else if (tag === 'STRONG' || tag === 'B') { const t = inline(n, base, images).trim(); out += t ? `**${t}**` : ''; }
    else if (tag === 'EM' || tag === 'I') { const t = inline(n, base, images).trim(); out += t ? `*${t}*` : ''; }
    else if (tag === 'CODE') out += `\`${n.textContent}\``;
    else if (BLOCK.has(tag)) out += `\n${blocks(n, base, images)}\n`;
    else out += inline(n, base, images);
  }
  return out;
}

function image(n, base, images) {
  const src = imgSrc(n, base);
  if (!src) return '';
  const w = +n.getAttribute('width'); const hgt = +n.getAttribute('height');
  if ((w && w <= 2) || (hgt && hgt <= 2)) return ''; // 追蹤用的 1×1 圖
  const alt = (n.getAttribute('alt') || '').replace(/[[\]\n]/g, ' ').trim();
  if (!images.some((i) => i.url === src)) images.push({ url: src, alt });
  return `![${alt}](${src})`;
}

const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'PRE', 'BLOCKQUOTE', 'TABLE', 'FIGURE', 'FIGCAPTION', 'HR', 'DL', 'DT', 'DD']);

function blocks(node, base, images) {
  const parts = [];
  let buf = '';
  const flush = () => { const t = buf.replace(/[ \t]+\n/g, '\n').trim(); if (t) parts.push(t); buf = ''; };
  for (const n of node.childNodes) {
    if (n.nodeType === 3) { buf += n.nodeValue.replace(/\s+/g, ' '); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName;
    if (!BLOCK.has(tag)) { buf += tag === 'IMG' ? image(n, base, images) : (tag === 'BR' ? '\n' : inline({ childNodes: [n] }, base, images)); continue; }
    flush();
    if (/^H[1-6]$/.test(tag)) { const t = inline(n, base, images).replace(/\s+/g, ' ').trim(); if (t) parts.push(`${'#'.repeat(Math.min(+tag[1] + 1, 6))} ${t}`); }
    else if (tag === 'PRE') parts.push(`\`\`\`\n${n.textContent.replace(/\n+$/, '')}\n\`\`\``);
    else if (tag === 'UL' || tag === 'OL') {
      let i = 0;
      const items = [...n.children].filter((c) => c.tagName === 'LI').map((li) => {
        i += 1;
        const t = blocks(li, base, images).replace(/\n+/g, ' ').trim();
        return t ? `${tag === 'OL' ? `${i}.` : '-'} ${t}` : '';
      }).filter(Boolean);
      if (items.length) parts.push(items.join('\n'));
    } else if (tag === 'BLOCKQUOTE') { const t = blocks(n, base, images); if (t) parts.push(t.split('\n').map((l) => `> ${l}`).join('\n')); }
    else if (tag === 'TABLE') { const t = table(n, base, images); if (t) parts.push(t); }
    else if (tag === 'HR') parts.push('---');
    else { const t = blocks(n, base, images); if (t) parts.push(t); }
  }
  flush();
  return parts.join('\n\n');
}

function table(t, base, images) {
  const rows = [...t.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => inline(c, base, images).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()));
  if (!rows.length) return '';
  const n = Math.max(...rows.map((r) => r.length));
  const pad = (r) => [...r, ...Array(n - r.length).fill('')];
  return [pad(rows[0]), Array(n).fill('---'), ...rows.slice(1).map(pad)].map((r) => `| ${r.join(' | ')} |`).join('\n');
}

/** Markdown 裡可以讀的文字有多少（不算網址和符號），用來判斷是不是要靠程式才看得到內容的網頁 */
export function textLength(md) {
  return String(md || '').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#*>`|\-\s]/g, '').length;
}

function imageExt(contentType, url) {
  const m = /image\/(png|jpe?g|gif|webp|bmp|svg)/.exec(contentType || '');
  if (m) return m[1] === 'jpeg' ? 'jpg' : m[1];
  const e = /\.(png|jpe?g|gif|webp|bmp|svg)(?:$|\?)/i.exec(url);
  return e ? e[1].toLowerCase() : 'png';
}

/**
 * 下載圖片原檔。圖片網站允許時才拿得到；拿不到的留下連結。
 * 回傳 [{ url, alt, path?, bytes?, name? }]，有 path 的就是存得到原檔的。
 */
export async function downloadImages(images, { signal, fetchImpl, onProgress, date = new Date() } = {}) {
  const out = [];
  const used = new Set();
  for (const [i, img] of images.slice(0, MAX_IMAGES).entries()) {
    onProgress?.(i + 1, Math.min(images.length, MAX_IMAGES));
    const r = await fetchDirect(img.url, { signal, fetchImpl, timeout: 20000 });
    if (!r || r.error || !/^image\//.test(r.contentType) || !r.bytes.length || r.bytes.length > MAX_IMAGE_BYTES) { out.push({ ...img }); continue; }
    let base = decodeURIComponent(new URL(img.url).pathname.split('/').pop() || '').replace(/\.[^.]+$/, '') || 'image';
    base = base.slice(0, 40);
    let name = attachmentName(`${base}.${imageExt(r.contentType, img.url)}`, date);
    for (let k = 2; used.has(name); k += 1) name = attachmentName(`${base}-${k}.${imageExt(r.contentType, img.url)}`, date);
    used.add(name);
    out.push({ ...img, name, path: `_attachments/${name}`, bytes: r.bytes });
  }
  for (const img of images.slice(MAX_IMAGES)) out.push({ ...img });
  return out;
}

/** 把內文裡已下載的圖片網址換成 Obsidian 的 ![[附件]] */
export function useLocalImages(markdown, saved) {
  let md = String(markdown || '');
  for (const s of saved) {
    if (!s.path) continue;
    const esc = s.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    md = md.replace(new RegExp(`!\\[[^\\]]*\\]\\(${esc}\\)`, 'g'), `![[${s.name}]]`);
  }
  return md;
}

/**
 * 組出網頁筆記的內文。
 * how：'direct'（網頁原文）、'ai'（AI 讀網頁後整理）、'link'（只有連結）
 */
export function buildWebBody({ url, title = '', content = '', images = [], videos = [], how = 'direct', note = '' }) {
  const out = [];
  out.push(`## 原始網頁\n[${(title || url).replace(/[[\]]/g, ' ')}](${url})`);
  if (how === 'ai') out.push('> 這篇是 AI 讀網頁後整理的，數字和細節以原網頁為準。');
  if (note) out.push(`> ${note}`);
  if (content.trim()) out.push(`## 內容\n${content.trim()}`);
  const shown = String(content);
  const extraImgs = images.filter((i) => !shown.includes(i.url) && !(i.name && shown.includes(i.name)));
  if (extraImgs.length) out.push(`## 圖片\n${extraImgs.map((i) => (i.path ? `![[${i.name}]]` : `![${i.alt || ''}](${i.url})`)).join('\n')}`);
  const missing = images.filter((i) => !i.path).length;
  if (images.length && missing) out.push(`> 有 ${missing} 張圖片的網站不允許下載原檔，筆記裡留的是圖片連結。`);
  if (videos.length) out.push(`## 影片\n${videos.map((v) => `![](${v})`).join('\n')}`);
  return out.join('\n\n');
}

/** 把 AI 回覆拆成「JSON 屬性」和「=====內容=====」之後的 Markdown */
export const CONTENT_MARK = '=====內容=====';
export function splitAiReply(text) {
  const s = String(text || '');
  const i = s.indexOf(CONTENT_MARK);
  const head = i >= 0 ? s.slice(0, i) : s;
  const content = i >= 0 ? s.slice(i + CONTENT_MARK.length).replace(/^\s*```(?:markdown|md)?\s*\n/, '').replace(/\n```\s*$/, '').trim() : '';
  return { head, content };
}
