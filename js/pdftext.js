// PDF 全文：把整份 PDF 的文字讀出來，存成一份可以搜尋的 Markdown。
// 筆記本身只放摘要和連結，全文放在 _attachments/fulltext/，對話查詢會搜尋全文。
// 這個檔案不碰 DOM，瀏覽器和測試都能用；pdf.js 由呼叫的人傳進來。

export const FT_DIR = '_attachments/fulltext';
export const MAX_PAGES = 3000;
export const MAX_CHARS = 8_000_000;

const PAGE_RE = /^### 第 (\d+) 頁[ \t]*$/;
const base = (p) => p.split('/').pop();
const stem = (p) => base(p).replace(/\.[^.]+$/, '');

export const isFulltext = (path) => path.startsWith(`${FT_DIR}/`);
/** 這個 PDF 的全文檔位置 */
export const fulltextPath = (pdfPath) => `${FT_DIR}/${stem(pdfPath)} 全文.md`;

/** pdf.js 一頁的文字項目接成文字 */
export function pageText(items) {
  let s = '';
  for (const it of items) {
    if (typeof it.str !== 'string') continue;
    s += it.str;
    if (it.hasEOL) s += '\n';
  }
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 讀出整份 PDF 的文字。
 * 回傳 { pages: [{ n, text }], numPages, truncated }
 */
export async function extractPdf(pdfjs, bytes, { onProgress, maxPages = MAX_PAGES, maxChars = MAX_CHARS, signal } = {}) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const pages = [];
  let total = 0;
  const last = Math.min(doc.numPages, maxPages);
  try {
    for (let n = 1; n <= last; n++) {
      if (signal?.aborted) throw new Error('已取消');
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      page.cleanup?.();
      const text = pageText(tc.items);
      if (text) { pages.push({ n, text }); total += text.length; }
      if (n % 10 === 0 || n === last) onProgress?.(n, doc.numPages);
      if (total >= maxChars) return { pages, numPages: doc.numPages, truncated: true, lastPage: n };
    }
  } finally { doc.destroy?.(); }
  return { pages, numPages: doc.numPages, truncated: last < doc.numPages, lastPage: last };
}

/** 頁面文字裡如果有行首 #，避免被當成小標 */
const safeLine = (l) => (/^#/.test(l) ? `\\${l}` : l);

/** 全文檔的內容 */
export function buildFulltext({ title, notePath, pdfPath, pages, numPages, truncated = false, lastPage }) {
  const noteName = stem(notePath);
  const head = [
    '---',
    'type: fulltext',
    `title: ${JSON.stringify(`${title}（PDF 全文）`)}`,
    `note: ${JSON.stringify(`[[${noteName}]]`)}`,
    `file: ${JSON.stringify(`[[${base(pdfPath)}]]`)}`,
    `pages: ${numPages}`,
    '---',
    `這是 [[${noteName}]] 的 PDF 全文，從 PDF 自動讀出來，方便對話查詢搜尋。表格和圖裡的字可能排版會亂，以 PDF 原檔為準。`,
  ];
  if (truncated) head.push(`\n（全文太長，只讀到第 ${lastPage} 頁。）`);
  const body = pages.map((p) => `### 第 ${p.n} 頁\n${p.text.split('\n').map(safeLine).join('\n')}`).join('\n\n');
  return `${head.join('\n')}\n\n${body}\n`;
}

/** 筆記裡關於全文的段落 */
export function fulltextSection({ ftPath, numPages, pagesWithText, truncated = false, lastPage }) {
  if (!pagesWithText) return '## 全文\n這個 PDF 讀不到文字，可能是掃描檔或圖片，對話查詢搜不到裡面的內容。';
  const name = stem(ftPath);
  const extra = truncated ? `（太長，只讀到第 ${lastPage} 頁）` : '';
  return `## 全文\nPDF 共 ${numPages} 頁，全文${extra}放在 [[${name}]]，對話查詢會搜尋全文。`;
}

/**
 * 把舊筆記的「## 原文擷取」換成「## 全文」段落；沒有原文擷取就接在「## 檔案」後面。
 */
export function attachFulltextToNote(noteText, section) {
  const lines = noteText.split('\n');
  const start = lines.findIndex((l) => /^##\s+(原文擷取|全文)\s*$/.test(l));
  if (start >= 0) {
    let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
    if (end < 0) end = lines.length;
    // 原文擷取到檔尾的情況，保留最後的空行
    return [...lines.slice(0, start), ...section.split('\n'), '', ...lines.slice(end)].join('\n').replace(/\n{3,}/g, '\n\n');
  }
  const file = lines.findIndex((l) => /^##\s+檔案\s*$/.test(l));
  if (file >= 0) {
    let end = lines.findIndex((l, i) => i > file && /^##\s/.test(l));
    if (end < 0) end = lines.length;
    return [...lines.slice(0, end), '', ...section.split('\n'), '', ...lines.slice(end)].join('\n').replace(/\n{3,}/g, '\n\n');
  }
  return `${noteText.replace(/\s*$/, '')}\n\n${section}\n`;
}

/** 全文檔拆成一頁一頁：[{ n, text }] */
export function splitPages(md) {
  const pages = [];
  let cur = null;
  for (const line of md.split('\n')) {
    const m = PAGE_RE.exec(line);
    if (m) { cur = { n: +m[1], lines: [] }; pages.push(cur); }
    else if (cur) cur.lines.push(line);
  }
  return pages.map((p) => ({ n: p.n, text: p.lines.join('\n').trim() }));
}

/** 找出含有這段文字的那一頁 */
export function findPage(pages, text) {
  const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
  const probe = norm(text).slice(0, 60);
  if (!probe) return pages[0] || null;
  return pages.find((p) => norm(p.text).includes(probe))
    || pages.find((p) => norm(p.text).includes(probe.slice(0, 20)))
    || pages[0] || null;
}

/**
 * 筆記庫裡還沒有全文的 PDF：[{ pdfPath, notePath, title }]
 * 只算有筆記嵌入（![[x.pdf]]）的 PDF。
 */
export function pdfsWithoutFulltext(files, texts) {
  const have = new Set(files.map((f) => f.path));
  const byName = new Map();
  for (const f of files) if (/\.pdf$/i.test(f.path)) byName.set(base(f.path), f.path);
  const out = [];
  const seen = new Set();
  for (const [path, text] of texts) {
    if (!/\.md$/i.test(path) || isFulltext(path) || text.includes('這個 PDF 讀不到文字')) continue;
    for (const m of text.matchAll(/!?\[\[([^\]|#]+\.pdf)(?:[|#][^\]]*)?\]\]/gi)) {
      const target = m[1].trim();
      const pdf = have.has(target) ? target : byName.get(base(target));
      if (!pdf || seen.has(pdf) || have.has(fulltextPath(pdf))) continue;
      seen.add(pdf);
      out.push({ pdfPath: pdf, notePath: path, title: stem(path).replace(/^\d{4}-\d{2}-\d{2}(?:-\d{6})?\s+/, '') });
    }
  }
  return out;
}
