// 筆記搜尋：把筆記切成段落，用 BM25 排序。中文用單字＋雙字詞（bigram），英文用單字。純函式。
import { parseFrontmatter, linkName } from './notes.js';

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;
const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'and', 'or', 'is', 'are', 'in', 'on', 'for', 'with', 'how', 'what',
  '的', '了', '是', '我', '你', '在', '有', '和', '嗎', '呢', '吧', '啊', '也', '都', '就', '要', '這', '那', '之', '與', '及', '怎', '麼', '什', '請', '一', '個']);

export function tokenize(text) {
  const out = [];
  const s = String(text || '').toLowerCase();
  const re = /[a-z0-9][a-z0-9_.+#-]*|[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]+/g;
  let m;
  while ((m = re.exec(s))) {
    const w = m[0];
    if (CJK.test(w[0])) {
      const chars = [...w];
      for (let i = 0; i < chars.length; i++) {
        if (!STOP.has(chars[i])) out.push(chars[i]);
        if (i + 1 < chars.length) out.push(chars[i] + chars[i + 1]);
      }
    } else {
      const t = w.replace(/[.\-]+$/, '');
      if (t && !STOP.has(t)) out.push(t);
      // 讓 "nginx.conf" 也能被 "nginx" 找到
      if (/[._-]/.test(t)) for (const part of t.split(/[._-]+/)) if (part && part !== t && !STOP.has(part)) out.push(part);
    }
  }
  return out;
}

/** 依標題切段，太長的段落再依字數切開。回傳 [{heading, text, line}] */
export function chunkMarkdown(body, maxChars = 900) {
  const lines = body.split(/\r?\n/);
  const chunks = [];
  let heading = '';
  let buf = [];
  let start = 1;
  let atHeading = false;
  const flush = () => {
    const text = buf.join('\n').trim();
    if (text) {
      if (text.length <= maxChars) chunks.push({ heading, text, line: start });
      else {
        const paras = text.split(/\n{2,}/);
        let cur = '';
        for (const p of paras) {
          if ((cur + '\n\n' + p).length > maxChars && cur) { chunks.push({ heading, text: cur.trim(), line: start }); cur = ''; }
          if (p.length > maxChars) {
            // 很長的段落（例如 PDF 一整頁）：照行切，不要切在字中間
            let part = '';
            for (const ln of p.split('\n')) {
              if (part && (part + '\n' + ln).length > maxChars) { chunks.push({ heading, text: part, line: start }); part = ''; }
              if (ln.length > maxChars) { for (let i = 0; i < ln.length; i += maxChars) chunks.push({ heading, text: ln.slice(i, i + maxChars), line: start }); }
              else part += (part ? '\n' : '') + ln;
            }
            if (part.trim()) chunks.push({ heading, text: part.trim(), line: start });
          } else cur += (cur ? '\n\n' : '') + p;
        }
        if (cur.trim()) chunks.push({ heading, text: cur.trim(), line: start });
      }
    }
    buf = [];
  };
  lines.forEach((ln, i) => {
    const h = /^(#{1,6})\s+(.*)$/.exec(ln);
    if (h) { flush(); heading = h[2].trim(); start = i + 1; atHeading = true; }
    else { if (!buf.length && !atHeading) start = i + 1; atHeading = false; buf.push(ln); }
  });
  flush();
  return chunks;
}

/** 由一篇筆記產生可索引的文件 */
export function docsFromNote(path, text) {
  const { data, body } = parseFrontmatter(text);
  const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : linkName(path);
  const tags = Array.isArray(data.tags) ? data.tags : data.tags ? [data.tags] : [];
  const meta = { path, title, tags, type: data.type || '', status: data.status || '', created: data.created || '', source: Array.isArray(data.source) ? data.source.join(' ') : (data.source || '') };
  const chunks = chunkMarkdown(body);
  if (!chunks.length) chunks.push({ heading: '', text: body.trim() || title, line: 1 });
  return chunks.map((c, i) => ({ ...meta, id: `${path}#${i}`, heading: c.heading, text: c.text, line: c.line }));
}

export class SearchIndex {
  constructor() { this.docs = []; this.df = new Map(); this.avgLen = 1; }

  build(docs) {
    this.docs = docs.map((d) => {
      const titleToks = tokenize(`${d.title} ${d.tags.join(' ')} ${d.heading}`);
      const bodyToks = tokenize(d.text);
      const tf = new Map();
      for (const t of bodyToks) tf.set(t, (tf.get(t) || 0) + 1);
      for (const t of titleToks) tf.set(t, (tf.get(t) || 0) + 3); // 標題、標籤、小標的字權重較高
      return { ...d, tf, len: bodyToks.length + titleToks.length };
    });
    this.df = new Map();
    for (const d of this.docs) for (const t of d.tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
    this.avgLen = this.docs.reduce((a, d) => a + d.len, 0) / Math.max(1, this.docs.length);
    return this;
  }

  search(query, { limit = 8, k1 = 1.4, b = 0.75 } = {}) {
    const q = [...new Set(tokenize(query))];
    if (!q.length || !this.docs.length) return [];
    const N = this.docs.length;
    const scored = [];
    for (const d of this.docs) {
      let s = 0;
      let hits = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        hits++;
        const df = this.df.get(t) || 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / this.avgLen)));
      }
      if (s > 0) scored.push({ doc: d, score: s * (0.5 + hits / q.length) });
    }
    scored.sort((a, c) => c.score - a.score);
    // 同一篇筆記最多取 2 段，讓結果涵蓋更多筆記
    const perFile = new Map();
    const out = [];
    for (const r of scored) {
      const n = perFile.get(r.doc.path) || 0;
      if (n >= 2) continue;
      perFile.set(r.doc.path, n + 1);
      out.push(r);
      if (out.length >= limit) break;
    }
    return out;
  }
}

/** 取出段落中最接近查詢的一小段，當作預覽 */
export function snippet(text, query, len = 140) {
  const toks = tokenize(query).filter((t) => t.length > 1 || !CJK.test(t));
  const lower = text.toLowerCase();
  let pos = -1;
  for (const t of toks) { pos = lower.indexOf(t); if (pos >= 0) break; }
  if (pos < 0) return text.slice(0, len) + (text.length > len ? '…' : '');
  const start = Math.max(0, pos - Math.floor(len / 3));
  return (start > 0 ? '…' : '') + text.slice(start, start + len) + (start + len < text.length ? '…' : '');
}

/** 幾份搜尋結果合在一起（依名次加分），同一段只留一次 */
export function fuseHits(lists, limit = 8) {
  const score = new Map();
  const byId = new Map();
  for (const list of lists) list.forEach((x, rank) => {
    byId.set(x.doc.id, byId.get(x.doc.id) || x);
    score.set(x.doc.id, (score.get(x.doc.id) || 0) + 1 / (60 + rank));
  });
  return [...byId.values()].sort((a, b) => score.get(b.doc.id) - score.get(a.doc.id)).slice(0, limit);
}
