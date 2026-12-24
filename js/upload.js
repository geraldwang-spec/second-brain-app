// 上傳資料：檔案（圖片、PDF、Markdown、文字檔、其他）或直接貼上的文字，整理成符合模板的筆記後存進筆記庫。
import { h, toast } from './ui.js';
import { vault } from './vault.js';
import { NOTE_TYPES, FOLDERS, buildNote, noteFileName, attachmentName, parseTags, parseFrontmatter, linkName, safeTitle, sourceSite } from './notes.js';
import { aiEnabled, organize, readUrl, providerOf } from './ai.js';
import { parseUrls, classifyUrl, unreachableReason, fetchDirect, htmlToArticle, textLength, downloadImages, useLocalImages, buildWebBody } from './webpage.js';
import { folderOptions } from './categories.js';
import { bytesToBase64 } from './github.js';
import { extractPdf, buildFulltext, fulltextPath, fulltextSection, isFulltext } from './pdftext.js';

const MAX_FILE = 25 * 1024 * 1024;
/** 資料夾選「讓 AI 決定」時的值 */
export const AUTO_FOLDER = '__auto__';
const FOLDER_KEY = 'sb-upload-folder';
const TYPE_KEY = 'sb-upload-type';
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } } };

/** 這篇要放的資料夾：選了「讓 AI 決定」就用 AI 建議的，沒有建議就放 00_Inbox */
export function pickFolder(chosen, aiFolder) {
  if (chosen && chosen !== AUTO_FOLDER) return chosen;
  return aiFolder || '00_Inbox';
}
const IMAGE = /^image\/(png|jpe?g|gif|webp)$/;

