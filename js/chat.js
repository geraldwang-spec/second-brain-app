// 對話查詢：像聊天一樣一問一答，可以追問。每個回答先在筆記裡搜尋，再（有 API 金鑰時）請 AI 根據段落回答，並附出處。
// 對話紀錄存在這台裝置（瀏覽器的 localStorage），可以開新對話、切換或刪除舊對話。
import { h, renderMarkdown, hydrate, openNote, toast } from './ui.js';
import { vault } from './vault.js';
import { snippet, fuseHits } from './search.js';
import { isFulltext } from './pdftext.js';
import { aiEnabled, aiName, answer, searchKeywords } from './ai.js';
import { sourceSite, isNewsDoc } from './notes.js';
import { speechSupported, createDictation, UNSUPPORTED_MSG } from './voice.js';
import { loadSettings } from './store.js';

const SUGGEST = ['我之前學過哪些 Python 的東西？', '有沒有踩坑紀錄跟 Nginx 有關？', '第二大腦的資料夾怎麼分？'];
const STORE_KEY = 'sb.chats.v1';
const NEWS_KEY = 'sb-chat-news';
const MAX_CHATS = 40;

// ---- 對話紀錄（存在這台裝置） ----
function loadChats() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '[]').filter((c) => c && Array.isArray(c.messages)); } catch { return []; }
}
function saveChats(list) {
  const keep = list.filter((c) => c.messages.length).sort((a, b) => b.updated - a.updated).slice(0, MAX_CHATS);
  if (!keep.length) { try { localStorage.removeItem(STORE_KEY); } catch { /* ignore */ } return; }
  for (let n = keep.length; n > 0; n--) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(keep.slice(0, n))); return; } catch { /* 空間不夠就少存幾段舊對話 */ }
  }
}
/** 出處只存需要的欄位，避免紀錄太大 */
const packHits = (hits) => hits.map((x) => ({ path: x.doc.path, title: x.doc.title || '', type: x.doc.type || '', heading: x.doc.heading || '', text: String(x.doc.text || '').slice(0, 1500), source: x.doc.source || '' }));

const CJK_RE = /[\u3400-\u9fff]/;
const unpackHits = (list = []) => list.map((d) => ({ doc: d }));
const newChat = () => ({ id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, title: '', updated: Date.now(), messages: [] });

