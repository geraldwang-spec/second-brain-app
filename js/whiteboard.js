// 手寫白板：支援觸控筆壓力、手指捲動與雙指縮放、螢光筆、橡皮擦、文字、復原／重做。
// 存檔時同時存 PNG（給 Obsidian 顯示）和 JSON（之後可以再打開編輯），並建立一篇白板筆記。
import { h, toast } from './ui.js';
import { vault } from './vault.js';
import { buildNote, noteFileName, safeTitle, timestamp, linkName } from './notes.js';
import { aiEnabled, organize } from './ai.js';
import { bytesToBase64 } from './github.js';

// 黑底白板：預設白色筆，其餘顏色選在黑底上看得清楚的亮色
const BOARD_BG = '#121417';
const GRID_LINE = '#2a2f36';
const COLORS = ['#f1f3f5', '#4dabf7', '#ff6b6b', '#69db7c', '#ffd43b', '#da77f2'];
// 舊版白底用的深色筆，在黑底上改畫成白色
const DARK_INK = new Set(['#1f2328', '#000', '#000000']);
const ink = (c) => (DARK_INK.has(String(c).toLowerCase()) ? COLORS[0] : c);
const DRAFT_KEY = 'sb.whiteboard.draft.v1';

export function mountWhiteboard(root) {
  const st = {
    items: [], undo: [], redo: [],
    view: { x: 0, y: 0, s: 1 },
    tool: 'pen', color: COLORS[0], width: 3, bg: 'grid',
    fingerPans: false, // 偵測到觸控筆後，手指改成捲動（避免手掌誤觸）
    meta: { id: '', title: '', notePath: '' },
  };

  const canvas = h('canvas', { 'aria-label': '白板畫布' });
  const wrap = h('div', { class: 'board-wrap' }, canvas);
  const ctx = canvas.getContext('2d');

  const toolBtn = (id, label, title) => h('button', { class: 'tool', type: 'button', title, 'aria-label': title, 'data-tool': id, onclick: () => setTool(id) }, label);
  const tools = [toolBtn('pen', '✏️', '筆'), toolBtn('hl', '🖍️', '螢光筆'), toolBtn('eraser', '🧽', '橡皮擦'), toolBtn('text', 'T', '文字'), toolBtn('pan', '✋', '移動畫面')];
  const swatches = COLORS.map((c) => h('button', { class: 'swatch', type: 'button', style: `background:${c}`, 'aria-label': `顏色 ${c}`, onclick: () => { st.color = c; syncBar(); } }));
  const width = h('input', { type: 'range', min: 1, max: 24, value: st.width, 'aria-label': '粗細', oninput: (e) => { st.width = +e.target.value; } });
  const fingerBtn = h('button', { class: 'tool', type: 'button', title: '手指只捲動（用觸控筆寫字時開啟）', 'aria-label': '手指只捲動', onclick: () => { st.fingerPans = !st.fingerPans; syncBar(); toast(st.fingerPans ? '手指只捲動，用筆寫字' : '手指也可以寫字'); } }, '☝️');
  const bgSel = h('select', { 'aria-label': '背景', style: 'width:auto;padding:6px', onchange: (e) => { st.bg = e.target.value; render(); saveDraft(); } },
    h('option', { value: 'grid' }, '方格'), h('option', { value: 'lines' }, '橫線'), h('option', { value: 'blank' }, '空白'));
  const titleInput = h('input', { type: 'text', class: 'board-title', placeholder: '白板標題', 'aria-label': '白板標題', oninput: (e) => { st.meta.title = e.target.value; saveDraft(); } });
  const openSel = h('select', { 'aria-label': '開啟舊白板', style: 'width:auto;max-width:150px;padding:6px' });
  const act = (label, title, fn) => h('button', { class: 'tool', type: 'button', title, 'aria-label': title, onclick: fn }, label);

  const bar = h('div', { class: 'board-bar' },
    tools, h('span', { class: 'sep' }), swatches, width, h('span', { class: 'sep' }),
    act('↶', '復原', undo), act('↷', '重做', redo), act('🗑️', '清除全部', clearAll), act('⤢', '回到全部內容', fitView), fingerBtn, bgSel,
    h('span', { class: 'sep' }), titleInput, openSel, act('＋', '新白板', newBoard), act('💾', '存到筆記庫', save));
  root.append(h('div', { class: 'board' }, bar, wrap));

  function setTool(t) { st.tool = t; syncBar(); }
  function syncBar() {
    tools.forEach((b) => b.classList.toggle('active', b.dataset.tool === st.tool));
    swatches.forEach((b, i) => b.classList.toggle('active', COLORS[i] === st.color));
    fingerBtn.classList.toggle('active', st.fingerPans);
    canvas.style.cursor = st.tool === 'pan' ? 'grab' : st.tool === 'text' ? 'text' : 'crosshair';
  }

  // ---- 座標轉換與繪圖 ----
  let dpr = 1;
  function resize() {
    dpr = window.devicePixelRatio || 1;
    const r = wrap.getBoundingClientRect();
    if (!r.width) return;
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    render();
  }
  new ResizeObserver(resize).observe(wrap);

  const toWorld = (sx, sy) => [sx / st.view.s + st.view.x, sy / st.view.s + st.view.y];

  function drawBackground(c, w, hgt, view) {
    c.fillStyle = BOARD_BG;
    c.fillRect(0, 0, w, hgt);
    if (st.bg === 'blank') return;
    const gap = 32 * view.s;
    if (gap < 6) return;
    c.strokeStyle = GRID_LINE;
    c.lineWidth = 1;
    c.beginPath();
    const ox = (-view.x * view.s) % gap;
    const oy = (-view.y * view.s) % gap;
    if (st.bg === 'grid') for (let x = ox; x < w; x += gap) { c.moveTo(x, 0); c.lineTo(x, hgt); }
    for (let y = oy; y < hgt; y += gap) { c.moveTo(0, y); c.lineTo(w, y); }
    c.stroke();
  }

  function drawItem(c, it, view) {
    const tx = (x) => (x - view.x) * view.s;
    const ty = (y) => (y - view.y) * view.s;
    const color = ink(it.color);
    if (it.k === 't') {
      c.fillStyle = color;
      c.font = `${it.size * view.s}px -apple-system, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
      c.textBaseline = 'top';
      it.text.split('\n').forEach((ln, i) => c.fillText(ln, tx(it.x), ty(it.y) + i * it.size * 1.3 * view.s));
      return;
    }
    const pts = it.pts;
    c.save();
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.strokeStyle = color;
    if (it.k === 'hl') { c.globalAlpha = 0.4; c.lineCap = 'butt'; }
    if (pts.length === 1) {
      c.fillStyle = color;
      c.beginPath(); c.arc(tx(pts[0][0]), ty(pts[0][1]), (it.w * view.s) / 2, 0, Math.PI * 2); c.fill();
    } else if (it.pressure) {
      for (let i = 1; i < pts.length; i++) {
        c.lineWidth = Math.max(0.5, it.w * view.s * (0.35 + pts[i][2] * 1.1));
        c.beginPath(); c.moveTo(tx(pts[i - 1][0]), ty(pts[i - 1][1])); c.lineTo(tx(pts[i][0]), ty(pts[i][1])); c.stroke();
      }
    } else {
      c.lineWidth = it.w * view.s;
      c.beginPath();
      c.moveTo(tx(pts[0][0]), ty(pts[0][1]));
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        c.quadraticCurveTo(tx(pts[i][0]), ty(pts[i][1]), tx(mx), ty(my));
      }
      const last = pts[pts.length - 1];
      c.lineTo(tx(last[0]), ty(last[1]));
      c.stroke();
    }
    c.restore();
  }

  function render() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = canvas.width / dpr, hgt = canvas.height / dpr;
    drawBackground(ctx, w, hgt, st.view);
    for (const it of st.items) drawItem(ctx, it, st.view);
    if (current) drawItem(ctx, current, st.view);
  }

  // ---- 編輯紀錄 ----
  function commitChange(mut) {
    st.undo.push(st.items.slice());
    if (st.undo.length > 100) st.undo.shift();
    st.redo = [];
    mut();
    render();
    saveDraft();
  }
  function undo() { if (!st.undo.length) return; st.redo.push(st.items); st.items = st.undo.pop(); render(); saveDraft(); }
  function redo() { if (!st.redo.length) return; st.undo.push(st.items); st.items = st.redo.pop(); render(); saveDraft(); }
  function clearAll() { if (st.items.length && confirm('清除白板上的全部內容？（可以按復原找回）')) commitChange(() => { st.items = []; }); }

  // ---- 輸入 ----
  const pointers = new Map();
  let current = null;      // 正在畫的筆畫
  let gesture = null;      // 'draw' | 'erase' | 'pan' | 'pinch'
  let panStart = null;
  let pinchStart = null;
  let erasedSomething = false;

  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (e.pointerType === 'pen' && !st.fingerPans) { st.fingerPans = true; syncBar(); }
    const [sx, sy] = local(e);
    pointers.set(e.pointerId, { x: sx, y: sy, type: e.pointerType });

    const touches = [...pointers.values()].filter((p) => p.type === 'touch');
    if (touches.length >= 2) { // 雙指：縮放與移動，取消正在畫的線
      current = null; gesture = 'pinch'; pinchStart = pinchState(); render(); return;
    }
    const panning = st.tool === 'pan' || e.button === 1 || (st.fingerPans && e.pointerType === 'touch') || spaceDown;
    if (panning) { gesture = 'pan'; panStart = { sx, sy, vx: st.view.x, vy: st.view.y }; canvas.style.cursor = 'grabbing'; return; }
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const [wx, wy] = toWorld(sx, sy);
    if (st.tool === 'text') { addText(wx, wy); return; }
    if (st.tool === 'eraser') { gesture = 'erase'; erasedSomething = false; st.undo.push(st.items.slice()); st.redo = []; eraseAt(wx, wy); return; }
    gesture = 'draw';
    const usePressure = e.pointerType === 'pen' && st.tool === 'pen';
    current = { k: st.tool === 'hl' ? 'hl' : 's', color: st.color, w: st.tool === 'hl' ? st.width * 4 + 6 : st.width, pressure: usePressure, pts: [[r1(wx), r1(wy), r2(e.pressure || 0.5)]] };
    render();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const [sx, sy] = local(e);
    pointers.get(e.pointerId).x = sx; pointers.get(e.pointerId).y = sy;
    if (gesture === 'pinch') { applyPinch(); return; }
    if (gesture === 'pan') { st.view.x = panStart.vx - (sx - panStart.sx) / st.view.s; st.view.y = panStart.vy - (sy - panStart.sy) / st.view.s; render(); return; }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs.length ? evs : [e]) {
      const [lx, ly] = local(ev);
      const [wx, wy] = toWorld(lx, ly);
      if (gesture === 'erase') eraseAt(wx, wy);
      else if (gesture === 'draw' && current) {
        const last = current.pts[current.pts.length - 1];
        if (Math.hypot(wx - last[0], wy - last[1]) * st.view.s < 0.8) continue;
        current.pts.push([r1(wx), r1(wy), r2(ev.pressure || 0.5)]);
        // 只畫新增的這一段，速度比整張重畫快
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (current.k === 's') drawItem(ctx, { ...current, pts: current.pts.slice(-3) }, st.view);
      }
    }
    if (gesture === 'draw' && current?.k === 'hl') render();
  });

  const end = (e) => {
    pointers.delete(e.pointerId);
    if (gesture === 'pinch') { if (pointers.size < 2) { gesture = null; } return; }
    if (gesture === 'draw' && current) { const it = current; current = null; commitChange(() => st.items.push(it)); }
    else if (gesture === 'erase') { if (!erasedSomething) st.undo.pop(); else saveDraft(); }
    if (gesture === 'pan') syncBar();
    gesture = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [sx, sy] = local(e);
    if (e.ctrlKey || e.metaKey) zoomAt(sx, sy, Math.exp(-e.deltaY * 0.01));
    else { st.view.x += e.deltaX / st.view.s; st.view.y += e.deltaY / st.view.s; render(); }
  }, { passive: false });

  function pinchState() {
    const t = [...pointers.values()].filter((p) => p.type === 'touch').slice(0, 2);
    const cx = (t[0].x + t[1].x) / 2, cy = (t[0].y + t[1].y) / 2;
    return { d: Math.hypot(t[0].x - t[1].x, t[0].y - t[1].y), cx, cy, view: { ...st.view }, world: toWorld(cx, cy) };
  }
  function applyPinch() {
    const t = [...pointers.values()].filter((p) => p.type === 'touch').slice(0, 2);
    if (t.length < 2) return;
    const cx = (t[0].x + t[1].x) / 2, cy = (t[0].y + t[1].y) / 2;
    const d = Math.hypot(t[0].x - t[1].x, t[0].y - t[1].y);
    const s = clamp(pinchStart.view.s * (d / pinchStart.d), 0.2, 6);
    st.view.s = s;
    st.view.x = pinchStart.world[0] - cx / s;
    st.view.y = pinchStart.world[1] - cy / s;
    render();
  }
  function zoomAt(sx, sy, f) {
    const [wx, wy] = toWorld(sx, sy);
    st.view.s = clamp(st.view.s * f, 0.2, 6);
    st.view.x = wx - sx / st.view.s; st.view.y = wy - sy / st.view.s;
    render();
  }

  function eraseAt(wx, wy) {
    const r = Math.max(10, st.width * 2) / st.view.s;
    const before = st.items.length;
    st.items = st.items.filter((it) => {
      if (it.k === 't') {
        const w = Math.max(...it.text.split('\n').map((l) => l.length)) * it.size, hh = it.text.split('\n').length * it.size * 1.3;
        return !(wx >= it.x - r && wx <= it.x + w + r && wy >= it.y - r && wy <= it.y + hh + r);
      }
      return !it.pts.some((p, i) => {
        if (Math.hypot(p[0] - wx, p[1] - wy) < r + it.w / 2) return true;
        const q = it.pts[i + 1];
        return q && distSeg(wx, wy, p, q) < r + it.w / 2;
      });
    });
    if (st.items.length !== before) { erasedSomething = true; render(); }
  }

  function addText(wx, wy) {
    const t = prompt('輸入文字');
    if (!t || !t.trim()) return;
    commitChange(() => st.items.push({ k: 't', x: r1(wx), y: r1(wy), text: t, color: st.color, size: 14 + st.width * 2 }));
  }

  let spaceDown = false;
  window.addEventListener('keydown', (e) => {
    if (root.hidden || e.target.closest?.('input,textarea,select')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if (e.code === 'Space') { spaceDown = true; canvas.style.cursor = 'grab'; }
    else if (!e.ctrlKey && !e.metaKey) {
      const map = { p: 'pen', h: 'hl', e: 'eraser', t: 'text', v: 'pan' };
      if (map[e.key]) setTool(map[e.key]);
    }
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; syncBar(); } });

  // ---- 內容範圍、匯出 ----
  function bounds() {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const it of st.items) {
      if (it.k === 't') {
        const lines = it.text.split('\n');
        x1 = Math.min(x1, it.x); y1 = Math.min(y1, it.y);
        x2 = Math.max(x2, it.x + Math.max(...lines.map((l) => l.length)) * it.size);
        y2 = Math.max(y2, it.y + lines.length * it.size * 1.3);
      } else for (const p of it.pts) {
        x1 = Math.min(x1, p[0] - it.w); y1 = Math.min(y1, p[1] - it.w);
        x2 = Math.max(x2, p[0] + it.w); y2 = Math.max(y2, p[1] + it.w);
      }
    }
    return x1 === Infinity ? null : { x1, y1, x2, y2 };
  }

  function fitView() {
    const b = bounds();
    const w = canvas.width / dpr, hgt = canvas.height / dpr;
    if (!b) { st.view = { x: 0, y: 0, s: 1 }; render(); return; }
    const s = clamp(Math.min(w / (b.x2 - b.x1 + 80), hgt / (b.y2 - b.y1 + 80)), 0.2, 2);
    st.view = { s, x: (b.x1 + b.x2) / 2 - w / 2 / s, y: (b.y1 + b.y2) / 2 - hgt / 2 / s };
    render();
  }

  async function exportPNG() {
    const b = bounds();
    if (!b) return null;
    const pad = 40;
    const w = b.x2 - b.x1 + pad * 2, hgt = b.y2 - b.y1 + pad * 2;
    const scale = Math.min(2, 4096 / Math.max(w, hgt));
    const off = document.createElement('canvas');
    off.width = Math.ceil(w * scale); off.height = Math.ceil(hgt * scale);
    const c = off.getContext('2d');
    const view = { x: b.x1 - pad, y: b.y1 - pad, s: scale };
    const bg = st.bg; st.bg = 'blank';
    drawBackground(c, off.width, off.height, view);
    st.bg = bg;
    for (const it of st.items) drawItem(c, it, view);
    const blob = await new Promise((res) => off.toBlob(res, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  }

  // ---- 存檔與開啟 ----
  let draftTimer;
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ items: st.items, meta: st.meta, bg: st.bg })); } catch { /* 空間不足時略過 */ }
    }, 400);
  }
  function loadData(d) {
    st.items = Array.isArray(d.items) ? d.items : [];
    st.meta = { id: '', title: '', notePath: '', ...(d.meta || {}) };
    st.bg = d.bg || 'grid';
    st.undo = []; st.redo = [];
    titleInput.value = st.meta.title || '';
    bgSel.value = st.bg;
    requestAnimationFrame(fitView);
  }
  function newBoard() {
    if (st.items.length && !confirm('開新白板？目前沒存的內容會消失。')) return;
    loadData({ items: [], meta: {} });
    st.view = { x: 0, y: 0, s: 1 };
    openSel.value = '';
    saveDraft();
  }

  async function refreshOpenList() {
    if (!vault.configured()) { openSel.replaceChildren(h('option', { value: '' }, '開啟舊白板')); return; }
    await vault.load().catch(() => {});
    const list = vault.whiteboards();
    openSel.replaceChildren(h('option', { value: '' }, list.length ? '開啟舊白板…' : '還沒有存過白板'),
      ...list.map((p) => h('option', { value: p }, p.split('/').pop().replace(/\.json$/, ''))));
  }
  openSel.addEventListener('change', async () => {
    const p = openSel.value;
    if (!p) return;
    if (st.items.length && !confirm('開啟這個白板？目前沒存的內容會消失。')) { openSel.value = ''; return; }
    try {
      const d = JSON.parse(await vault.readText(p));
      loadData({ items: d.items, meta: { id: d.id, title: d.title, notePath: d.notePath }, bg: d.bg });
      saveDraft();
      toast(`已開啟「${d.title || d.id}」`);
    } catch (e) { toast(`開不起來：${e.message}`, 5000); }
  });

  async function save() {
    if (!vault.configured()) { toast('請先到「設定」連上 GitHub 筆記庫'); location.hash = '#settings'; return; }
    if (!st.items.length) { toast('白板是空的'); return; }
    let title = st.meta.title?.trim();
    if (!title) { title = prompt('白板標題', '白板筆記'); if (!title) return; st.meta.title = title; titleInput.value = title; }
    const useAI = aiEnabled() && confirm('要讓 AI 把手寫內容轉成文字嗎？轉成文字後，對話查詢才找得到白板內容。');
    toast('存檔中…', 10000);
    try {
      await vault.load().catch(() => {});
      const png = await exportPNG();
      const isNew = !st.meta.id;
      if (isNew) st.meta.id = `${timestamp()} ${safeTitle(title)}`;
      const dir = '_attachments/whiteboards';
      const pngName = `${st.meta.id}.png`;
      const jsonPath = `${dir}/${st.meta.id}.json`;
      let transcript = '';
      if (useAI) {
        try { transcript = (await organize({ imageBase64: bytesToBase64(png), imageType: 'image/png', hint: `這是手寫白板「${title}」，請把內容轉成文字（標題、清單、箭頭關係用 Markdown 表示）。` })).transcript || ''; }
        catch (e) { toast(`AI 轉文字失敗：${e.message}`, 5000); }
      }
      const files = [{ path: `${dir}/${pngName}`, content: png }];
      if (isNew || !st.meta.notePath || !vault.exists(st.meta.notePath)) {
        st.meta.notePath = `00_Inbox/${noteFileName(title)}`;
        if (vault.exists(st.meta.notePath)) st.meta.notePath = st.meta.notePath.replace(/\.md$/, ` ${st.meta.id.slice(11, 17)}.md`);
        const body = `## 白板\n![[${pngName}]]\n\n可以在網頁的「白板」頁打開「${st.meta.id}」繼續編輯。\n\n## 手寫內容文字\n${transcript || '（還沒轉成文字）'}`;
        files.push({ path: st.meta.notePath, content: buildNote({ type: 'whiteboard', tags: ['白板'], summary: [], body }) });
      } else if (transcript) {
        const old = await vault.readText(st.meta.notePath);
        const updated = /## 手寫內容文字\n/.test(old)
          ? old.replace(/(## 手寫內容文字\n)[\s\S]*?(?=\n## |\s*$)/, `$1${transcript}\n`)
          : `${old.trimEnd()}\n\n## 手寫內容文字\n${transcript}\n`;
        files.push({ path: st.meta.notePath, content: updated });
      }
      files.push({ path: jsonPath, content: JSON.stringify({ version: 1, id: st.meta.id, title, notePath: st.meta.notePath, bg: st.bg, items: st.items }) });
      await vault.commit(files, `${isNew ? '新增' : '更新'}白板：${title}`);
      saveDraft();
      toast(`已存進筆記庫：${linkName(st.meta.notePath)}`, 4000);
      refreshOpenList();
    } catch (e) { toast(`存檔失敗：${e.message}`, 6000); }
  }

  // 啟動：載入上次沒存完的草稿
  try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); if (d) loadData(d); } catch { /* ignore */ }
  syncBar();
  root.addEventListener('view-shown', () => { resize(); refreshOpenList(); });
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
function distSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  const t = l ? clamp(((px - a[0]) * dx + (py - a[1]) * dy) / l, 0, 1) : 0;
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}