export function mountUpload(root) {
  root.classList.add('pad');
  let files = [];
  let drafts = []; // [{ notePath, md, attachments: [{path, bytes}] }]

  const fileInput = h('input', { type: 'file', multiple: true, hidden: true });
  const camInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const list = h('ul', { class: 'file-list' });
  const drop = h('div', { class: 'drop' },
    h('p', {}, '把檔案拖到這裡，或'),
    h('div', { class: 'row', style: 'justify-content:center' },
      h('button', { class: 'btn', type: 'button', onclick: () => fileInput.click() }, '選擇檔案'),
      h('button', { class: 'btn', type: 'button', onclick: () => camInput.click() }, '拍照')),
    h('p', { class: 'muted' }, '支援圖片、PDF、Markdown、文字檔；其他檔案會存成附件。單檔上限 25 MB。'),
    fileInput, camInput, list);

  const text = h('textarea', { rows: 6, placeholder: '直接貼上文章、對話、踩坑紀錄或學習心得…' });
  const title = h('input', { type: 'text', placeholder: '留空：AI 取標題，或用第一行、檔名' });
  const type = h('select', {}, Object.entries(NOTE_TYPES).filter(([k]) => k !== 'news').map(([k, v]) => h('option', { value: k }, v)));
  if (NOTE_TYPES[store.get(TYPE_KEY)] && store.get(TYPE_KEY) !== 'news') type.value = store.get(TYPE_KEY);
  type.addEventListener('change', () => store.set(TYPE_KEY, type.value));
  // 存放位置只有這一個設定：網址、檔案、貼上的文字都存到這裡，選了會記在這台裝置
  const autoOpt = () => h('option', { value: AUTO_FOLDER }, '🤖 讓 AI 決定（沒有 AI 時放 00_Inbox）');
  const folder = h('select', {}, autoOpt(), FOLDERS.map((f) => h('option', { value: f }, f)));
  folder.value = store.get(FOLDER_KEY) || AUTO_FOLDER;
  if (!folder.value) folder.value = AUTO_FOLDER;
  // 資料夾選單跟著書庫的類別（含自己新增的）更新
  const syncFolders = () => {
    const cur = store.get(FOLDER_KEY) || folder.value || AUTO_FOLDER;
    const list = folderOptions(vault.files);
    folder.replaceChildren(autoOpt(), ...list.map((o) => h('option', { value: o.value }, o.text)));
    folder.value = cur === AUTO_FOLDER || list.some((o) => o.value === cur) ? cur : AUTO_FOLDER;
  };
  folder.addEventListener('change', () => { store.set(FOLDER_KEY, folder.value); refolderDrafts(); });
  vault.addEventListener('change', syncFolders);
  root.addEventListener('view-shown', syncFolders);
  const tags = h('input', { type: 'text', placeholder: '例如：python, 爬蟲' });
  const source = h('input', { type: 'url', placeholder: '從網路來的請貼網址，會標出是哪個網站' });
  const useAI = h('input', { type: 'checkbox', id: 'use-ai' });
  const aiLabel = h('label', { for: 'use-ai' }, ' 讓 AI 產生標題、三行摘要、標籤，並建議資料夾（圖片會轉成文字）');
  const prepare = h('button', { class: 'btn primary', type: 'button' }, '產生筆記預覽');
  const previewBox = h('div');
  const save = h('button', { class: 'btn primary', type: 'button', hidden: true }, '存到筆記庫');
  const status = h('p', { class: 'muted' });

  // 貼網址：讀網頁內容自動整理成筆記
  const urlInput = h('input', { type: 'url', inputmode: 'url', autocomplete: 'off', placeholder: '貼上網址，例如 https://…（可一次貼多個，用空白分開）' });
  const urlBtn = h('button', { class: 'btn primary', type: 'button' }, '讀取網址');
  const autoSave = h('input', { type: 'checkbox', id: 'url-autosave' });
  autoSave.checked = localStorage.getItem('sb-url-autosave') === '1';
  autoSave.addEventListener('change', () => localStorage.setItem('sb-url-autosave', autoSave.checked ? '1' : '0'));
  const urlStatus = h('p', { class: 'muted' });
  const urlProblems = h('ul', { class: 'url-problems' });

  const folderHint = h('p', { class: 'muted' });
  const showHint = () => {
    folderHint.textContent = folder.value === AUTO_FOLDER
      ? (useAI.checked && aiEnabled() ? '由 AI 依內容挑資料夾；想固定放哪裡就直接選。' : '沒有開 AI 時放 00_Inbox。')
      : `網址、檔案、貼上的文字都會存到「${folder.value}」。圖片和 PDF 原檔照 Obsidian 的習慣固定放 _attachments，筆記裡會連過去。`;
  };
  folder.addEventListener('change', showHint);

  root.append(
    h('h2', {}, '上傳資料'),
    h('div', { class: 'card upload-settings' },
      h('div', { class: 'row' },
        h('div', { class: 'field' }, h('label', {}, '標題（筆記的檔名）'), title)),
      h('div', { class: 'row' },
        h('div', { class: 'field' }, h('label', {}, '存到哪個資料夾'), folder),
        h('div', { class: 'field' }, h('label', {}, '類型'), type),
        h('div', { class: 'field' }, h('label', {}, '標籤'), tags)),
      folderHint,
      h('div', { class: 'row' }, useAI, aiLabel)),
    h('div', { class: 'card' },
      h('div', { class: 'field' }, h('label', {}, '從網址做筆記'), h('div', { class: 'row url-row' }, urlInput, urlBtn)),
      h('div', { class: 'row' }, autoSave, h('label', { for: 'url-autosave' }, ' 讀好後直接存到筆記庫（不先看預覽）')),
      h('p', { class: 'muted' }, '貼上就會開始讀。網站允許時直接存原文和圖片原檔；不允許時由 AI 讀網頁再整理（要先在「設定」加 Gemini 或 Claude 金鑰）。影片只存連結。'),
      urlStatus, urlProblems),
    h('div', { class: 'card' }, drop),
    h('div', { class: 'card' },
      h('div', { class: 'field' }, h('label', {}, '或直接貼上文字'), text),
      h('div', { class: 'row' },
        h('div', { class: 'field' }, h('label', {}, '來源'), source)),
      h('div', { class: 'row' }, prepare, status)),
    previewBox,
    h('div', { class: 'row', style: 'margin-bottom:40px' }, save));

  const refreshAI = () => {
    useAI.disabled = !aiEnabled();
    if (useAI.disabled) { useAI.checked = false; aiLabel.title = '到「設定」加上 Claude 或 Gemini 的 API 金鑰後可用'; }
    else if (!useAI.dataset.touched) useAI.checked = true;
  };
  useAI.addEventListener('change', () => { useAI.dataset.touched = '1'; showHint(); });
  refreshAI();
  showHint();
  root.addEventListener('view-shown', showHint);
  root.addEventListener('view-shown', refreshAI);

  const addFiles = (fl) => {
    for (const f of fl) {
      if (f.size > MAX_FILE) { toast(`${f.name} 超過 25 MB，沒有加入`); continue; }
      files.push(f);
    }
    renderList();
  };
  const renderList = () => {
    list.replaceChildren(...files.map((f, i) => h('li', {},
      h('span', {}, `${f.name}（${(f.size / 1024).toFixed(0)} KB）`),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': `移除 ${f.name}`, onclick: () => { files.splice(i, 1); renderList(); } }, '✕'))));
  };
  fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
  camInput.addEventListener('change', () => { addFiles(camInput.files); camInput.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));
  // 也可以直接貼上截圖
  root.addEventListener('paste', (e) => {
    const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (imgs.length) { e.preventDefault(); addFiles(imgs); toast('已加入貼上的圖片'); }
  });

  let urlBusy = false;
  async function runUrls() {
    const urls = parseUrls(urlInput.value);
    if (!urls.length) { toast('請貼上 http 或 https 開頭的網址'); return; }
    if (urlBusy) return;
    if (!vault.configured()) { toast('請先到「設定」連上 GitHub 筆記庫'); location.hash = '#settings'; return; }
    urlBusy = true; urlBtn.disabled = true; prepare.disabled = true; save.hidden = true;
    previewBox.replaceChildren(); urlProblems.replaceChildren();
    try {
      urlStatus.textContent = '讀取筆記庫…';
      await vault.load().catch(() => {});
      drafts = [];
      const problems = [];
      if (urls.length > 1 && title.value.trim()) toast('這次有好幾個網址，標題欄先不用，每篇各自取名', 5000);
      const opts = { title: urls.length === 1 ? title.value.trim() : '', type: type.value, folder: folder.value, tags: parseTags(tags.value), ai: useAI.checked && aiEnabled() };
      for (const [i, url] of urls.entries()) {
        const label = `讀取網址 ${i + 1}/${urls.length}：${sourceSite(url)?.site || url}`;
        const r = await draftFromUrl(url, opts, (msg) => { urlStatus.textContent = `${label}（${msg}）…`; });
        drafts.push(r.draft);
        if (r.problem) problems.push({ url, text: r.problem });
      }
      urlProblems.replaceChildren(...problems.map((p) => h('li', {}, h('a', { href: p.url, target: '_blank', rel: 'noopener noreferrer' }, sourceSite(p.url)?.site || p.url), `：${p.text}`)));
      urlInput.value = '';
      renderPreview();
      if (autoSave.checked) {
        urlStatus.textContent = '';
        await doSave();
      } else {
        urlStatus.textContent = problems.length === drafts.length ? '只存得到連結，確認後按「存到筆記庫」。' : '確認內容後按「存到筆記庫」。預覽裡的文字都可以直接修改。';
        save.hidden = false;
        save.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      }
    } catch (e) {
      urlStatus.textContent = '';
      toast(e.message, 6000);
    } finally { urlBusy = false; urlBtn.disabled = false; prepare.disabled = false; }
  }
  urlBtn.addEventListener('click', runUrls);
  urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runUrls(); } });
  urlInput.addEventListener('paste', () => setTimeout(() => { if (parseUrls(urlInput.value).length) runUrls(); }, 0));

  prepare.addEventListener('click', async () => {
    if (!files.length && !text.value.trim()) { toast('請先選檔案或貼上文字'); return; }
    // 文字框裡只有網址：當成「從網址做筆記」
    if (!files.length && parseUrls(text.value).length) {
      urlInput.value = parseUrls(text.value).join(' ');
      text.value = '';
      runUrls();
      return;
    }
    if (!vault.configured()) { toast('請先到「設定」連上 GitHub 筆記庫'); location.hash = '#settings'; return; }
    prepare.disabled = true; save.hidden = true; previewBox.replaceChildren();
    try {
      status.textContent = '讀取筆記庫…';
      await vault.load().catch(() => {});
      drafts = [];
      // 貼上的文字第一行如果是網址，又沒填來源，就把它當成來源網址
      if (!source.value.trim()) {
        const first = text.value.trim().split('\n')[0].trim();
        if (/^https?:\/\/\S+$/i.test(first)) source.value = first;
      }
      // 標題只在這次只存一篇時用；一次存好幾篇時各自取名，免得全部同名
      const count = (text.value.trim() ? 1 : 0) + files.length;
      const opts = { title: count === 1 ? title.value.trim() : '', type: type.value, folder: folder.value, tags: parseTags(tags.value), source: source.value.trim(), ai: useAI.checked };
      if (count > 1 && title.value.trim()) toast('這次有好幾篇，標題欄先不用，每篇各自取名；存檔前可以在預覽裡改位置和檔名', 5000);
      if (text.value.trim()) {
        status.textContent = '整理貼上的文字…';
        drafts.push(await draftFromText(text.value, opts));
      }
      for (const [i, f] of files.entries()) {
        status.textContent = `整理檔案 ${i + 1}/${files.length}：${f.name}…`;
        const label = `整理檔案 ${i + 1}/${files.length}：${f.name}`;
        drafts.push(await draftFromFile(f, {
          ...opts,
          progress: (n, total) => { status.textContent = `${label}（讀取 PDF 第 ${n} / ${total} 頁）…`; },
        }));
      }
      renderPreview();
      status.textContent = '確認內容後按「存到筆記庫」。預覽裡的文字都可以直接修改。';
      save.hidden = false;
    } catch (e) {
      status.textContent = '';
      toast(e.message, 5000);
    } finally { prepare.disabled = false; }
  });

  function renderPreview() {
    previewBox.replaceChildren(...drafts.map((d) => {
      const pathInput = h('input', { type: 'text', value: d.notePath });
      const ta = h('textarea', {}, d.md);
      d.input = pathInput;
      pathInput.addEventListener('input', () => { d.notePath = pathInput.value.trim(); d.edited = true; });
      ta.addEventListener('input', () => { d.md = ta.value; });
      return h('div', { class: 'card preview-note' },
        h('div', { class: 'field' }, h('label', {}, '筆記位置'), pathInput),
        d.attachments.length ? h('p', { class: 'muted' }, `附件：${d.attachments.map((a) => a.path).join('、')}`) : null,
        d.pdf?.pages.length ? h('p', { class: 'muted' }, `PDF 全文：讀到 ${d.pdf.pages.length} 頁有文字（共 ${d.pdf.numPages} 頁），會另外存成 ${fulltextPath(d.pdf.pdfPath)}，對話查詢會搜尋全文。`) : null,
        ta);
    }));
  }

  // 預覽出來後才改資料夾：還沒手動改過位置的筆記跟著搬
  function refolderDrafts() {
    for (const d of drafts) {
      if (d.edited || !d.notePath) continue;
      d.notePath = `${pickFolder(folder.value, d.aiFolder)}/${d.notePath.split('/').pop()}`;
      if (d.input) d.input.value = d.notePath;
    }
  }

  save.addEventListener('click', () => doSave());
  async function doSave() {
    save.disabled = true;
    status.textContent = '存檔中…';
    try {
      const out = [];
      for (const d of drafts) {
        let p = d.notePath.replace(/^\/+/, '');
        if (!p.endsWith('.md')) p += '.md';
        if (vault.exists(p) || out.some((x) => x.path === p)) p = p.replace(/\.md$/, ` ${Date.now() % 100000}.md`);
        out.push({ path: p, content: d.md });
        for (const a of d.attachments) out.push({ path: a.path, content: a.bytes });
        if (d.pdf?.pages.length) {
          const title = linkName(p).replace(/^\d{4}-\d{2}-\d{2}(?:-\d{6})?\s+/, '');
          out.push({ path: fulltextPath(d.pdf.pdfPath), content: buildFulltext({ title, notePath: p, ...d.pdf }) });
        }
      }
      await vault.commit(out, `新增筆記：${out.filter((f) => f.path.endsWith('.md') && !isFulltext(f.path)).map((f) => linkName(f.path)).join('、')}`.slice(0, 200));
      toast(`已存進筆記庫（${drafts.length} 篇）`);
      status.textContent = `已存：${out.filter((f) => f.path.endsWith('.md') && !isFulltext(f.path)).map((f) => f.path).join('、')}`;
      files = []; drafts = []; renderList(); previewBox.replaceChildren(); save.hidden = true;
      text.value = ''; title.value = ''; tags.value = ''; source.value = '';
    } catch (e) {
      status.textContent = '';
      save.hidden = false;
      toast(`存檔失敗：${e.message}`, 6000);
    } finally { save.disabled = false; }
  }
}