function when(ts) {
  const d = new Date(ts);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function mountChat(root) {
  let chat = newChat();
  let busy = false;
  let controller = null;

  // ---- 畫面 ----
  const log = h('div', { class: 'chat-log', 'aria-live': 'polite' });
  const input = h('textarea', { rows: 1, placeholder: '問你的筆記…（可以打字，或按 🎤 用說的）', 'aria-label': '輸入問題', enterkeyhint: 'send' });
  const mic = h('button', { class: 'composer-btn mic', type: 'button', 'aria-label': '語音輸入', title: '語音輸入（按一下開始說，再按一下停止）' }, '🎤');
  const micHint = h('span', { class: 'mic-hint', 'aria-live': 'polite' });
  const send = h('button', { class: 'composer-btn send', type: 'button', 'aria-label': '送出', title: '送出' }, '↑');
  const modeNote = h('span', { class: 'mode-note' });
  // 每日新聞預設不拿來回答，勾了才一起找
  const newsBox = h('input', { type: 'checkbox', class: 'news-check' });
  try { newsBox.checked = localStorage.getItem(NEWS_KEY) === '1'; } catch { /* ignore */ }
  newsBox.addEventListener('change', () => { try { localStorage.setItem(NEWS_KEY, newsBox.checked ? '1' : '0'); } catch { /* ignore */ } });
  const newsToggle = h('label', { class: 'news-toggle', title: '勾選後，也會從每日新聞摘要裡找答案。問題裡有「新聞」兩個字時會自動一起找' }, newsBox, '📰 包含新聞');
  const title = h('div', { class: 'chat-title' }, '新對話');
  const histBtn = h('button', { class: 'btn small', type: 'button', 'aria-expanded': 'false', title: '以前的對話' }, '🕘 對話紀錄');
  const newBtn = h('button', { class: 'btn small', type: 'button', title: '開始一段新對話' }, '＋ 新對話');
  const histList = h('div', { class: 'hist-list' });
  const drawer = h('aside', { class: 'chat-history', hidden: true, 'aria-label': '對話紀錄' },
    h('div', { class: 'hist-head' }, h('strong', {}, '過去的問答'), h('span', { class: 'muted small' }, '只存在這台裝置'),
      h('button', { class: 'icon-btn hist-close', type: 'button', 'aria-label': '關閉對話紀錄', onclick: () => toggleDrawer(false) }, '✕')),
    h('button', { class: 'btn small hist-new', type: 'button', onclick: () => newBtn.click() }, '＋ 新對話'),
    histList);

  const composer = h('div', { class: 'composer' },
    input,
    h('div', { class: 'composer-row' }, mic, micHint, modeNote, h('span', { class: 'grow' }), newsToggle, send));

  // 寬的畫面：對話紀錄常駐在左側；窄的畫面（手機、右側開著原文時）：按「🕘 對話紀錄」才打開
  root.append(h('div', { class: 'chat-shell' },
    drawer,
    h('div', { class: 'chat' },
      h('div', { class: 'chat-top' }, histBtn, title, newBtn),
      log, composer)));

  const refreshMode = () => {
    modeNote.textContent = aiEnabled() ? `${aiName()} 會根據你的筆記回答` : '搜尋模式：列出相關筆記段落';
    modeNote.title = aiEnabled()
      ? `先搜尋你的筆記，再請 ${aiName()} 整理答案，可以接著追問。`
      : '到「設定」加上 Claude 或 Gemini 的 API 金鑰，就能讓 AI 整理成答案、可以追問。';
  };
  refreshMode();
  root.addEventListener('view-shown', refreshMode);

  // ---- 輸入框 ----
  const autosize = () => { input.style.height = 'auto'; input.style.height = Math.min(200, input.scrollHeight) + 'px'; };
  // 手機、平板：Enter 換行，按 ↑ 送出；電腦：Enter 送出，Shift+Enter 換行
  const touch = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  input.addEventListener('input', autosize);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch()) { e.preventDefault(); ask(input.value); }
  });
  send.addEventListener('click', () => (busy ? controller?.abort() : ask(input.value)));

  // ---- 語音輸入 ----
  // 說完停一下（預設 1.5 秒）就自動送出，送出前畫面會倒數，可以按「取消」。設定頁可以關掉或調整秒數。
  let base = '';
  let silenceTimer = null;
  let tickTimer = null;
  let deadline = 0;
  let lastHeard = 0;
  let autoCancelled = false;
  let handsFreeArmed = false; // 這一題是用語音送出的，回答完要不要再聽
  const prefs = () => {
    const st = loadSettings();
    const sec = Math.min(5, Math.max(0.8, Number(st.voiceSilence) || 1.5));
    return { auto: st.voiceAutoSend !== false, wait: sec * 1000, handsFree: st.voiceHandsFree === true };
  };
  const counting = () => !!silenceTimer;

  function renderHint() {
    if (counting()) {
      const left = Math.max(0, deadline - Date.now());
      // 還在說話時（剛收到聲音）不顯示倒數，免得一直跳
      if (Date.now() - lastHeard > 400) {
        micHint.className = 'mic-hint counting';
        micHint.replaceChildren(
          h('span', {}, `${(left / 1000).toFixed(1)} 秒後送出`),
          h('button', { type: 'button', class: 'hint-cancel', onclick: cancelAuto }, '取消'));
        return;
      }
    }
    micHint.className = 'mic-hint';
    if (dictation.listening) micHint.textContent = prefs().auto ? '聆聽中…說完停一下就會送出' : '聆聽中…說完再按一次 🎤';
    else micHint.textContent = '';
  }
  function clearCountdown() {
    clearTimeout(silenceTimer); clearInterval(tickTimer);
    silenceTimer = tickTimer = null;
  }
  function armCountdown() {
    const p = prefs();
    if (!p.auto || autoCancelled || !input.value.trim()) return;
    clearCountdown();
    deadline = Date.now() + p.wait;
    silenceTimer = setTimeout(voiceSend, p.wait);
    tickTimer = setInterval(renderHint, 100);
  }
  function voiceSend() {
    clearCountdown();
    if (dictation.listening) dictation.stop();
    renderHint();
    if (busy) return; // 上一題還在回答，文字留在輸入框
    ask(input.value, { voice: true });
  }
  function cancelAuto() {
    autoCancelled = true;
    clearCountdown();
    if (dictation.listening) dictation.stop();
    renderHint();
    toast('已取消自動送出，可以修改後按 ↑ 送出');
    input.focus?.();
  }
  const dictation = createDictation({
    lang: 'zh-TW',
    onText: (fin, interim) => {
      input.value = base + fin + interim; autosize();
      lastHeard = Date.now();
      armCountdown();
      renderHint();
    },
    onState: (on) => {
      mic.classList.toggle('on', on);
      mic.setAttribute('aria-label', on ? '停止語音輸入' : '語音輸入');
      renderHint();
      if (!on && !counting()) input.focus?.();
    },
    onError: (msg) => { clearCountdown(); renderHint(); toast(msg, 8000); },
  });
  function listen() {
    if (!speechSupported()) { toast(UNSUPPORTED_MSG, 8000); return; }
    autoCancelled = false;
    clearCountdown();
    base = input.value && !/\s$/.test(input.value) ? `${input.value} ` : input.value;
    dictation.start();
  }
  if (!speechSupported()) { mic.classList.add('unsupported'); mic.title = UNSUPPORTED_MSG; }
  mic.addEventListener('click', () => {
    if (counting() || dictation.listening) {
      // 開著自動送出時，按 🎤 等於「說完了，現在送出」
      if (prefs().auto && input.value.trim() && !autoCancelled) { voiceSend(); return; }
      clearCountdown(); dictation.stop(); renderHint(); return;
    }
    listen();
  });
  // 自己動手改文字，就不自動送出
  input.addEventListener('keydown', () => { if (counting()) cancelAutoQuiet(); });
  input.addEventListener('pointerdown', () => { if (counting()) cancelAutoQuiet(); });
  function cancelAutoQuiet() { autoCancelled = true; clearCountdown(); if (dictation.listening) dictation.stop(); renderHint(); }

  // ---- 對話紀錄 ----
  function toggleDrawer(open = drawer.hidden) {
    drawer.hidden = !open;
    histBtn.setAttribute('aria-expanded', String(open));
    if (open) renderHistory();
  }
  histBtn.addEventListener('click', () => toggleDrawer());
  newBtn.addEventListener('click', () => { if (busy) controller?.abort(); startChat(newChat()); input.focus?.(); });

  function renderHistory() {
    const chats = loadChats();
    if (!chats.length) { histList.replaceChildren(h('p', { class: 'muted small' }, '還沒有對話紀錄。')); return; }
    histList.replaceChildren(
      ...chats.map((c) => h('div', { class: `hist-item${c.id === chat.id ? ' current' : ''}` },
        h('button', { type: 'button', class: 'hist-open', 'aria-current': c.id === chat.id ? 'true' : null, onclick: () => { if (busy) controller?.abort(); startChat(loadChats().find((x) => x.id === c.id) || c); toggleDrawer(false); } },
          h('span', { class: 't' }, c.title || '（沒有標題）'), h('span', { class: 'd' }, `${when(c.updated)} · ${c.messages.filter((m) => m.role === 'user').length} 問`)),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': `刪除「${c.title}」`, title: '刪除這段對話', onclick: () => {
          if (!confirm(`刪除對話「${c.title}」？`)) return;
          saveChats(loadChats().filter((x) => x.id !== c.id));
          if (c.id === chat.id) startChat(newChat());
          renderHistory();
        } }, '🗑'))),
      h('button', { type: 'button', class: 'btn small danger', onclick: () => {
        if (!confirm('刪除這台裝置上的全部對話紀錄？')) return;
        saveChats([]); startChat(newChat()); renderHistory();
      } }, '全部刪除'));
  }

  function persist() {
    chat.updated = Date.now();
    chat.title ||= (chat.messages.find((m) => m.role === 'user')?.text || '').replace(/\s+/g, ' ').slice(0, 30);
    title.textContent = chat.title || '新對話';
    saveChats([chat, ...loadChats().filter((c) => c.id !== chat.id)]);
    renderHistory();
  }

  function startChat(c) {
    chat = c;
    title.textContent = c.title || '新對話';
    renderHistory();
    log.replaceChildren();
    if (!c.messages.length) { log.append(emptyState()); return; }
    c.messages.forEach((m, i) => {
      if (m.role === 'user') log.append(userBubble(m.text));
      else log.append(botMessage(m, c.messages[i - 1]?.text || '', i === c.messages.length - 1));
    });
    scroll(true);
  }

  function emptyState() {
    return h('div', { class: 'chat-empty' },
      h('div', { class: 'hello' }, '🧠'),
      h('h2', {}, '今天想找什麼？'),
      h('p', {}, '問任何你記過的東西，我會從筆記庫找答案、附上出處，也可以接著追問。'),
      h('div', { class: 'chips' }, SUGGEST.map((q) => h('button', { class: 'chip', type: 'button', onclick: () => ask(q) }, q))));
  }

  const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 120;
  function scroll(force = false) { if (force || nearBottom()) log.scrollTop = log.scrollHeight; }

  // ---- 訊息 ----
  function userBubble(text) { return h('div', { class: 'msg user' }, text); }

  function botMessage(m, q, isLast) {
    const box = h('div', { class: 'msg bot' });
    const md = h('div', { class: 'md' });
    box.append(md);
    fillBot(box, md, m, q, isLast);
    return box;
  }

  function fillBot(box, md, m, q, isLast) {
    const hits = unpackHits(m.hits);
    md.classList.remove('typing');
    if (m.error) {
      md.replaceChildren(h('p', { class: 'error' }, m.error));
    } else if (m.mode === 'search') {
      if (!hits.length) md.innerHTML = '<p>筆記裡找不到相關內容。可以換個關鍵字試試，例如用英文術語或較短的詞。</p>';
      else md.innerHTML = `<p>在 ${new Set(hits.map((x) => x.doc.path)).size} 篇筆記裡找到 ${hits.length} 段相關內容，點下面的來源可以看全文：</p>`;
    } else {
      md.innerHTML = renderCited(m.text || '', hits.length);
      wireCites(md, hits);
      hydrate(md);
    }
    if (m.stopped) md.append(h('p', { class: 'muted small' }, '（已停止）'));
    box.querySelectorAll('.sources, .msg-actions').forEach((x) => x.remove());
    if (!m.error && (m.mode === 'search' ? hits.length : !m.stopped || m.text)) box.append(sourceList(hits, m.keywords?.length ? `${q} ${m.keywords.join(' ')}` : q, m.mode === 'search' ? null : usedRefs(m.text || '')));
    const acts = h('div', { class: 'msg-actions' });
    if (m.text) acts.append(h('button', { type: 'button', class: 'act', title: '複製回答', onclick: () => copy(m.text) }, '📋 複製'));
    if (isLast) acts.append(h('button', { type: 'button', class: 'act retry', title: '重新回答這一題', onclick: () => retry() }, '↻ 重新回答'));
    if (acts.childNodes.length) box.append(acts);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('已複製'); } catch { toast('這個瀏覽器不能自動複製，請長按文字自己選取。'); }
  }

  function retry() {
    if (busy) return;
    const last = chat.messages[chat.messages.length - 1];
    if (last?.role !== 'assistant') return;
    chat.messages.pop();
    const q = chat.messages.pop()?.text;
    log.lastElementChild?.remove(); log.lastElementChild?.remove();
    if (q) ask(q);
  }

  function setBusy(on) {
    busy = on;
    send.classList.toggle('stop', on);
    send.textContent = on ? '■' : '↑';
    send.setAttribute('aria-label', on ? '停止回答' : '送出');
    send.title = on ? '停止回答' : '送出';
  }

  async function ask(q, { voice = false } = {}) {
    q = String(q || '').trim();
    if (!q || busy) return;
    handsFreeArmed = voice;
    if (!vault.configured()) { toast('請先到「設定」連上 GitHub 筆記庫'); location.hash = '#settings'; return; }
    clearCountdown();
    if (dictation.listening) dictation.stop();
    setBusy(true);
    log.querySelector('.chat-empty')?.remove();
    log.querySelectorAll('.act.retry').forEach((b) => b.remove());
    input.value = ''; autosize();

    // 這一題之前的對話，給 AI 當上下文（只放 AI 正常回答過的）
    const prior = [];
    for (let i = 0; i + 1 < chat.messages.length; i++) {
      const a = chat.messages[i]; const b = chat.messages[i + 1];
      if (a.role === 'user' && b.role === 'assistant' && b.mode === 'ai' && !b.error && b.text) { prior.push({ role: 'user', content: a.text }, { role: 'assistant', content: b.text }); i++; }
    }
    const lastQuestion = [...chat.messages].reverse().find((m) => m.role === 'user')?.text || '';

    chat.messages.push({ role: 'user', text: q });
    log.append(userBubble(q));
    const box = h('div', { class: 'msg bot' });
    const md = h('div', { class: 'md typing' }, '搜尋筆記中…');
    box.append(md);
    log.append(box); scroll(true);
    persist();

    const m = { role: 'assistant', text: '', hits: [], mode: aiEnabled() ? 'ai' : 'search' };
    controller = new AbortController();
    const signal = controller.signal;
    try {
      await vault.load();
      // 追問時把上一題一起拿去搜尋，例如「那它的設定呢？」
      // 沒勾「包含新聞」時，把每日新聞的段落排除；問題裡提到新聞就自動一起找
      const withNews = newsBox.checked || asksForNews(q) || asksForNews(lastQuestion);
      const find = (s) => (withNews ? vault.search(s, { limit: 8 }) : vault.search(s, { limit: 24 }).filter((x) => !isNewsDoc(x.doc)).slice(0, 8));
      let hits = find(asksForNews(q) ? newsQuery(q) : q);
      if (lastQuestion && hits.length < 3) {
        const more = find(`${lastQuestion} ${q}`);
        const seen = new Set(hits.map((x) => x.doc.id));
        hits = hits.concat(more.filter((x) => !seen.has(x.doc.id))).slice(0, 8);
      }
      // 中文問題請 AI 補上英文關鍵字，才找得到英文手冊、PDF 全文
      if (m.mode === 'ai' && CJK_RE.test(q)) {
        md.textContent = '找關鍵字中…';
        const kw = await searchKeywords({ question: q, history: prior, signal });
        if (signal.aborted) throw new Error('aborted');
        if (kw.length) {
          m.keywords = kw;
          hits = fuseHits([hits, find(kw.join(' '))]);
        }
      }
      m.hits = packHits(hits);
      if (signal.aborted) throw new Error('aborted');

      if (m.mode === 'ai') {
        md.textContent = '';
        await answer({
          question: q, hits, history: prior, signal,
          onText: (t) => { m.text += t; md.innerHTML = renderCited(m.text, hits.length); scroll(); },
        });
      }
    } catch (e) {
      if (signal.aborted) m.stopped = true;
      else m.error = e.message || String(e);
    } finally {
      chat.messages.push(m);
      fillBot(box, md, m, q, true);
      persist();
      controller = null;
      setBusy(false);
      scroll();
      // 免手持：用語音問的，回答完自動再聽下一句
      if (handsFreeArmed && prefs().handsFree && !m.error && !m.stopped && speechSupported()) {
        setTimeout(() => { if (!busy && !dictation.listening) listen(); }, 600);
      }
    }
  }

  startChat(chat);
}

