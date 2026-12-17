// 進入點：切換分頁、顯示筆記庫狀態、註冊離線快取。
import { mountChat } from './chat.js';
import { mountUpload } from './upload.js';
import { mountLibrary } from './library.js';
import { mountWhiteboard } from './whiteboard.js';
import { mountSettings } from './settings.js';
import { initNoteDialog } from './ui.js';
import { vault } from './vault.js';

const views = { chat: mountChat, library: mountLibrary, upload: mountUpload, board: mountWhiteboard, settings: mountSettings };
const mounted = new Set();

function show() {
  let name = location.hash.slice(1);
  if (!views[name]) name = vault.configured() ? 'chat' : 'settings';
  for (const key of Object.keys(views)) {
    const el = document.getElementById(`view-${key}`);
    if (key === name) {
      if (!mounted.has(key)) { views[key](el); mounted.add(key); }
      el.hidden = false;
      el.dispatchEvent(new Event('view-shown'));
    } else el.hidden = true;
  }
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === name));
}

function renderStatus() {
  const el = document.getElementById('vault-status');
  if (!vault.configured()) el.textContent = '尚未連上筆記庫';
  else if (vault.status === 'loading') el.textContent = '讀取筆記庫中…';
  else if (vault.status === 'error') el.textContent = `讀取失敗：${vault.error}`;
  else if (vault.status === 'ready') el.textContent = `${vault.noteCount()} 篇筆記`;
}

vault.addEventListener('change', renderStatus);
window.addEventListener('hashchange', show);
initNoteDialog();
show();
renderStatus();
if (vault.configured()) vault.load().catch(() => {});

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