/**
 * 從一個網址做出筆記草稿。回傳 { draft, problem }；problem 是讀不到內容的原因（這時草稿只有連結）。
 * 順序：一定讀不到的先擋掉 → 試著直接讀（網站允許時拿得到原文和原檔）→ 交給 AI 讀 → 都不行就只存連結。
 */
async function draftFromUrl(url, opts, say = () => {}) {
  const kind = classifyUrl(url);
  const site = sourceSite(url)?.site || url;
  const o = { ...opts, source: url, type: opts.type === 'note' ? 'article' : opts.type };
  const fileName = decodeURIComponent(new URL(url).pathname.split('/').pop() || '') || site;
  const linkOnly = (problem, note = '', extra = {}) => ({
    problem,
    draft: finalize({ opts: o, meta: null, defaultTitle: opts.title || extra.title || fileName.replace(/\.[^.]+$/, '') || site, body: buildWebBody({ url, title: extra.title, videos: extra.videos || [], how: 'link', note: note || problem }) }),
  });

  const bad = unreachableReason(url);
  if (bad) return linkOnly(bad);
  if (kind === 'gdoc') return linkOnly('Google 文件和雲端硬碟要登入才看得到，讀不到內容', 'Google 文件要登入才看得到，所以只存了連結。可以在 Google 文件裡「下載」成 PDF 或 Word 再上傳。');
  if (kind === 'video' || kind === 'audio') return linkOnly('', '影片和音樂檔沒辦法讀內容，只存連結。', { videos: [url] });
  if (kind === 'youtube') {
    if (opts.ai && providerOf() === 'gemini') {
      say('Gemini 看影片整理重點');
      try {
        const r = await readUrl({ url, kind });
        if (!r.error && r.content) return { draft: finalize({ opts: o, meta: r.meta, defaultTitle: site, body: buildWebBody({ url, title: r.meta.title, content: r.content, videos: [url], how: 'ai' }) }) };
        return linkOnly(r.error || 'Gemini 沒能整理這支影片', '', { videos: [url] });
      } catch (e) { return linkOnly(`Gemini 看影片失敗：${e.message}`, '', { videos: [url] }); }
    }
    return linkOnly('', 'YouTube 影片要用 Gemini 才能整理重點（到「設定」選 Gemini），這次只存連結。', { videos: [url] });
  }

  say('直接讀網頁');
  const direct = await fetchDirect(url);
  if (direct && !direct.error) {
    const ct = direct.contentType;
    const name = fileName || 'download';
    if (/pdf/.test(ct) || (kind === 'pdf' && /octet-stream/.test(ct))) {
      const f = new File([direct.bytes], /\.pdf$/i.test(name) ? name : `${name}.pdf`, { type: 'application/pdf' });
      return { draft: await draftFromFile(f, { ...o, type: opts.type === 'note' ? 'note' : opts.type, progress: (n, t) => say(`讀取 PDF 第 ${n} / ${t} 頁`) }) };
    }
    if (/^image\//.test(ct) && IMAGE.test(ct.split(';')[0])) {
      const f = new File([direct.bytes], /\.[a-z0-9]+$/i.test(name) ? name : `${name}.${ct.split('/')[1].split(';')[0]}`, { type: ct.split(';')[0] });
      return { draft: await draftFromFile(f, { ...o, type: opts.type }) };
    }
    if (/html|xml|text\/plain|markdown/.test(ct) || !ct) {
      const raw = new TextDecoder().decode(direct.bytes);
      const art = /html|xml/.test(ct) || /^\s*</.test(raw) ? htmlToArticle(raw, direct.finalUrl) : { title: '', markdown: raw, images: [], videos: [] };
      if (textLength(art.markdown) >= 200 || !opts.ai) {
        let imgs = [];
        if (art.images.length) imgs = await downloadImages(art.images, { onProgress: (n, t) => say(`下載圖片 ${n}/${t}`) });
        const content = useLocalImages(art.markdown, imgs);
        if (opts.ai) say('AI 整理標題和摘要');
        const meta = await aiMeta(o, { text: `${art.title}\n\n${content}`, hint: `網頁：${url}` });
        const thin = textLength(art.markdown) < 200 ? '這個網頁的內容要靠網頁程式才顯示，這裡讀到的可能不完整。' : '';
        const body = buildWebBody({ url, title: art.title, content, images: imgs, videos: art.videos, how: 'direct', note: thin });
        return { draft: finalize({ opts: o, meta, defaultTitle: art.title || site, body, summary: art.description ? [art.description] : [], attachments: imgs.filter((x) => x.path).map((x) => ({ path: x.path, bytes: x.bytes })), relatedHint: art.markdown.slice(0, 300) }) };
      }
    }
  }
  if (direct?.error && /\b(404|410)\b/.test(direct.error)) return linkOnly(`${direct.error}，網址可能錯了或網頁已刪除`);

  if (!opts.ai) {
    return linkOnly(aiEnabled() ? '這個網站不允許網頁直接讀內容，要勾選「讓 AI…」才能讀' : '這個網站不允許網頁直接讀內容，到「設定」加上 Gemini（有免費額度）或 Claude 的金鑰後就能讀', '這個網站不允許直接讀內容，所以只存了連結。');
  }
  say(`${providerOf() === 'gemini' ? 'Gemini' : 'Claude'} 讀網頁`);
  let r;
  try { r = await readUrl({ url, kind }); } catch (e) { return linkOnly(e.message); }
  if (r.error || !r.content) return linkOnly(r.error || 'AI 沒有讀到內容', '', { videos: r.videos });
  let imgs = [];
  if (r.images.length) imgs = await downloadImages(r.images.map((u) => ({ url: u, alt: '' })), { onProgress: (n, t) => say(`下載圖片 ${n}/${t}`) });
  const content = useLocalImages(r.content, imgs);
  const body = buildWebBody({ url, title: r.meta.title, content, images: imgs, videos: r.videos, how: 'ai' });
  return { draft: finalize({ opts: o, meta: r.meta, defaultTitle: site, body, attachments: imgs.filter((x) => x.path).map((x) => ({ path: x.path, bytes: x.bytes })) }) };
}

