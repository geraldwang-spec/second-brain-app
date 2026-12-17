// 設定存在這台裝置的 localStorage；筆記內容快取在 IndexedDB（用檔案 sha 當 key，內容沒變就不重抓）。

const KEY = 'sb.settings.v1';

export const DEFAULT_SETTINGS = {
  owner: '',
  repo: 'second-brain',
  branch: 'main',
  token: '',
  anthropicKey: '',
  model: 'claude-opus-5-5',
  provider: 'claude', // claude | gemini
  geminiKey: '',
  geminiModel: 'gemini-3.1-flash-lite',
  voiceAutoSend: true, // 語音說完停一下就自動送出
  voiceSilence: 1.5, // 停頓幾秒算說完
  voiceHandsFree: false, // 回答完自動再聽下一句
};

export function loadSettings() {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return { ...DEFAULT_SETTINGS }; }
}

export function saveSettings(s) { localStorage.setItem(KEY, JSON.stringify(s)); }

export function clearSettings() { localStorage.removeItem(KEY); }

function openDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('second-brain', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('blobs');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

let dbp = null;
const db = () => (dbp ||= openDB());

export async function cacheGet(sha) {
  try {
    const d = await db();
    return await new Promise((res) => {
      const q = d.transaction('blobs').objectStore('blobs').get(sha);
      q.onsuccess = () => res(q.result);
      q.onerror = () => res(undefined);
    });
  } catch { return undefined; }
}

export async function cachePut(sha, text) {
  try {
    const d = await db();
    d.transaction('blobs', 'readwrite').objectStore('blobs').put(text, sha);
  } catch { /* 快取失敗不影響使用 */ }
}

export async function cacheClear() {
  try {
    const d = await db();
    d.transaction('blobs', 'readwrite').objectStore('blobs').clear();
  } catch { /* ignore */ }
}
