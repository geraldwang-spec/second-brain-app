// 書庫裡移動、刪除資料的規劃（不碰網路，只算出要改哪些檔案）。
// Obsidian 用檔名找 [[筆記]] 和 ![[圖片]]，檔名不變的話搬到別的類別連結也不會壞；
// 只有用「完整路徑」寫的連結（[[類別/筆記]]、[文字](類別/筆記.md)）需要跟著改。

import { isFulltext, fulltextPath } from './pdftext.js';

export const WB_DIR = '_attachments/whiteboards';

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const baseName = (p) => p.split('/').pop();
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const stem = (p) => p.replace(/\.md$/i, '');
const isNote = (p) => /\.md$/i.test(p);

/** 一段筆記文字裡所有連結的目標：[[x]]、![[x]]、[文字](x)（網址不算） */
export function linkTargets(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/!?\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)) out.push(m[1].trim());
  for (const m of String(text || '').matchAll(/!?\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const raw = m[1].split('#')[0];
    if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
    let t = raw;
    try { t = decodeURI(raw); } catch { /* 保留原樣 */ }
    out.push(t.replace(/^\.\//, ''));
  }
  return out;
}

/** 連結目標 → 筆記庫裡的檔案路徑（像 Obsidian：先找完整路徑，再找檔名） */
export function resolveTarget(files, target) {
  const t = String(target || '').replace(/^\/+/, '');
  if (!t) return null;
  const has = (p) => files.find((f) => f.path === p)?.path;
  const exact = has(t) || has(`${t}.md`);
  if (exact) return exact;
  const lower = t.toLowerCase();
  const hit = files.find((f) => {
    const p = f.path.toLowerCase();
    return p.endsWith(`/${lower}`) || p.endsWith(`/${lower}.md`) || p === lower || p === `${lower}.md`;
  });
  return hit?.path || null;
}

/** 哪些筆記連到 path（不算 skip 裡的筆記） */
export function backlinks(files, texts, path, skip = new Set()) {
  const out = [];
  for (const [p, t] of texts) {
    if (p === path || skip.has(p)) continue;
    if (linkTargets(t).some((x) => resolveTarget(files, x) === path)) out.push(p);
  }
  return out;
}

/** 把用完整路徑寫的連結從 from 改成 to */
function pathLinkRewriter(pairs) {
  const rules = pairs.flatMap(([from, to]) => [
    [new RegExp(`(\\[\\[)${escRe(stem(from))}(\\.md)?(?=[\\]|#])`, 'g'), (m, a, md) => `${a}${stem(to)}${md || ''}`],
    [new RegExp(`(\\]\\()(\\./)?${escRe(encodeURI(from))}(?=[)#])`, 'g'), (m, a) => `${a}${encodeURI(to)}`],
    [new RegExp(`(\\]\\()(\\./)?${escRe(from)}(?=[)#])`, 'g'), (m, a) => `${a}${to}`],
  ]);
  return (t) => rules.reduce((s, [re, fn]) => s.replace(re, fn), t);
}

/** 類別被搬空或刪空時，放一個 .gitkeep，類別才不會消失（git 不記錄空資料夾） */
function keepFolders(files, changes) {
  const gone = new Set(changes.filter((c) => c.delete).map((c) => c.path));
  const added = new Set(changes.filter((c) => !c.delete).map((c) => c.path));
  const folders = new Set([...gone].map(dirOf).filter((d) => d && !d.split('/').some((s) => s.startsWith('.'))));
  const extra = [];
  for (const d of folders) {
    const prefix = `${d}/`;
    const left = files.some((f) => f.path.startsWith(prefix) && !gone.has(f.path)) || [...added].some((p) => p.startsWith(prefix));
    if (!left) extra.push({ path: `${d}/.gitkeep`, content: '' });
  }
  return extra;
}

/**
 * 把幾個檔案搬到 dest 類別。檔名不變；dest 已經有同名檔案就不做。
 * 回傳 { changes, moved: [{from, to}] }，changes 給 vault.restructure 用。
 */
export function planMove(files, texts, paths, dest) {
  dest = String(dest || '').replace(/^\/+|\/+$/g, '');
  if (!dest) throw new Error('請選一個類別。');
  const moving = paths.filter((p) => dirOf(p) !== dest);
  if (!moving.length) throw new Error(`已經在「${dest}」裡了。`);
  const pairs = [];
  const taken = new Set(files.map((f) => f.path.toLowerCase()));
  for (const p of moving) taken.delete(p.toLowerCase());
  const clashes = [];
  for (const from of moving) {
    const to = `${dest}/${baseName(from)}`;
    if (taken.has(to.toLowerCase())) { clashes.push(baseName(from)); continue; }
    taken.add(to.toLowerCase());
    pairs.push([from, to]);
  }
  if (clashes.length) throw new Error(`「${dest}」裡已經有同名的檔案：${clashes.join('、')}。請先改檔名或換一個類別。`);
  const relink = pathLinkRewriter(pairs);
  const changes = [];
  const touched = new Set();
  for (const [from, to] of pairs) {
    const f = files.find((x) => x.path === from);
    const t = texts.get(from);
    const nt = t != null ? relink(t) : null;
    changes.push(nt != null && nt !== t ? { path: to, content: nt } : { path: to, sha: f?.sha });
    changes.push({ path: from, delete: true });
    touched.add(from);
  }
  for (const [p, t] of texts) {
    if (touched.has(p)) continue;
    const nt = relink(t);
    if (nt !== t) changes.push({ path: p, content: nt });
  }
  changes.push(...keepFolders(files, changes));
  return { changes, moved: pairs.map(([from, to]) => ({ from, to })) };
}

/** 白板筆記對應的白板資料檔（_attachments/whiteboards/檔名.json） */
export function whiteboardDataFor(files, notePath) {
  const p = `${WB_DIR}/${stem(baseName(notePath))}.json`;
  return files.some((f) => f.path === p) ? p : '';
}

/**
 * 刪除前的檢查：
 * - links：每個要刪的檔案被哪些（不刪的）筆記連到
 * - attachments：要刪的筆記裡用到的附件（圖片、檔案、白板資料），sharedBy 是其他還在用它的筆記
 */
export function planRemoval(files, texts, paths) {
  const del = new Set(paths);
  // PDF 全文是附屬檔，不算「別的筆記連到這裡」
  const skip = new Set([...del, ...files.map((f) => f.path).filter(isFulltext)]);
  const links = paths.map((p) => ({ path: p, from: backlinks(files, texts, p, skip) }));
  const att = new Map();
  for (const p of paths) {
    if (!isNote(p)) continue;
    for (const target of linkTargets(texts.get(p) || '')) {
      const r = resolveTarget(files, target);
      if (!r || del.has(r) || isNote(r) || att.has(r)) continue;
      const sharedBy = backlinks(files, texts, r, skip);
      att.set(r, { path: r, sharedBy });
      const ft = /\.pdf$/i.test(r) ? fulltextPath(r) : '';
      if (ft && !del.has(ft) && !att.has(ft) && files.some((f) => f.path === ft)) att.set(ft, { path: ft, sharedBy });
    }
    const wb = whiteboardDataFor(files, p);
    if (wb && !del.has(wb) && !att.has(wb)) {
      const png = wb.replace(/\.json$/, '.png');
      att.set(wb, { path: wb, sharedBy: att.get(png)?.sharedBy || [] });
    }
  }
  return { links, attachments: [...att.values()] };
}

/** 刪除要改的檔案（含必要的 .gitkeep） */
export function deleteChanges(files, paths) {
  const changes = [...new Set(paths)].filter((p) => files.some((f) => f.path === p)).map((p) => ({ path: p, delete: true }));
  return [...changes, ...keepFolders(files, changes)];
}