/** 找出跟這段內容相關的既有筆記，當作 [[雙向連結]] 建議 */
function relatedNotes(query, exclude = '') {
  const seen = new Set();
  const out = [];
  for (const r of vault.search(query.slice(0, 400), { limit: 12 })) {
    const name = linkName(r.doc.path);
    if (r.doc.path === exclude || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
    if (out.length >= 3) break;
  }
  return out;
}

async function aiMeta(opts, payload) {
  if (!opts.ai) return null;
  try { return await organize(payload); }
  catch (e) { toast(`AI 整理失敗，改用手動欄位：${e.message}`, 5000); return null; }
}

function finalize({ opts, meta, defaultTitle, body, summary = [], attachments = [], relatedHint = '' }) {
  const t = safeTitle(opts.title || meta?.title || defaultTitle);
  const folder = pickFolder(opts.folder, meta?.folder);
  const type = opts.type !== 'note' ? opts.type : (meta?.type || opts.type);
  const tagList = [...new Set([...opts.tags, ...(meta?.tags || [])])];
  const sum = meta?.summary?.length ? meta.summary : summary;
  const md = buildNote({ type, tags: tagList, source: opts.source, summary: sum, body, related: relatedNotes(`${t} ${sum.join(' ')} ${relatedHint || body.slice(0, 300)}`) });
  return { notePath: `${folder}/${noteFileName(t)}`, md, attachments, aiFolder: meta?.folder || '' };
}

async function draftFromText(raw, opts) {
  const { data, body } = parseFrontmatter(raw);
  if (Object.keys(data).length && data.type) {
    // 已經是符合格式的筆記：原樣保存
    return { notePath: `${pickFolder(opts.folder)}/${noteFileName(opts.title || firstLine(body))}`, md: raw, attachments: [] };
  }
  const meta = await aiMeta(opts, { text: raw, hint: opts.source ? `來源：${opts.source}` : '' });
  return finalize({ opts, meta, defaultTitle: firstLine(raw), body: raw.trim() });
}

async function draftFromFile(file, opts) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = file.name || `image.${(file.type.split('/')[1] || 'png')}`;
  const base = name.replace(/\.[^.]+$/, '');
  const ext = (name.split('.').pop() || '').toLowerCase();

  if (/^(md|markdown|txt)$/.test(ext) || file.type.startsWith('text/')) {
    const raw = new TextDecoder().decode(bytes);
    const { data } = parseFrontmatter(raw);
    if (data.type) return { notePath: `${pickFolder(opts.folder)}/${noteFileName(opts.title || base)}`, md: raw, attachments: [] };
    const meta = await aiMeta(opts, { text: raw, hint: `檔名：${name}` });
    return finalize({ opts, meta, defaultTitle: base, body: raw.trim() });
  }

  const attPath = `_attachments/${attachmentName(name)}`;
  const attName = attPath.split('/').pop();
  const attachments = [{ path: attPath, bytes }];

  if (IMAGE.test(file.type)) {
    // 給 AI 看的是縮小的複本（手機照片常超過 AI 的大小上限）；存進 repo 的永遠是原圖
    const forAi = await shrinkForAi(file, bytes);
    const meta = await aiMeta({ ...opts }, { imageBase64: bytesToBase64(forAi.bytes), imageType: forAi.type, hint: `檔名：${name}` });
    let body = `## 圖片\n![[${attName}]]`;
    if (meta?.transcript) body += `\n\n## 圖片文字\n${meta.transcript}`;
    return finalize({ opts: { ...opts, type: opts.type === 'note' ? 'file' : opts.type }, meta: meta && { ...meta, type: meta.type === 'note' ? 'file' : meta.type }, defaultTitle: base, body, attachments });
  }

  if (ext === 'pdf' || file.type === 'application/pdf') {
    let r = { pages: [], numPages: 0, truncated: false, lastPage: 0 };
    try { r = await extractPdf(await loadPdfjs(), bytes, { onProgress: opts.progress }); } catch { /* 加密或壞掉的 PDF 讀不到文字 */ }
    const text = r.pages.map((p) => `### 第 ${p.n} 頁\n${p.text}`).join('\n\n');
    const meta = await aiMeta(opts, { text, hint: `PDF 檔名：${name}，共 ${r.numPages} 頁` });
    const ftPath = fulltextPath(attPath);
    const body = `## 檔案\n![[${attName}]]\n\n${fulltextSection({ ftPath, numPages: r.numPages, pagesWithText: r.pages.length, truncated: r.truncated, lastPage: r.lastPage })}`;
    const d = finalize({ opts: { ...opts, type: opts.type === 'note' ? 'file' : opts.type }, meta, defaultTitle: base, body, attachments, relatedHint: text.slice(0, 300) });
    return { ...d, pdf: { ...r, pdfPath: attPath } };
  }

  const body = `## 檔案\n![[${attName}]]\n\n（原始檔案：${name}）`;
  return finalize({ opts: { ...opts, type: opts.type === 'note' ? 'file' : opts.type }, meta: null, defaultTitle: base, body, attachments });
}

/** 大於 1.5 MB 的照片，縮成長邊 2000 像素的 JPEG 給 AI 看；做不到就用原圖 */
async function shrinkForAi(file, bytes) {
  const keep = { bytes, type: file.type };
  if (bytes.length <= 1.5 * 1024 * 1024 || typeof createImageBitmap !== 'function') return keep;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    if (!blob || blob.type !== 'image/jpeg') return keep;
    return { bytes: new Uint8Array(await blob.arrayBuffer()), type: 'image/jpeg' };
  } catch { return keep; }
}

let pdfjs = null;
async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import('../vendor/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
  }
  return pdfjs;
}
export { loadPdfjs };

function firstLine(s) {
  return (String(s).split('\n').find((l) => l.trim()) || '未命名').replace(/^#+\s*/, '').trim().slice(0, 30);
}
