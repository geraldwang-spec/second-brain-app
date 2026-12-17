// 對話查詢：先在筆記裡搜尋，再（有 API 金鑰時）請 Claude 根據段落回答，每個回答都附出處。
import { h, renderMarkdown, hydrate, openNote, toast } from './ui.js';
import { vault } from './vault.js';
import { snippet } from './search.js';
import { aiEnabled, aiName, answer } from './ai.js';
import { sourceSite } from './notes.js';

const SUGGEST = ['我之前學過哪些 Python 的東西？', '有沒有踩坑紀錄跟 Nginx 有關？', '第二大腦的資料夾怎麼分？'];

export function mountChat(root) {
  const history = []; // 給 Claude 的對話紀錄（純文字）
  let lastQuestion = '';
  let busy = false;

  const log = h('div', { class: 'chat-log', 'aria-live': 'polite' });
  const input = h('textarea', { rows: 1, placeholder: '問你的筆記，例如：我之前怎麼設定 Nginx 限流？', 'aria-label': '輸入問題' });
  const send = h('button', { class: 'btn primary', type: 'button' }, '送出');
  const modeNote = h('div', { class: 'muted', style: 'padding:0 16px 6px;font-size:12px' });

  const empty = h('div', { class: 'chat-empty' },
    h('div', { style: 'font-size:34px' }, '🧠'),
    h('p', {}, '問我任何你記過的東西，我會從筆記庫找答案，並附上來源筆記。'),
    h('div', { class: 'chips' }, SUGGEST.map((q) => h('button', { class: 'chip', type: 'button', onclick: () => ask(q) }, q))));
  log.append(empty);

  root.append(h('div', { class: 'chat' }, log, modeNote, h('div', { class: 'chat-input' }, input, send)));

  const refreshMode = () => {
    modeNote.textContent = aiEnabled()
      ? `AI 模式：先搜尋你的筆記，再請 ${aiName()} 整理答案。`
      : '搜尋模式：列出最相關的筆記段落。到「設定」加上 Claude 或 Gemini 的 API 金鑰，就能讓 AI 整理成答案。';
  };
  refreshMode();
  root.addEventListener('view-shown', refreshMode);

  const autosize = () => { input.style.height = 'auto'; input.style.height = Math.min(160, input.scrollHeight) + 'px'; };
  input.addEventListener('input', autosize);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(input.value); }
  });
  send.addEventListener('click', () => ask(input.value));

  function scroll() { log.scrollTop = log.scrollHeight; }

  async function ask(q) {
    q = q.trim();
    if (!q || busy) return;
    if (!vault.configured()) { toast('請先到「設定」連上 GitHub 筆記庫'); location.hash = '#settings'; return; }
    busy = true; send.disabled = true;
    empty.remove();
    input.value = ''; autosize();
    log.append(h('div', { class: 'msg user' }, q));
    const bubble = h('div', { class: 'msg bot' });
    const mdBox = h('div', { class: 'md typing' }, '搜尋筆記中…');
    bubble.append(mdBox);
    log.append(bubble); scroll();

    try {
      await vault.load();
      // 追問時把上一題一起拿去搜尋，例如「那它的設定呢？」
      let hits = vault.search(q, { limit: 8 });
      if (lastQuestion && hits.length < 3) {
        const more = vault.search(`${lastQuestion} ${q}`, { limit: 8 });
        const seen = new Set(hits.map((x) => x.doc.id));
        hits = hits.concat(more.filter((x) => !seen.has(x.doc.id))).slice(0, 8);
      }
      lastQuestion = q;

      if (aiEnabled()) {
        mdBox.textContent = '';
        let acc = '';
        const text = await answer({
          question: q, hits, history,
          onText: (t) => { acc += t; mdBox.innerHTML = renderCited(acc, hits.length); scroll(); },
        });
        mdBox.classList.remove('typing');
        mdBox.innerHTML = renderCited(text, hits.length);
        history.push({ role: 'user', content: q }, { role: 'assistant', content: text });
        wireCites(mdBox, hits);
        hydrate(mdBox);
        bubble.append(sourceList(hits, q, usedRefs(text)));
      } else {
        mdBox.classList.remove('typing');
        if (!hits.length) {
          mdBox.innerHTML = '<p>筆記裡找不到相關內容。可以換個關鍵字試試，例如用英文術語或較短的詞。</p>';
        } else {
          const files = new Set(hits.map((x) => x.doc.path)).size;
          mdBox.innerHTML = `<p>在 ${files} 篇筆記裡找到 ${hits.length} 段相關內容，點下面的來源可以看全文：</p>`;
          bubble.append(sourceList(hits, q));
        }
      }
    } catch (e) {
      mdBox.classList.remove('typing');
      mdBox.innerHTML = '';
      mdBox.append(h('p', { class: 'error' }, e.message));
    } finally {
      busy = false; send.disabled = false; scroll();
    }
  }
}

/** 把回答裡的 [1]、[2] 變成可點的出處 */
function renderCited(text, n) {
  const html = renderMarkdown(text);
  return html.replace(/\[(\d{1,2}(?:\s*[,，、]\s*\d{1,2})*)\]/g, (m, nums) => {
    const parts = nums.split(/\s*[,，、]\s*/).filter((x) => +x >= 1 && +x <= n);
    if (!parts.length) return m;
    return parts.map((x) => `<a href="#" class="cite" data-ref="${x}">[${x}]</a>`).join('');
  });
}

function usedRefs(text) {
  const s = new Set();
  for (const m of text.matchAll(/\[(\d{1,2}(?:\s*[,，、]\s*\d{1,2})*)\]/g)) for (const x of m[1].split(/\s*[,，、]\s*/)) s.add(+x);
  return s;
}

function wireCites(box, hits) {
  box.querySelectorAll('a.cite').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const hit = hits[+a.dataset.ref - 1];
    if (hit) openNote(hit.doc.path, hit.doc.text);
  }));
}

/** 出處清單：編號、檔案路徑、段落小標與預覽。used 有值時，只列回答裡真的引用到的 */
function sourceList(hits, q, used) {
  const items = hits.map((x, i) => ({ x, n: i + 1 })).filter(({ n }) => !used || used.has(n));
  if (!items.length) return h('div', { class: 'sources' }, h('span', { class: 'label' }, '這個回答沒有引用到筆記。'));
  return h('div', { class: 'sources' },
    h('span', { class: 'label' }, '出處'),
    items.map(({ x, n }) => h('button', { class: 'src', type: 'button', onclick: () => openNote(x.doc.path, x.doc.text) },
      h('span', { class: 'n' }, `[${n}]`),
      h('span', {},
        h('span', { class: 'p' }, x.doc.path + (x.doc.heading ? ` › ${x.doc.heading}` : '')),
        siteTag(x.doc.source),
        h('span', { class: 's' }, snippet(x.doc.text, q))))));
}

/** 筆記的 source 是網址時，標出是從哪個網站來的 */
function siteTag(source) {
  const s = sourceSite(source);
  return s ? h('span', { class: 'site', title: s.url }, `🌐 來自 ${s.site}`) : null;
}
