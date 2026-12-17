// 書庫：把筆記庫當成圖書館。分類就是資料夾（00_Inbox、10_Projects…），
// 點進分類會像檔案總管一樣列出子資料夾和筆記；也可以改用標籤分類。點筆記就打開原文。
import { h, openNote } from './ui.js';
import { vault } from './vault.js';
import { NOTE_TYPES, parseFrontmatter, splitNoteName, firstSummary, sourceSite } from './notes.js';

const SHELF = {
  '00_Inbox': ['📥', '收件匣', '剛收進來、還沒整理的'],
  '10_Projects': ['🎯', '專案', '有目標、有期限的事'],
  '20_Areas': ['🧭', '領域', '長期負責、要持續維護的'],
  '30_Resources': ['📖', '資源', '學到的知識、文章、參考資料'],
  '40_Archive': ['🗄️', '封存', '做完或暫時不用的'],
};

const hidden = (path) => path.split('/').some((p) => p.startsWith('.') || p.startsWith('_'));
const isNote = (path) => /\.md$/i.test(path);

export function mountLibrary(root) {
  root.classList.add('pad');
  let mode = 'folder'; // folder | tag
  let cwd = '';        // 目前所在資料夾，'' 是書庫首頁
  let tag = '';        // 標籤模式下選到的標籤
  let filter = '';

  const tabFolder = h('button', { class: 'tab', type: 'button', onclick: () => { mode = 'folder'; render(); } }, '📁 依資料夾');
  const tabTag = h('button', { class: 'tab', type: 'button', onclick: () => { mode = 'tag'; render(); } }, '🏷️ 依標籤');
  const search = h('input', { type: 'search', placeholder: '找書名（檔名）…', 'aria-label': '找書名', oninput: () => { filter = search.value.trim().toLowerCase(); render(); } });
  const body = h('div', {});
  root.append(
    h('h2', {}, '📚 書庫'),
    h('p', { class: 'muted' }, '分類就是筆記庫的資料夾。點進分類會列出裡面的筆記，點筆記就打開原文。'),
    h('div', { class: 'lib-tabs' }, tabFolder, tabTag, search),
    body);

  function notesMeta() {
    return vault.files.filter((f) => !hidden(f.path)).map((f) => {
      const { date, title } = splitNoteName(f.path);
      let data = {}, summary = '';
      const t = vault.texts.get(f.path);
      if (t != null) { const p = parseFrontmatter(t); data = p.data; summary = firstSummary(p.body); }
      const tags = Array.isArray(data.tags) ? data.tags : data.tags ? [String(data.tags)] : [];
      return { path: f.path, date: date || String(data.created || ''), title, type: data.type || '', tags, summary, source: data.source, note: isNote(f.path) };
    });
  }

  const byNewest = (a, b) => (b.date || '').localeCompare(a.date || '') || a.title.localeCompare(b.title, 'zh-Hant');

  function fileRow(n, showFolder = false) {
    const site = sourceSite(n.source);
    const folder = n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : '';
    return h('li', {}, h('button', {
      class: 'file', type: 'button', title: n.path,
      onclick: () => n.note ? openNote(n.path) : window.open(vault.webUrl(n.path), '_blank', 'noopener'),
    },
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

  function crumbs(parts) {
    return h('div', { class: 'crumbs' }, parts.flatMap((p, i) => [
      i ? h('span', { 'aria-hidden': 'true' }, '›') : null,
      i === parts.length - 1 ? h('span', { class: 'cur' }, p.label) : h('button', { type: 'button', onclick: p.go }, p.label),
    ]));
  }

  function shelf(ico, name, sub, count, go) {
    return h('button', { class: 'shelf', type: 'button', onclick: go },
      h('span', { class: 'ico', 'aria-hidden': 'true' }, ico),
      h('span', { class: 'nm' }, name),
      sub ? h('span', { class: 'ct' }, sub) : null,
      h('span', { class: 'ct' }, `${count} 份`));
  }

  function folderLabel(path) {
    const top = path.split('/')[0];
    const s = SHELF[top];
    const last = path.split('/').pop();
    return path === top && s ? `${s[0]} ${top} ${s[1]}` : `📁 ${last}`;
  }

  function renderFolder(all) {
    const prefix = cwd ? cwd + '/' : '';
    const inside = all.filter((n) => n.path.startsWith(prefix));
    const subs = new Map();
    const here = [];
    for (const n of inside) {
      const rest = n.path.slice(prefix.length);
      const i = rest.indexOf('/');
      if (i < 0) here.push(n);
      else { const d = rest.slice(0, i); subs.set(d, (subs.get(d) || 0) + 1); }
    }
    if (!cwd) for (const k of Object.keys(SHELF)) if (!subs.has(k)) subs.set(k, 0);

    const parts = [{ label: '📚 書庫', go: () => { cwd = ''; render(); } }];
    const segs = cwd ? cwd.split('/') : [];
    segs.forEach((_, i) => { const p = segs.slice(0, i + 1).join('/'); parts.push({ label: folderLabel(p), go: () => { cwd = p; render(); } }); });
    body.append(crumbs(parts));

    const dirs = [...subs.keys()].sort((a, b) => a.localeCompare(b));
    if (dirs.length) body.append(h('div', { class: 'shelves' }, dirs.map((d) => {
      const s = !cwd && SHELF[d];
      return shelf(s ? s[0] : '📁', s ? `${d} ${s[1]}` : d, s ? s[2] : '', subs.get(d), () => { cwd = prefix + d; render(); });
    })));
    if (here.length) body.append(h('ul', { class: 'files' }, here.sort(byNewest).map((n) => fileRow(n))));
    else if (cwd && !dirs.length) body.append(h('p', { class: 'muted' }, '這個分類裡還沒有東西。'));
  }

  function renderTags(all) {
    const notes = all.filter((n) => n.note);
    if (!tag) {
      body.append(crumbs([{ label: '🏷️ 所有標籤' }]));
      const count = new Map();
      for (const n of notes) for (const t of n.tags) count.set(t, (count.get(t) || 0) + 1);
      const none = notes.filter((n) => !n.tags.length).length;
      const list = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      if (!list.length && !none) { body.append(h('p', { class: 'muted' }, '筆記還沒有標籤。')); return; }
      body.append(h('div', { class: 'shelves' },
        list.map(([t, c]) => shelf('🏷️', `#${t}`, '', c, () => { tag = t; render(); })),
        none ? shelf('▫️', '沒有標籤', '', none, () => { tag = '\u0000none'; render(); }) : null));
      return;
    }
    const label = tag === '\u0000none' ? '沒有標籤' : `#${tag}`;
    body.append(crumbs([{ label: '🏷️ 所有標籤', go: () => { tag = ''; render(); } }, { label }]));
    const list = notes.filter((n) => (tag === '\u0000none' ? !n.tags.length : n.tags.includes(tag))).sort(byNewest);
    body.append(list.length ? h('ul', { class: 'files' }, list.map((n) => fileRow(n, true))) : h('p', { class: 'muted' }, '沒有符合的筆記。'));
  }

  function render() {
    tabFolder.classList.toggle('on', mode === 'folder');
    tabTag.classList.toggle('on', mode === 'tag');
    body.replaceChildren();
    if (!vault.configured()) { body.append(h('p', { class: 'muted' }, '先到「設定」連上筆記庫。')); return; }
    if (vault.status === 'loading' && !vault.files.length) { body.append(h('p', { class: 'muted' }, '讀取筆記庫中…')); return; }
    if (vault.status === 'error' && !vault.files.length) { body.append(h('p', { class: 'error' }, `讀取失敗：${vault.error}`)); return; }
    const all = notesMeta();
    if (filter) {
      const hits = all.filter((n) => `${n.path} ${n.tags.join(' ')}`.toLowerCase().includes(filter)).sort(byNewest);
      body.append(crumbs([{ label: `找「${search.value.trim()}」：${hits.length} 份` }]));
      body.append(hits.length ? h('ul', { class: 'files' }, hits.map((n) => fileRow(n, true))) : h('p', { class: 'muted' }, '找不到檔名或標籤符合的筆記。到「對話」可以用內容搜尋。'));
      return;
    }
    if (mode === 'folder') renderFolder(all); else renderTags(all);
  }

  vault.addEventListener('change', render);
  root.addEventListener('view-shown', render);
  render();
}
