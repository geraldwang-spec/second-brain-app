// 書庫：把筆記庫當成圖書館。類別就是資料夾（00_Inbox、10_Projects…），
// 點進類別會像檔案總管一樣列出子類別和筆記；可以切換「圖示」或「詳細資料」，也可以改用標籤分類。
// 類別可以新增、改名、刪除；刪除時裡面的筆記移到收件匣，不會被刪掉。
import { h, openNote, openImage, isImagePath, toast } from './ui.js';
import { vault } from './vault.js';
import { NOTE_TYPES, parseFrontmatter, splitNoteName, firstSummary, sourceSite } from './notes.js';
import { INBOX, LABELS_FILE, folderPaths, visibleFile, isBuiltIn, planCreate, planRename, planDelete } from './categories.js';

const SHELF = {
  '00_Inbox': ['📥', '收件匣', '剛收進來、還沒整理的'],
  '10_Projects': ['🎯', '專案', '有目標、有期限的事'],
  '20_Areas': ['🧭', '領域', '長期負責、要持續維護的'],
  '30_Resources': ['📖', '資源', '學到的知識、文章、參考資料'],
  '40_Archive': ['🗄️', '封存', '做完或暫時不用的'],
};
const VIEW_KEY = 'sb.library.view';

function sizeText(n) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function mountLibrary(root) {
  root.classList.add('pad');
  let mode = 'folder'; // folder | tag
  let view = localStorage.getItem(VIEW_KEY) === 'details' ? 'details' : 'icons';
  let sort = { key: 'date', dir: -1 };
  let cwd = '';        // 目前所在資料夾，'' 是書庫首頁
  let tag = '';        // 標籤模式下選到的標籤
  let filter = '';
  let labels = {};     // 預設類別的自訂顯示名稱，存在筆記庫的 .secondbrain/library.json
  let labelsLoaded = false;
  let busy = false;
  const expanded = new Set(); // 用三角形展開的類別

  const tabFolder = h('button', { class: 'tab', type: 'button', onclick: () => { mode = 'folder'; render(); } }, '📁 依資料夾');
  const tabTag = h('button', { class: 'tab', type: 'button', onclick: () => { mode = 'tag'; render(); } }, '🏷️ 依標籤');
  const viewIcons = h('button', { class: 'tab', type: 'button', title: '大圖示', onclick: () => setView('icons') }, '▦ 圖示');
  const viewDetails = h('button', { class: 'tab', type: 'button', title: '詳細資料', onclick: () => setView('details') }, '☰ 詳細資料');
  const search = h('input', { type: 'search', placeholder: '找書名（檔名）…', 'aria-label': '找書名', oninput: () => { filter = search.value.trim().toLowerCase(); render(); } });
  const body = h('div', {});
  root.append(
    h('h2', {}, '📚 書庫'),
    h('p', { class: 'muted' }, '類別就是筆記庫的資料夾。點進類別會列出裡面的筆記，點筆記就打開原文。'),
    h('div', { class: 'lib-tabs' }, tabFolder, tabTag, h('span', { class: 'sep' }), viewIcons, viewDetails, search),
    body);

  function setView(v) { view = v; localStorage.setItem(VIEW_KEY, v); render(); }

  async function loadLabels() {
    labelsLoaded = true;
    if (!vault.files.some((f) => f.path === LABELS_FILE)) { labels = {}; return; }
    try { labels = JSON.parse(new TextDecoder().decode(await vault.readBytes(LABELS_FILE))).labels || {}; } catch { labels = {}; }
    render();
  }

  const shelfName = (top) => labels[top] || SHELF[top]?.[1] || '';

  function notesMeta() {
    return vault.files.filter((f) => visibleFile(f.path)).map((f) => {
      const { date, title } = splitNoteName(f.path);
      let data = {}, summary = '';
      const t = vault.texts.get(f.path);
      if (t != null) { const p = parseFrontmatter(t); data = p.data; summary = firstSummary(p.body); }
      const tags = Array.isArray(data.tags) ? data.tags : data.tags ? [String(data.tags)] : [];
      return { path: f.path, date: date || String(data.created || ''), title, type: data.type || '', status: data.status || '', tags, summary, source: data.source, size: f.size || 0, note: /\.md$/i.test(f.path) };
    });
  }

  const byNewest = (a, b) => (b.date || '').localeCompare(a.date || '') || a.title.localeCompare(b.title, 'zh-Hant');

  function openItem(n) {
    if (n.note) openNote(n.path);
    else if (isImagePath(n.path)) openImage(n.path);
    else window.open(vault.webUrl(n.path), '_blank', 'noopener');
  }

  function fileRow(n, showFolder = false) {
    const site = sourceSite(n.source);
    const folder = n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : '';
    return h('li', {}, h('button', { class: 'file', type: 'button', title: n.path, onclick: () => openItem(n) },
      h('span', { class: 'ico', 'aria-hidden': 'true' }, n.note ? '📄' : '📎'),
      h('span', { class: 'grow' },
        h('div', { class: 't' }, n.title),
        h('div', { class: 'm' },
          n.date ? h('span', {}, n.date) : null,
          n.type ? h('span', { class: 'badge' }, NOTE_TYPES[n.type] || n.type) : null,
          site ? h('span', { class: 'badge' }, `🌐 ${site.site}`) : null,
          showFolder && folder ? h('span', {}, `📁 ${folder}`) : null,
          n.tags.slice(0, 4).map((t) => h('span', {}, `#${t}`))),
        n.summary ? h('div', { class: 'd' }, n.summary) : null)));
  }

  /** 詳細資料：像檔案總管的詳細資料清單，點欄位標題排序 */
  const typeText = (n) => NOTE_TYPES[n.type] || n.type || (n.note ? '' : '附件');
  const sortVal = {
    name: (n) => n.title, date: (n) => n.date || '', type: typeText,
    tags: (n) => n.tags.join(', '), size: (n) => n.size,
  };
  const sortItems = (items) => [...items].sort((a, b) => {
    const x = sortVal[sort.key](a), y = sortVal[sort.key](b);
    const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'zh-Hant');
    return c * sort.dir || a.title.localeCompare(b.title, 'zh-Hant');
  });

  /** 詳細資料裡的一列檔案；depth 是展開後的縮排層數 */
  function fileTr(n, depth = 0, showFolder = false) {
    const site = sourceSite(n.source);
    const folder = n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : '';
    return h('tr', { class: 'item', onclick: () => openItem(n), title: n.path },
      h('td', { class: 'c-name' },
        h('span', { class: 'tree', style: `padding-left:${depth * 22}px` }, h('span', { class: 'twisty none', 'aria-hidden': 'true' }),
          h('button', { type: 'button', class: 'linkish' }, `${n.note ? '📄' : '📎'} ${n.title}`)),
        site ? h('span', { class: 'sub' }, ` 🌐 ${site.site}`) : null,
        showFolder && folder ? h('span', { class: 'sub' }, ` 📁 ${folder}`) : null),
      h('td', { class: 'c-date' }, n.date),
      h('td', { class: 'c-type' }, typeText(n)),
      h('td', { class: 'c-tags' }, n.tags.map((t) => `#${t}`).join(' ')),
      h('td', { class: 'c-size' }, sizeText(n.size)));
  }

  /** 詳細資料：像檔案總管的詳細資料清單，點欄位標題排序 */
  function detailsTable(dirs, items, showFolder = false) {
    const cols = [['name', '名稱'], ['date', '日期'], ['type', '類型'], ['tags', '標籤'], ['size', '大小']];
    const head = h('tr', {}, cols.map(([k, label]) => h('th', { class: `c-${k}` },
      h('button', { type: 'button', onclick: () => { sort = sort.key === k ? { key: k, dir: -sort.dir } : { key: k, dir: k === 'date' || k === 'size' ? -1 : 1 }; render(); } },
        label, sort.key === k ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''))));
    const rows = [...dirs.flatMap((d) => dirRows(d, 0)), ...sortItems(items).map((n) => fileTr(n, 0, showFolder))];
    return h('div', { class: 'details-wrap' }, h('table', { class: 'details' }, h('thead', {}, head), h('tbody', {}, rows)));
  }

  /** 三角形：類別裡有子類別或檔案才顯示，點了在原地展開／收合，不會進入類別 */
  function twisty(d) {
    if (!d.path || !d.kids) return h('span', { class: 'twisty none', 'aria-hidden': 'true' });
    const open = expanded.has(d.path);
    return h('button', {
      type: 'button', class: `twisty${open ? ' open' : ''}`, 'aria-expanded': open ? 'true' : 'false',
      'aria-label': `${open ? '收合' : '展開'}「${d.path}」`, title: open ? '收合' : '展開，看子類別和裡面的資料',
      onclick: (e) => { e.stopPropagation(); open ? expanded.delete(d.path) : expanded.add(d.path); render(); },
    }, '▶');
  }

  /** 詳細資料裡的一列類別；展開時接著列出子類別（可以一層層往下展開） */
  function dirRows(d, depth) {
    const row = h('tr', { class: 'dir', onclick: d.go },
      h('td', { class: 'c-name' },
        h('span', { class: 'tree', style: `padding-left:${depth * 22}px` }, twisty(d),
          h('button', { type: 'button', class: 'linkish' }, `${d.ico} ${d.name}`))),
      h('td', { class: 'c-date' }, ''), h('td', { class: 'c-type' }, depth ? '子類別' : '類別'), h('td', { class: 'c-tags' }, ''),
      h('td', { class: 'c-size' }, `${d.count} 份`));
    if (!d.path || !expanded.has(d.path)) return [row];
    // 展開：先列子類別，再列這個類別裡的筆記和檔案
    return [row, ...d.children().flatMap((c) => dirRows(c, depth + 1)), ...sortItems(d.files()).map((n) => fileTr(n, depth + 1))];
  }

  function crumbs(parts, tools) {
    return h('div', { class: 'crumbs' }, parts.flatMap((p, i) => [
      i ? h('span', { 'aria-hidden': 'true' }, '›') : null,
      i === parts.length - 1 ? h('span', { class: 'cur' }, p.label) : h('button', { type: 'button', onclick: p.go }, p.label),
    ]), tools ? h('span', { class: 'tools' }, tools) : null);
  }

  function shelf(d) {
    const open = d.path && d.kids && expanded.has(d.path);
    return h('div', { class: `shelf${open ? ' open' : ''}` },
      h('div', { class: 'shelf-top' },
        twisty(d),
        h('button', { class: 'shelf-main', type: 'button', onclick: d.go },
          h('span', { class: 'ico', 'aria-hidden': 'true' }, d.ico),
          h('span', { class: 'nm' }, d.name),
          d.sub ? h('span', { class: 'ct' }, d.sub) : null,
          h('span', { class: 'ct' }, `${d.count} 份`))),
      open ? h('ul', { class: 'kids' },
        d.children().map((c) => h('li', {}, h('button', { type: 'button', onclick: c.go },
          `📁 ${c.name}`, h('span', { class: 'ct' }, ` ${c.count} 份`)))),
        [...d.files()].sort(byNewest).map((n) => h('li', {}, h('button', { type: 'button', title: n.path, onclick: () => openItem(n) },
          `${n.note ? '📄' : '📎'} ${n.title}`, n.date ? h('span', { class: 'ct' }, ` ${n.date}`) : null)))) : null);
  }

  function folderLabel(path) {
    const last = path.split('/').pop();
    return !path.includes('/') && SHELF[path] ? `${SHELF[path][0]} ${path} ${shelfName(path)}` : `📁 ${last}`;
  }

  function list(dirs, items, showFolder = false) {
    if (view === 'details') { if (dirs.length || items.length) body.append(detailsTable(dirs, items, showFolder)); return; }
    if (dirs.length) body.append(h('div', { class: 'shelves' }, dirs.map(shelf)));
    if (items.length) body.append(h('ul', { class: 'files' }, [...items].sort(byNewest).map((n) => fileRow(n, showFolder))));
  }

  // ---- 管理類別 ----
  async function act(fn) {
    if (busy) return;
    busy = true; render();
    try { await vault.load(true); await fn(); }
    catch (e) { toast(e.message || String(e), 5000); }
    finally { busy = false; render(); }
  }

  function addCategory() {
    const where = cwd ? `「${cwd}」裡` : '書庫';
    const name = prompt(`在${where}新增類別，名稱是？`);
    if (name == null) return;
    act(async () => {
      const { path, changes } = planCreate(vault.files, cwd, name);
      await vault.restructure(changes, `新增類別：${path}`);
      toast(`已新增類別「${path}」`);
    });
  }

  function renameCategory() {
    const path = cwd;
    if (isBuiltIn(path)) {
      const cur = shelfName(path);
      const name = prompt(`「${path}」是預設類別，資料夾名稱不能改，但可以改顯示名稱。新的顯示名稱是？（留空恢復成「${SHELF[path][1]}」）`, cur);
      if (name == null) return;
      act(async () => {
        const next = { ...labels };
        const v = name.trim().slice(0, 30);
        if (v && v !== SHELF[path][1]) next[path] = v; else delete next[path];
        await vault.restructure([{ path: LABELS_FILE, content: JSON.stringify({ labels: next }, null, 2) + '\n' }], `改類別顯示名稱：${path}`);
        labels = next;
        toast(`「${path}」現在顯示為「${shelfName(path)}」`);
      });
      return;
    }
    const name = prompt(`把「${path.split('/').pop()}」改名為？`, path.split('/').pop());
    if (name == null) return;
    act(async () => {
      const plan = planRename(vault.files, vault.texts, path, name);
      await vault.restructure(plan.changes, `類別改名：${path} → ${plan.newPath}`);
      cwd = plan.newPath;
      toast(`已改名為「${plan.newPath}」，${plan.moved} 個檔案跟著搬過去`);
    });
  }

  function deleteCategory() {
    const path = cwd;
    const count = vault.files.filter((f) => f.path.startsWith(path + '/') && visibleFile(f.path)).length;
    const msg = count
      ? `刪除類別「${path}」？\n\n裡面的 ${count} 個檔案（含子類別裡的）會移到 ${INBOX} 收件匣，不會被刪掉。`
      : `刪除空的類別「${path}」？`;
    if (!confirm(msg)) return;
    act(async () => {
      const plan = planDelete(vault.files, path);
      if (plan.clashes.length) throw new Error(`收件匣裡已經有同名的檔案：${plan.clashes.slice(0, 3).join('、')}${plan.clashes.length > 3 ? ' 等' : ''}。先把它們改名或移走再刪除這個類別。`);
      await vault.restructure(plan.changes, `刪除類別：${path}（${plan.moved} 個檔案移到 ${INBOX}）`);
      cwd = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      toast(plan.moved ? `已刪除類別「${path}」，${plan.moved} 個檔案移到收件匣` : `已刪除類別「${path}」`);
    });
  }

  /** parent 底下一層的類別，count 是裡面（含更深層）看得見的檔案數 */
  function childDirs(parent, all, known) {
    const prefix = parent ? parent + '/' : '';
    const subs = new Map();
    for (const p of known) {
      if (!p.startsWith(prefix) || p === parent) continue;
      const rest = p.slice(prefix.length);
      if (!rest.includes('/')) subs.set(rest, 0);
    }
    for (const n of all) {
      if (!n.path.startsWith(prefix)) continue;
      const rest = n.path.slice(prefix.length);
      const i = rest.indexOf('/');
      if (i >= 0) { const d = rest.slice(0, i); subs.set(d, (subs.get(d) || 0) + 1); }
    }
    return [...subs.keys()].sort((a, b) => a.localeCompare(b)).map((d) => {
      const path = prefix + d;
      const top = !parent && SHELF[d];
      return {
        path, ico: top ? SHELF[d][0] : '📁', name: top ? `${d} ${shelfName(d)}` : d, sub: top ? SHELF[d][2] : '', count: subs.get(d),
        kids: known.some((p) => p.startsWith(path + '/')) || subs.get(d) > 0,
        children: () => childDirs(path, all, known),
        files: () => all.filter((n) => n.path.startsWith(path + '/') && !n.path.slice(path.length + 1).includes('/')),
        go: () => { cwd = path; render(); },
      };
    });
  }

  function renderFolder(all) {
    const prefix = cwd ? cwd + '/' : '';
    const known = folderPaths(vault.files);
    if (cwd && !known.includes(cwd)) cwd = '';
    const here = all.filter((n) => n.path.startsWith(prefix) && !n.path.slice(prefix.length).includes('/'));

    const parts = [{ label: '📚 書庫', go: () => { cwd = ''; render(); } }];
    const segs = cwd ? cwd.split('/') : [];
    segs.forEach((_, i) => { const p = segs.slice(0, i + 1).join('/'); parts.push({ label: folderLabel(p), go: () => { cwd = p; render(); } }); });
    const tools = [
      h('button', { type: 'button', class: 'btn small', disabled: busy, onclick: addCategory }, cwd ? '＋ 子類別' : '＋ 新增類別'),
      cwd ? h('button', { type: 'button', class: 'btn small', disabled: busy, onclick: renameCategory }, isBuiltIn(cwd) ? '✎ 改顯示名稱' : '✎ 改名稱') : null,
      cwd && !isBuiltIn(cwd) ? h('button', { type: 'button', class: 'btn small danger', disabled: busy, onclick: deleteCategory }, '🗑 刪除類別') : null,
    ];
    body.append(crumbs(parts, tools));
    if (busy) body.append(h('p', { class: 'muted' }, '更新筆記庫中…'));

    const dirs = childDirs(cwd, all, known);
    list(dirs, here);
    if (cwd && !dirs.length && !here.length) body.append(h('p', { class: 'muted' }, '這個類別裡還沒有東西。上傳時在「資料夾」選這個類別，筆記就會放進來。'));
  }

  function renderTags(all) {
    const notes = all.filter((n) => n.note);
    if (!tag) {
      body.append(crumbs([{ label: '🏷️ 所有標籤' }]));
      const count = new Map();
      for (const n of notes) for (const t of n.tags) count.set(t, (count.get(t) || 0) + 1);
      const none = notes.filter((n) => !n.tags.length).length;
      const tags = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      if (!tags.length && !none) { body.append(h('p', { class: 'muted' }, '筆記還沒有標籤。')); return; }
      const dirs = tags.map(([t, c]) => ({ ico: '🏷️', name: `#${t}`, count: c, go: () => { tag = t; render(); } }));
      if (none) dirs.push({ ico: '▫️', name: '沒有標籤', count: none, go: () => { tag = '\u0000none'; render(); } });
      list(dirs, []);
      return;
    }
    const label = tag === '\u0000none' ? '沒有標籤' : `#${tag}`;
    body.append(crumbs([{ label: '🏷️ 所有標籤', go: () => { tag = ''; render(); } }, { label }]));
    const items = notes.filter((n) => (tag === '\u0000none' ? !n.tags.length : n.tags.includes(tag)));
    if (items.length) list([], items, true); else body.append(h('p', { class: 'muted' }, '沒有符合的筆記。'));
  }

  function render() {
    tabFolder.classList.toggle('on', mode === 'folder');
    tabTag.classList.toggle('on', mode === 'tag');
    viewIcons.classList.toggle('on', view === 'icons');
    viewDetails.classList.toggle('on', view === 'details');
    body.replaceChildren();
    if (!vault.configured()) { body.append(h('p', { class: 'muted' }, '先到「設定」連上筆記庫。')); return; }
    if (vault.status === 'loading' && !vault.files.length) { body.append(h('p', { class: 'muted' }, '讀取筆記庫中…')); return; }
    if (vault.status === 'error' && !vault.files.length) { body.append(h('p', { class: 'error' }, `讀取失敗：${vault.error}`)); return; }
    if (!labelsLoaded && vault.files.length) loadLabels();
    const all = notesMeta();
    if (filter) {
      const hits = all.filter((n) => `${n.path} ${n.tags.join(' ')}`.toLowerCase().includes(filter));
      body.append(crumbs([{ label: `找「${search.value.trim()}」：${hits.length} 份` }]));
      if (hits.length) list([], hits, true);
      else body.append(h('p', { class: 'muted' }, '找不到檔名或標籤符合的筆記。到「對話」可以用內容搜尋。'));
      return;
    }
    if (mode === 'folder') renderFolder(all); else renderTags(all);
  }

  vault.addEventListener('change', () => { labelsLoaded = false; render(); });
  root.addEventListener('view-shown', render);
  render();
}
