// 引用定位：點回答裡的 [7] 時，找出那段來源在原文裡的位置。
// 這個檔案不碰 DOM，瀏覽器和測試都能用。

/** 去掉所有空白，用來比對（PDF 讀出來的換行和筆記排版常常不一樣） */
export const squash = (s) => String(s || '').replace(/\s+/g, '');

/** Markdown 轉成純文字，大致等於畫面上看到的字 */
export function plainOf(md) {
  return String(md || '')
    .replace(/```[^\n]*\n?/g, '')
    .replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, '📎 $1')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, name, alias) => (alias || name).trim())
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/^\s{0,3}>\s?\[!(\w+)\][ \t]*/gm, '')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/gm, '')
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/gm, '')
    .replace(/\|/g, ' ')
    .replace(/(\*\*|__|\*|_|~~|`)/g, '')
    .replace(/\\([\\#*_`[\]>])/g, '$1');
}

/** PDF 全文的段落小標「第 12 頁」→ 12 */
export function pageOfHeading(heading) {
  const m = /第\s*(\d+)\s*頁/.exec(String(heading || ''));
  return m ? +m[1] : null;
}

/** PDF 全文裡，行首的 # 存的時候加了反斜線，比對前拿掉 */
const unescapePdf = (s) => String(s || '').replace(/^\\#/gm, '#');

/**
 * 在一頁純文字裡找出引用的那段。忽略空白差異。
 * 回傳原文裡的 { start, end }，找不到回傳 null。
 */
export function findRange(raw, quote) {
  raw = String(raw || '');
  const q = squash(unescapePdf(quote));
  if (!q) return null;
  // 壓掉空白後的位置 → 原文位置
  const map = [];
  let flat = '';
  for (let i = 0; i < raw.length; i++) if (!/\s/.test(raw[i])) { map.push(i); flat += raw[i]; }
  const toRange = (a, len) => ({ start: map[a], end: map[Math.min(a + len, map.length) - 1] + 1 });
  let at = flat.indexOf(q);
  if (at >= 0) return toRange(at, q.length);
  // 筆記改過一點點：用開頭或結尾的一小段找位置，長度照引用的長度
  for (const n of [40, 20]) {
    if (q.length < n && n !== 20) continue;
    const k = Math.min(n, q.length);
    at = flat.indexOf(q.slice(0, k));
    if (at >= 0) return toRange(at, q.length);
    at = flat.indexOf(q.slice(-k));
    if (at >= 0) { const s = Math.max(0, at + k - q.length); return toRange(s, at + k - s); }
  }
  return null;
}

/**
 * 在筆記畫面的段落裡找出引用的那幾段。
 * blocks：畫面上每個段落（段落、清單項目、表格格子、小標…）的文字，照順序。
 * 回傳 { first, marks }：first 是要捲過去的段落（有小標時是小標），marks 是要標示的段落。
 */
export function matchBlocks(blocks, chunk, heading = '', isHeading = () => false) {
  // 兩邊都拿掉粗體、底線這類記號再比，例如 limit_req 和 **粗體**
  const flat = (x) => squash(x).replace(/[*_~`]/g, '');
  const q = flat(plainOf(chunk));
  const norm = blocks.map(flat);
  const hq = flat(plainOf(heading));
  // 有小標時，從那個小標後面開始找，避免同樣的字在別處先被找到
  let from = 0;
  let headAt = -1;
  if (hq) {
    const k = norm.findIndex((t, i) => isHeading(i) && t === hq);
    if (k >= 0) { from = k + 1; headAt = k; }
  }
  const head = q.slice(0, 12);
  const hit = (t) => t.length > 0 && (q.includes(t) || (head.length >= 6 && t.includes(head)));
  const search = (start) => {
    for (let i = start; i < norm.length; i++) {
      const t = norm[i];
      // 太短的段落（例如一個字）容易撞到，不當起點
      if (!hit(t) || (t.length < 4 && t !== q)) continue;
      const marks = [i];
      for (let j = i + 1; j < norm.length; j++) {
        if (!norm[j]) continue;
        if (isHeading(j) || !q.includes(norm[j])) break;
        marks.push(j);
      }
      return marks;
    }
    return null;
  };
  const marks = (q && (search(from) || (from ? search(0) : null))) || [];
  if (!marks.length) return { first: headAt >= 0 ? headAt : -1, marks };
  return { first: headAt >= 0 && headAt === marks[0] - 1 ? headAt : marks[0], marks };
}
