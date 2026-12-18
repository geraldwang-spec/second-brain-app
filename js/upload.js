// 上傳資料：檔案（圖片、PDF、Markdown、文字檔、其他）或直接貼上的文字，整理成符合模板的筆記後存進筆記庫。
import { h, toast } from './ui.js';
import { vault } from './vault.js';
import { NOTE_TYPES, FOLDERS, buildNote, noteFileName, attachmentName, parseTags, parseFrontmatter, linkName, safeTitle } from './notes.js';
import { aiEnabled, organize } from './ai.js';
import { folderOptions } from './categories.js';
import { bytesToBase64 } from './github.js';
import { extractPdf, buildFulltext, fulltextPath, fulltextSection, isFulltext } from './pdftext.js';

const MAX_FILE = 25 * 1024 * 1024;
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
  const title = h('input', { type: 'text', placeholder: '留空會用檔名，或讓 AI 取標題' });
  const type = h('select', {}, Object.entries(NOTE_TYPES).map(([k, v]) => h('option', { value: k }, v)));
  const folder = h('select', {}, FOLDERS.map((f) => h('option', { value: f }, f)));
  // 資料夾選單跟著書庫的類別（含自己新增的）更新
  const syncFolders = () => {
    const cur = folder.value;
    const list = folderOptions(vault.files);
    folder.replaceChildren(...list.map((o) => h('option', { value: o.value }, o.text)));
    folder.value = list.some((o) => o.value === cur) ? cur : '00_Inbox';
  };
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

  root.append(
    h('h2', {}, '上傳資料'),
    h('div', { class: 'card' }, drop),
    h('div', { class: 'card' },
      h('div', { class: 'field' }, h('label', {}, '或直接貼上文字'), text),
      h('div', { class: 'row' },
        h('div', { class: 'field' }, h('label', {}, '標題'), title),
        h('div', { class: 'field' }, h('label', {}, '類型'), type),
        h('div', { class: 'field' }, h('label', {}, '資料夾'), folder)),
      h('div', { class: 'row' },
        h('div', { class: 'field' }, h('label', {}, '標籤'), tags),
        h('div', { class: 'field' }, h('label', {}, '來源'), source)),
      h('div', { class: 'row', style: 'margin-bottom:12px' }, useAI, aiLabel),
      h('div', { class: 'row' }, prepare, status)),
    previewBox,
    h('div', { class: 'row', style: 'margin-bottom:40px' }, save));

  const refreshAI = () => {
    useAI.disabled = !aiEnabled();
    if (useAI.disabled) { useAI.checked = false; aiLabel.title = '到「設定」加上 Claude 或 Gemini 的 API 金鑰後可用'; }
    else if (!useAI.dataset.touched) useAI.checked = true;
  };
  useAI.addEventListener('change', () => { useAI.dataset.touched = '1'; });
  refreshAI();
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

  prepare.addEventListener('click', async () => {
    if (!files.length && !text.value.trim()) { toast('請先選檔案或貼上文字'); return; }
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
      const opts = { title: title.value.trim(), type: type.value, folder: folder.value, tags: parseTags(tags.value), source: source.value.trim(), ai: useAI.checked };
      if (text.value.trim()) {
        status.textContent = '整理貼上的文字…';
        drafts.push(await draftFromText(text.value, opts));
      }
      for (const [i, f] of files.entries()) {
        status.textContent = `整理檔案 ${i + 1}/${files.length}：${f.name}…`;
        const label = `整理檔案 ${i + 1}/${files.length}：${f.name}`;
        drafts.push(await draftFromFile(f, {
          ...opts, title: files.length === 1 && !text.value.trim() ? opts.title : '',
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
      pathInput.addEventListener('input', () => { d.notePath = pathInput.value.trim(); });
      ta.addEventListener('input', () => { d.md = ta.value; });
      return h('div', { class: 'card preview-note' },
        h('div', { class: 'field' }, h('label', {}, '筆記位置'), pathInput),
        d.attachments.length ? h('p', { class: 'muted' }, `附件：${d.attachments.map((a) => a.path).join('、')}`) : null,
        d.pdf?.pages.length ? h('p', { class: 'muted' }, `PDF 全文：讀到 ${d.pdf.pages.length} 頁有文字（共 ${d.pdf.numPages} 頁），會另外存成 ${fulltextPath(d.pdf.pdfPath)}，對話查詢會搜尋全文。`) : null,
        ta);
    }));
  }

  save.addEventListener('click', async () => {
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
      toast(`存檔失敗：${e.message}`, 6000);
    } finally { save.disabled = false; }
  });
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
  const folder = opts.folder !== '00_Inbox' ? opts.folder : (meta?.folder || '00_Inbox');
  const type = opts.type !== 'note' ? opts.type : (meta?.type || opts.type);
  const tagList = [...new Set([...opts.tags, ...(meta?.tags || [])])];
  const sum = meta?.summary?.length ? meta.summary : summary;
  const md = buildNote({ type, tags: tagList, source: opts.source, summary: sum, body, related: relatedNotes(`${t} ${sum.join(' ')} ${relatedHint || body.slice(0, 300)}`) });
  return { notePath: `${folder}/${noteFileName(t)}`, md, attachments };
}

async function draftFromText(raw, opts) {
  const { data, body } = parseFrontmatter(raw);
  if (Object.keys(data).length && data.type) {
    // 已經是符合格式的筆記：原樣保存
    return { notePath: `${opts.folder}/${noteFileName(opts.title || firstLine(body))}`, md: raw, attachments: [] };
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
    if (data.type) return { notePath: `${opts.folder}/${noteFileName(opts.title || base)}`, md: raw, attachments: [] };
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