/** 問題本身就是在找新聞，例如「找一下關於某公司的新聞」 */
export function asksForNews(q) {
  return /新聞|時事|頭條|報導|news\b/i.test(String(q || ''));
}

/** 找新聞的問題拿掉「找一下關於…的新聞」這類字，只留要找的東西，不然「新聞」「關於」會蓋過真正的關鍵字 */
export function newsQuery(q) {
  const s = String(q || '')
    .replace(/(幫我|請|可以)?(找|查|搜尋|搜)(一下|看看)?|關於|有關|相關的?|最近的?|今天的?|有沒有|是不是|有什麼|有哪些|什麼|哪些|重要的?|大事|的?(新聞|時事|頭條|報導)|news\b/gi, ' ')
    .replace(/[「」"'“”？?！!。，,：:]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  // 只問「今天有什麼新聞」：找每日新聞的摘要
  return s || '每日新聞 三行摘要';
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
    if (hit) openNote(hit.doc.path, { text: hit.doc.text, heading: hit.doc.heading });
  }));
}

/** 出處清單：編號、檔案路徑、段落小標與預覽。used 有值時，只列回答裡真的引用到的 */
function sourceList(hits, q, used) {
  const items = hits.map((x, i) => ({ x, n: i + 1 })).filter(({ n }) => !used || used.has(n));
  if (!items.length) return h('div', { class: 'sources' }, h('span', { class: 'label' }, '這個回答沒有引用到筆記。'));
  return h('div', { class: 'sources' },
    h('span', { class: 'label' }, '出處'),
    items.map(({ x, n }) => h('button', { class: 'src', type: 'button', onclick: () => openNote(x.doc.path, { text: x.doc.text, heading: x.doc.heading }) },
      h('span', { class: 'n' }, `[${n}]`),
      h('span', {},
        h('span', { class: 'p' }, srcLabel(x.doc)),
        siteTag(x.doc.source),
        h('span', { class: 's' }, snippet(x.doc.text, q))))));
}

/** 出處標題：PDF 全文顯示「📄 書名 › 第 N 頁」，其他顯示檔案路徑 */
function srcLabel(d) {
  if (d.type === 'fulltext' || isFulltext(d.path)) return `📄 ${String(d.title || d.path).replace(/（PDF 全文）$/, '')}${d.heading ? ` › ${d.heading}` : ''}`;
  return d.path + (d.heading ? ` › ${d.heading}` : '');
}

/** 筆記的 source 是網址時，標出是從哪個網站來的 */
function siteTag(source) {
  const s = sourceSite(source);
  return s ? h('span', { class: 'site', title: s.url }, `🌐 來自 ${s.site}`) : null;
}
