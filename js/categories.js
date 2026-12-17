// 書庫的「類別」就是筆記庫的資料夾。這裡是新增、改名、刪除類別要改哪些檔案的計算，純函式，可在 Node 測試。
import { FOLDERS } from './notes.js';

export const INBOX = '00_Inbox';
export const LABELS_FILE = '.secondbrain/library.json';

/** 隱藏的資料夾（. 或 _ 開頭，例如 .obsidian、_attachments、_templates）不算類別 */
export const hiddenDir = (seg) => seg.startsWith('.') || seg.startsWith('_');

/** 這個路徑的資料夾部分都不是隱藏的（檔名本身可以是 .gitkeep） */
export function inVisibleFolder(path) {
  const segs = path.split('/');
  return segs.slice(0, -1).every((s) => !hiddenDir(s));
}

/** 檔名本身也要看得見（.gitkeep 這種佔位檔不列出來） */
export const visibleFile = (path) => inVisibleFolder(path) && !hiddenDir(path.split('/').pop());

/** 五個預設類別的圖示、名稱、說明 */
export const SHELF = {
  '00_Inbox': ['📥', '收件匣', '剛收進來、還沒整理的'],
  '10_Projects': ['🎯', '專案', '有目標、有期限的事'],
  '20_Areas': ['🧭', '領域', '長期負責、要持續維護的'],
  '30_Resources': ['📖', '資源', '學到的知識、文章、參考資料'],
  '40_Archive': ['🗄️', '封存', '做完或暫時不用的'],
};

/** 下拉選單用：類別照樹狀排好，子類別往內縮。labels 是預設類別改過的顯示名稱 */
export function folderOptions(files, labels = {}) {
  return folderPaths(files).map((path) => {
    const segs = path.split('/');
    const last = segs[segs.length - 1];
    if (segs.length === 1) {
      const sh = SHELF[path];
      return { value: path, text: sh ? `${sh[0]} ${path} ${labels[path] || sh[1]}` : `📁 ${path}` };
    }
    return { value: path, text: `${'\u3000'.repeat(segs.length - 1)}└ 📁 ${last}` };
  });
}

/** 所有看得見的資料夾路徑（含子資料夾），加上五個預設類別 */
export function folderPaths(files) {
  const set = new Set(FOLDERS);
  for (const f of files) {
    if (!inVisibleFolder(f.path)) continue;
    const segs = f.path.split('/');
    for (let i = 1; i < segs.length; i++) set.add(segs.slice(0, i).join('/'));
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

export const isBuiltIn = (path) => FOLDERS.includes(path);

/** 類別名稱檢查：去掉不能放進資料夾名稱的字元。不合法就丟錯誤，錯誤訊息給使用者看 */
export function cleanCategoryName(name) {
  const n = String(name || '').replace(/[\\/:*?"<>|#^[\]\n\r\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!n) throw new Error('類別名稱不能是空的。');
  if (hiddenDir(n)) throw new Error('類別名稱不能用「.」或「_」開頭，這種資料夾會被當成系統資料夾藏起來。');
  if (n === '.' || n === '..') throw new Error('這個名稱不能用。');
  return n;
}

/** 新增類別：git 不記錄空資料夾，所以放一個 .gitkeep 佔位 */
export function planCreate(files, parent, name) {
  const n = cleanCategoryName(name);
  const path = parent ? `${parent}/${n}` : n;
  if (folderPaths(files).some((p) => p.toLowerCase() === path.toLowerCase())) throw new Error(`已經有「${path}」這個類別了。`);
  return { path, changes: [{ path: `${path}/.gitkeep`, content: '' }] };
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 類別改名：搬移資料夾裡所有檔案（沿用原本內容，不重新上傳），
 * 筆記裡用「路徑」寫的連結（[[舊類別/筆記]]、![[舊類別/圖.png]]、[文字](舊類別/筆記.md)）也一起改。
 * Obsidian 用檔名找 [[筆記]]，檔名沒變，所以一般的 [[連結]] 本來就不會壞。
 */
export function planRename(files, texts, oldPath, newName) {
  if (isBuiltIn(oldPath)) throw new Error('五個預設類別的資料夾不能改名，網頁和 AI 分類都靠它們；可以改它的顯示名稱。');
  const parent = oldPath.includes('/') ? oldPath.slice(0, oldPath.lastIndexOf('/')) : '';
  const n = cleanCategoryName(newName);
  const newPath = parent ? `${parent}/${n}` : n;
  if (newPath === oldPath) throw new Error('名稱沒有改變。');
  if (folderPaths(files).some((p) => p.toLowerCase() === newPath.toLowerCase() && p !== oldPath)) throw new Error(`已經有「${newPath}」這個類別了。`);
  const prefix = oldPath + '/';
  const moving = files.filter((f) => f.path.startsWith(prefix));
  const relink = linkRewriter(oldPath, newPath);
  const changes = [];
  const touched = new Set();
  for (const f of moving) {
    const to = newPath + f.path.slice(oldPath.length);
    const t = texts.get(f.path);
    const nt = t != null ? relink(t) : null;
    changes.push(nt != null && nt !== t ? { path: to, content: nt } : { path: to, sha: f.sha });
    changes.push({ path: f.path, delete: true });
    touched.add(f.path);
  }
  for (const [p, t] of texts) {
    if (touched.has(p)) continue;
    const nt = relink(t);
    if (nt !== t) changes.push({ path: p, content: nt });
  }
  return { newPath, moved: moving.filter((f) => visibleFile(f.path)).length, changes };
}

function linkRewriter(oldPath, newPath) {
  const wiki = new RegExp(`(\\[\\[)${escRe(oldPath)}/`, 'g');
  const md = new RegExp(`(\\]\\()(?:\\./)?${escRe(encodeURI(oldPath))}/`, 'g');
  const mdRaw = new RegExp(`(\\]\\()(?:\\./)?${escRe(oldPath)}/`, 'g');
  return (t) => t.replace(wiki, `$1${newPath}/`).replace(md, `$1${encodeURI(newPath)}/`).replace(mdRaw, `$1${newPath}/`);
}

/**
 * 刪除類別：不刪筆記，把裡面（含子資料夾）的檔案都移到收件匣，資料夾就會消失。
 * 收件匣裡已經有同名檔案時不做，回傳 clashes 讓使用者先處理。
 */
export function planDelete(files, folder) {
  if (isBuiltIn(folder)) throw new Error('五個預設類別不能刪除。');
  const prefix = folder + '/';
  const inside = files.filter((f) => f.path.startsWith(prefix));
  const taken = new Set(files.filter((f) => f.path.startsWith(INBOX + '/') && !f.path.slice(INBOX.length + 1).includes('/')).map((f) => f.path.split('/').pop()));
  const changes = [];
  const clashes = [];
  let moved = 0;
  for (const f of inside) {
    changes.push({ path: f.path, delete: true });
    const name = f.path.split('/').pop();
    if (!visibleFile(f.path)) continue; // .gitkeep 之類的佔位檔直接刪
    if (taken.has(name)) { clashes.push(name); continue; }
    taken.add(name);
    changes.push({ path: `${INBOX}/${name}`, sha: f.sha });
    moved++;
  }
  return { moved, clashes, changes };
}
