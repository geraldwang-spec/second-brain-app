// 書庫：把筆記庫當成圖書館。類別就是資料夾（00_Inbox、10_Projects…），
// 點進類別會像檔案總管一樣列出子類別和筆記；可以切換「圖示」或「詳細資料」，也可以改用標籤分類。
// 類別可以新增、改名、刪除；刪除時裡面的筆記移到收件匣，不會被刪掉。
import { h, openNote, openImage, isImagePath, toast } from './ui.js';
import { vault } from './vault.js';
import { NOTE_TYPES, parseFrontmatter, splitNoteName, firstSummary, sourceSite } from './notes.js';
import { INBOX, LABELS_FILE, SHELF, folderPaths, folderOptions, cleanCategoryName, visibleFile, isBuiltIn, planCreate, planRename, planDelete } from './categories.js';
import { planMove, planRemoval, deleteChanges, whiteboardDataFor } from './fileops.js';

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
  let selecting = false;      // 選取多筆模式
  const selected = new Set(); // 選到的檔案路徑
  let shown = [];             // 這一頁列出來的檔案（全選用）
  let suppressClick = false;  // 長按之後放開，不要當成點一下
  let lastTouch = false;

  const tabFolder = h('button', { class: 'tab', type: 'button', onclick: () => { mode = 'folder'; render(); } }, '📁 依資料夾');
  const tabTag = h('button', { class: 'tab', type: 'button', onclick: () => { mode = 'tag'; render(); } }, '🏷️ 依標籤');
  const viewIcons = h('button', { class: 'tab', type: 'button', title: '大圖示', onclick: () => setView('icons') }, '▦ 圖示');
  const viewDetails = h('button', { class: 'tab', type: 'button', title: '詳細資料', onclick: () => setView('details') }, '☰ 詳細資料');
  const search = h('input', { type: 'search', placeholder: '找書名（檔名）…', 'aria-label': '找書名', oninput: () => { filter = search.value.trim().toLowerCase(); render(); } });
  const selectBtn = h('button', { class: 'tab', type: 'button', title: '選幾份資料一起移動或刪除', onclick: () => (selecting ? stopSelect() : startSelect()) }, '☑ 選取');
  const body = h('div', {});
  const selBar = h('div', { class: 'sel-bar', hidden: true, role: 'toolbar', 'aria-label': '選取的資料' });
  root.append(
    h('h2', {}, '📚 書庫'),
    h('p', { class: 'muted' }, '類別就是筆記庫的資料夾。點進類別會列出裡面的筆記，點筆記就打開原文。按每筆資料右邊的「⋯」可以移動或刪除；按「☑ 選取」（手機也可以長按資料）能一次選好幾份。'),
    h('div', { class: 'lib-tabs' }, tabFolder, tabTag, h('span', { class: 'sep' }), viewIcons, viewDetails, selectBtn, search),
    body, selBar);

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

  // ---- 選取、移動、刪除 ----
  function onItem(n) {
    if (suppressClick) { suppressClick = false; return; }
    if (selecting) { selected.has(n.path) ? selected.delete(n.path) : selected.add(n.path); render(); }
    else openItem(n);
  }
  function startSelect(path) { selecting = true; if (path) selected.add(path); render(); }
  function stopSelect() { selecting = false; selected.clear(); render(); }
  const checkMark = (n) => (selecting ? h('span', { class: `sel${selected.has(n.path) ? ' on' : ''}`, 'aria-hidden': 'true' }, selected.has(n.path) ? '✓' : '') : null);
  const moreBtn = (n) => (selecting ? null : h('button', {
    type: 'button', class: 'more', 'aria-label': `「${n.title}」的動作：移動、刪除`, title: '移動、刪除',
    onclick: (e) => { e.stopPropagation(); itemMenu(n); },
  }, '⋯'));
  /** 手機長按：進入選取模式並選這一筆；電腦按右鍵：打開動作選單 */
  function pressable(el, n) {
    let timer = null, x = 0, y = 0;
    const cancel = () => { clearTimeout(timer); timer = null; };
    el.addEventListener('pointerdown', (e) => {
      lastTouch = e.pointerType !== 'mouse';
      if (selecting || (e.button || 0) > 0) return;
      x = e.clientX; y = e.clientY;
      timer = setTimeout(() => {
        timer = null; suppressClick = true; setTimeout(() => { suppressClick = false; }, 600);
        navigator.vibrate?.(15);
        startSelect(n.path);
      }, 550);
    });
    el.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - x, e.clientY - y) > 10) cancel(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => el.addEventListener(t, cancel));
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!lastTouch && !selecting) itemMenu(n); });
    return el;
  }

  function sheet(title, children, cls = '') {
    const dlg = h('dialog', { class: `note-dialog save-dialog ${cls}`, 'aria-label': title },
      h('header', {}, h('strong', {}, title), h('button', { type: 'button', class: 'icon-btn', 'aria-label': '關閉', onclick: () => close() }, '✕')),
      h('div', { class: 'save-body' }, children));
    const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    return { dlg, close };
  }

  function itemMenu(n) {
    const { close } = sheet(n.title, [
      h('p', { class: 'muted small' }, n.path),
      h('div', { class: 'menu-list' },
        h('button', { type: 'button', class: 'btn', onclick: () => { close(); openItem(n); } }, n.note ? '📖 打開' : isImagePath(n.path) ? '🖼️ 看原圖' : '📎 打開'),
        h('button', { type: 'button', class: 'btn', onclick: () => { close(); askMove([n.path]); } }, '📂 移動到…'),
        h('button', { type: 'button', class: 'btn danger', onclick: () => { close(); askDelete([n.path]); } }, '🗑 刪除'),
        h('button', { type: 'button', class: 'btn', onclick: () => { close(); startSelect(n.path); } }, '☑ 選取多筆')),
    ], 'item-menu');
  }

  const names = (paths, max = 6) => {
    const list = paths.slice(0, max).map((p) => h('li', {}, `${/\.md$/i.test(p) ? '📄' : '📎'} ${p.split('/').pop().replace(/\.md$/i, '')}`));
    if (paths.length > max) list.push(h('li', { class: 'muted' }, `…還有 ${paths.length - max} 份`));
    return h('ul', { class: 'pick-list' }, list);
  };

  function askMove(paths) {
    paths = paths.filter((p) => vault.exists(p));
    if (!paths.length) return;
    const dirs = [...new Set(paths.map((p) => p.slice(0, p.lastIndexOf('/'))))];
    const folder = h('select', { 'aria-label': '移到哪個類別' });
    const fill = (want) => {
      const opts = folderOptions(vault.files, labels);
      if (want && !opts.some((o) => o.value === want)) opts.push({ value: want, text: `${'\u3000'.repeat(want.split('/').length - 1)}└ 📁 ${want.split('/').pop()}（新）` });
      folder.replaceChildren(...opts.map((o) => h('option', { value: o.value }, o.text)));
      folder.value = opts.some((o) => o.value === want) ? want : INBOX;
    };
    fill(dirs.length === 1 ? dirs[0] : cwd || INBOX);
    const err = h('p', { class: 'error', role: 'alert' });
    const where = h('p', { class: 'muted small' });
    const preview = () => { err.textContent = ''; where.textContent = `會把 ${paths.length} 份資料移到「${folder.value}」，檔名不變，連結和圖片照樣能用。`; };
    folder.addEventListener('change', preview);
    const addSub = h('button', { type: 'button', class: 'btn small', onclick: () => {
      const name = prompt(`在「${folder.value}」底下新增子類別，名稱是？`);
      if (name == null) return;
      try { fill(`${folder.value}/${cleanCategoryName(name)}`); preview(); } catch (e) { err.textContent = e.message; }
    } }, '＋ 新子類別');
    preview();
    const { close } = sheet(`移動 ${paths.length} 份資料`, [
      names(paths),
      h('label', {}, '移到', h('div', { class: 'row' }, folder, addSub)),
      where, err,
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'btn', onclick: () => close() }, '取消'),
        h('button', { type: 'button', class: 'btn primary', onclick: () => {
          try { planMove(vault.files, vault.texts, paths, folder.value); } catch (e) { err.textContent = e.message; return; }
          const dest = folder.value;
          close();
          doMove(paths, dest);
        } }, '📂 移動')),
    ]);
  }

  function doMove(paths, dest) {
    act(async () => {
      paths = paths.filter((p) => vault.exists(p));
      if (!paths.length) throw new Error('這些資料已經不在了，可能在別的裝置被移走或刪掉。');
      const plan = planMove(vault.files, vault.texts, paths, dest);
      // 白板筆記：白板資料裡記著筆記的位置，跟著改，白板頁才找得到
      for (const { from, to } of plan.moved) {
        const wb = whiteboardDataFor(vault.files, from);
        if (!wb) continue;
        try {
          const d = JSON.parse(new TextDecoder().decode(await vault.readBytes(wb)));
          if (d.notePath === from) plan.changes.push({ path: wb, content: JSON.stringify({ ...d, notePath: to }) });
        } catch { /* 讀不到就略過 */ }
      }
      await vault.restructure(plan.changes, `移動 ${plan.moved.length} 份資料到 ${dest}`);
      window.dispatchEvent(new CustomEvent('sb-files-moved', { detail: plan.moved }));
      selecting = false; selected.clear();
      toast(`已把 ${plan.moved.length} 份資料移到「${dest}」`, 4000);
    });
  }

  function askDelete(paths) {
    paths = paths.filter((p) => vault.exists(p));
    if (!paths.length) return;
    const plan = planRemoval(vault.files, vault.texts, paths);
    const short = (p) => p.split('/').pop().replace(/\.md$/i, '');
    const warn = plan.links.filter((l) => l.from.length).map((l) => h('li', {},
      `「${short(l.path)}」有 ${l.from.length} 篇筆記連到它（${l.from.slice(0, 2).map(short).join('、')}${l.from.length > 2 ? ' 等' : ''}），刪掉後那些連結會找不到。`));
    const boxes = plan.attachments.map((a) => {
      const shared = a.sharedBy.length > 0;
      const box = h('input', { type: 'checkbox', checked: !shared, disabled: shared, value: a.path });
      return { a, box, el: h('label', { class: 'check' }, box, ` 📎 ${a.path.split('/').pop()}`,
        shared ? h('span', { class: 'muted small' }, `（「${short(a.sharedBy[0])}」${a.sharedBy.length > 1 ? ` 等 ${a.sharedBy.length} 篇` : ''}也用到，會留著）`) : null) };
    });
    const { close } = sheet(`刪除 ${paths.length} 份資料`, [
      h('p', {}, '要刪除這些資料：'),
      names(paths, 8),
      warn.length ? h('ul', { class: 'warn-list' }, warn) : null,
      boxes.length ? h('div', {}, h('p', { class: 'small' }, '這些附件是它們用到的圖片或檔案，要一起刪嗎？'), boxes.map((b) => b.el)) : null,
      h('p', { class: 'muted small' }, '刪掉的檔案還能從 GitHub 找回來：到 second-brain repo 的 Commits 頁面，點這次「刪除」的紀錄就看得到原本的內容。'),
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'btn', onclick: () => close() }, '取消'),
        h('button', { type: 'button', class: 'btn danger', onclick: () => {
          const extra = boxes.filter((b) => b.box.checked && !b.box.disabled).map((b) => b.a.path);
          close();
          doDelete([...paths, ...extra], paths.length);
        } }, `🗑 刪除`)),
    ]);
  }

  function doDelete(paths, mainCount) {
    act(async () => {
      const changes = deleteChanges(vault.files, paths);
      const gone = changes.filter((c) => c.delete).map((c) => c.path);
      if (!gone.length) throw new Error('這些資料已經不在了，可能在別的裝置被刪掉。');
      await vault.restructure(changes, `刪除 ${gone.length} 個檔案：${gone.slice(0, 3).map((p) => p.split('/').pop()).join('、')}${gone.length > 3 ? ' 等' : ''}`);
      window.dispatchEvent(new CustomEvent('sb-files-deleted', { detail: gone }));
      selecting = false; selected.clear();
      const att = gone.length - Math.min(mainCount, gone.length);
      toast(`已刪除 ${Math.min(mainCount, gone.length)} 份資料${att > 0 ? `和 ${att} 個附件` : ''}。要找回可以到 GitHub 的 Commits 頁面。`, 6000);
    });
  }

  function renderSelBar() {
    selectBtn.classList.toggle('on', selecting);
    selectBtn.textContent = selecting ? '✓ 完成選取' : '☑ 選取';
    selBar.hidden = !selecting;
    if (!selecting) { selBar.replaceChildren(); return; }
    const picked = [...selected];
    const allOn = shown.length > 0 && shown.every((p) => selected.has(p));
    selBar.replaceChildren(
      h('span', { class: 'count' }, picked.length ? `已選 ${picked.length} 份` : '點資料來選取'),
      h('button', { type: 'button', class: 'btn small', disabled: !shown.length, onclick: () => { if (allOn) shown.forEach((p) => selected.delete(p)); else shown.forEach((p) => selected.add(p)); render(); } }, allOn ? '全不選' : '全選這頁'),
      h('span', { class: 'grow' }),
      h('button', { type: 'button', class: 'btn small', disabled: !picked.length || busy, onclick: () => askMove(picked) }, '📂 移動到…'),
      h('button', { type: 'button', class: 'btn small danger', disabled: !picked.length || busy, onclick: () => askDelete(picked) }, '🗑 刪除'),
      h('button', { type: 'button', class: 'btn small', onclick: stopSelect }, '取消'));
  }

  function fileRow(n, showFolder = false) {
    const site = sourceSite(n.source);
    const folder = n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : '';
    shown.push(n.path);
    return h('li', { class: selected.has(n.path) ? 'picked' : null }, pressable(h('button', { class: 'file', type: 'button', title: n.path, 'aria-pressed': selecting ? String(selected.has(n.path)) : null, onclick: () => onItem(n) },
      checkMark(n),
      h('span', { class: 'ico', 'aria-hidden': 'true' }, n.note ? '📄' : '📎'),
      h('span', { class: 'grow' },
        h('div', { class: 't' }, n.title),
        h('div', { class: 'm' },
          n.date ? h('span', {}, n.date) : null,
          n.type ? h('span', { class: 'badge' }, NOTE_TYPES[n.type] || n.type) : null,
          site ? h('span', { class: 'badge' }, `🌐 ${site.site}`) : null,
          showFolder && folder ? h('span', {}, `📁 ${folder}`) : null,
          n.tags.slice(0, 4).map((t) => h('span', {}, `#${t}`))),
        n.summary ? h('div', { class: 'd' }, n.summary) : null)), n), moreBtn(n));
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
    shown.push(n.path);
    return pressable(h('tr', { class: `item${selected.has(n.path) ? ' picked' : ''}`, onclick: () => onItem(n), title: n.path },
      h('td', { class: 'c-name' },
        h('span', { class: 'tree', style: `padding-left:${depth * 22}px` }, h('span', { class: 'twisty none', 'aria-hidden': 'true' }),
          checkMark(n),
          h('button', { type: 'button', class: 'linkish' }, `${n.note ? '📄' : '📎'} ${n.title}`), moreBtn(n)),
        site ? h('span', { class: 'sub' }, ` 🌐 ${site.site}`) : null,
        showFolder && folder ? h('span', { class: 'sub' }, ` 📁 ${folder}`) : null),
      h('td', { class: 'c-date' }, n.date),
      h('td', { class: 'c-type' }, typeText(n)),
      h('td', { class: 'c-tags' }, n.tags.map((t) => `#${t}`).join(' ')),
      h('td', { class: 'c-size' }, sizeText(n.size))), n);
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
        [...d.files()].sort(byNewest).map((n) => { shown.push(n.path); return h('li', { class: `kid-file${selected.has(n.path) ? ' picked' : ''}` }, pressable(h('button', { type: 'button', title: n.path, onclick: () => onItem(n) },
          checkMark(n), `${n.note ? '📄' : '📎'} ${n.title}`, n.date ? h('span', { class: 'ct' }, ` ${n.date}`) : null), n), moreBtn(n)); })) : null);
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
    shown = [];
    try { renderBody(); } finally { renderSelBar(); }
  }

  function renderBody() {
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
