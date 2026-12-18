// 筆記格式工具：Properties（frontmatter）、檔名、模板。純函式，可在 Node 測試。

export const NOTE_TYPES = {
  note: '一般筆記',
  pitfall: '踩坑紀錄',
  learning: '學習心得',
  article: '文章摘錄',
  whiteboard: '手寫白板',
  file: '上傳檔案',
  news: '每日新聞',
};

export const FOLDERS = ['00_Inbox', '10_Projects', '20_Areas', '30_Resources', '40_Archive'];

const TYPE_SECTIONS = {
  note: ['## 內容'],
  pitfall: ['## 情境', '## 問題', '## 原因', '## 解法', '## 下次怎麼避免'],
  learning: ['## 學到什麼', '## 我的理解', '## 可以怎麼用'],
  article: ['## 重點摘錄', '## 我的想法'],
  whiteboard: ['## 白板'],
  file: ['## 檔案'],
  news: ['## 社會', '## 經濟', '## 科技'],
};

const pad = (n) => String(n).padStart(2, '0');

/** 用使用者所在時區的日期（瀏覽器本地時間） */
export function today(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function timestamp(d = new Date()) {
  return `${today(d)}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** 去掉檔名不能用的字元，避免 Obsidian 連結失效 */
export function safeTitle(title) {
  const t = String(title || '')
    .replace(/[\\/:*?"<>|#^[\]\n\r\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return t || '未命名';
}

/** 檔名格式：YYYY-MM-DD 關鍵字標題.md */
export function noteFileName(title, date = new Date()) {
  return `${today(date)} ${safeTitle(title)}.md`;
}

export function attachmentName(originalName, date = new Date()) {
  const dot = originalName.lastIndexOf('.');
  const ext = dot > 0 ? originalName.slice(dot).toLowerCase().replace(/[^.a-z0-9]/g, '') : '';
  const base = safeTitle(dot > 0 ? originalName.slice(0, dot) : originalName);
  return `${timestamp(date)} ${base}${ext}`;
}

export function parseTags(input) {
  if (Array.isArray(input)) return input.map((t) => String(t).trim()).filter(Boolean);
  return String(input || '')
    .split(/[,，、\s]+/)
    .map((t) => t.replace(/^#/, '').trim())
    .filter(Boolean);
}

function yamlValue(v) {
  if (Array.isArray(v)) return `[${v.map(yamlScalar).join(', ')}]`;
  return yamlScalar(v);
}
function yamlScalar(v) {
  const s = String(v ?? '');
  if (s === '') return '';
  if (/^[\w\u4e00-\u9fff\u3400-\u4dbf.\-/ ]+$/.test(s) && !/^\s|\s$/.test(s) && !/^(true|false|null|yes|no)$/i.test(s)) return s;
  return JSON.stringify(s);
}

/** 解析開頭的 Properties。只處理常見的簡單 YAML（key: value、[a, b]、- a 清單）。 */
export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { data: {}, body: text };
  const data = {};
  let lastKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && lastKey) {
      if (!Array.isArray(data[lastKey])) data[lastKey] = [];
      data[lastKey].push(unquote(item[1]));
      continue;
    }
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    lastKey = kv[1];
    const raw = kv[2].trim();
    if (raw.startsWith('[') && raw.endsWith(']')) {
      data[lastKey] = raw.slice(1, -1).split(',').map((s) => unquote(s.trim())).filter(Boolean);
    } else {
      data[lastKey] = unquote(raw);
    }
  }
  return { data, body: text.slice(m[0].length) };
}
function unquote(s) {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    try { return t.startsWith('"') ? JSON.parse(t) : t.slice(1, -1); } catch { return t.slice(1, -1); }
  }
  return t;
}

/**
 * 組出一篇符合模板的筆記。
 * summary：三行摘要（陣列），body：主要內容，related：相關筆記名稱（不含 .md）
 */
export function buildNote({ type = 'note', status = 'inbox', tags = [], source = '', summary = [], body = '', related = [], date = new Date() }) {
  const lines = summary.slice(0, 3);
  while (lines.length < 3) lines.push('');
  const fm = [
    '---',
    `type: ${yamlValue(type)}`,
    `status: ${yamlValue(status)}`,
    `tags: ${yamlValue(parseTags(tags))}`,
    `created: ${today(date)}`,
    `source: ${yamlValue(source)}`,
    '---',
  ].join('\n');
  const sum = ['> [!summary] 三行摘要', ...lines.map((l, i) => `> ${i + 1}. ${String(l).replace(/\n/g, ' ').trim()}`)].join('\n');
  let content = String(body || '').trim();
  if (!content) content = (TYPE_SECTIONS[type] || TYPE_SECTIONS.note).join('\n\n') + '\n';
  else if (!/^#{1,6}\s/m.test(content.split('\n')[0])) content = `${(TYPE_SECTIONS[type] || TYPE_SECTIONS.note)[0]}\n${content}`;
  const rel = related.length ? related.map((r) => `- [[${r}]]`).join('\n') : '- ';
  return `${fm}\n${sum}\n\n${content}\n\n## 相關筆記\n${rel}\n`;
}

/** 檔案在筆記庫內的路徑轉成 Obsidian 連結名稱（不含 .md、不含資料夾） */
export function linkName(path) {
  return path.split('/').pop().replace(/\.md$/i, '');
}

export function isIndexable(path) {
  if (!/\.(md|markdown|txt)$/i.test(path)) return false;
  return !path.split('/').some((seg) => seg.startsWith('.') || seg === '_templates');
}

/**
 * 從 source 屬性找出網址，回傳 { url, site }；不是網址（例如「Claude 對話」）就回傳 null。
 * site 是去掉 www. 的網域，例如 developer.mozilla.org。
 */
export function sourceSite(source) {
  const s = Array.isArray(source) ? source.join(' ') : String(source || '');
  const m = s.match(/https?:\/\/[^\s<>"'）)\]]+/i);
  if (!m) return null;
  try {
    const u = new URL(m[0]);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return { url: u.href, site: u.hostname.replace(/^www\./i, '') };
  } catch { return null; }
}

/** 檔名拆成日期和標題：「2026-12-17 openssl 加密 token.md」→ { date, title } */
export function splitNoteName(path) {
  const name = linkName(path);
  const m = name.match(/^(\d{4}-\d{2}-\d{2})(?:-\d{6})?\s+(.*)$/);
  return m ? { date: m[1], title: m[2] || name } : { date: '', title: name };
}

/** 筆記的第一句摘要：優先用三行摘要的第一行，沒有就用內文第一段 */
export function firstSummary(body) {
  const lines = String(body || '').split('\n');
  for (const raw of lines) {
    const l = raw.trim();
    const m = l.match(/^>\s*\d+[.、]\s*(.+)$/);
    if (m && m[1].trim()) return m[1].trim();
  }
  for (const raw of lines) {
    const l = raw.trim();
    if (!l || /^#|^>\s*\[!|^---|^!\[\[|^- \[\[|^```/.test(l)) continue;
    const t = l.replace(/^>\s*/, '').replace(/^[-*]\s+/, '').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a).trim();
    if (t) return t.slice(0, 120);
  }
  return '';
}

/** 每日新聞（GitHub Actions 自動存的）：type 是 news，或放在「新聞」資料夾裡 */
export function isNewsDoc(doc) {
  return doc?.type === 'news' || /(^|\/)新聞\//.test(doc?.path || '');
}
