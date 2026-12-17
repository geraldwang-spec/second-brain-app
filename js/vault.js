// 筆記庫：連線、建立搜尋索引、存檔。
import { GitHub } from './github.js';
import { loadSettings, cacheGet, cachePut } from './store.js';
import { SearchIndex, docsFromNote } from './search.js';
import { isIndexable, parseFrontmatter } from './notes.js';

class Vault extends EventTarget {
  constructor() {
    super();
    this.gh = null;
    this.files = [];
    this.texts = new Map(); // path -> text
    this.index = new SearchIndex();
    this.status = 'idle'; // idle | loading | ready | error
    this.error = '';
    this.loadedAt = 0;
    this._loading = null;
  }

  configured() {
    const s = loadSettings();
    return !!(s.owner && s.repo && s.token);
  }

  client() {
    const s = loadSettings();
    if (!this.gh || this.gh.owner !== s.owner || this.gh.repo !== s.repo || this.gh.token !== s.token || this.gh.branch !== s.branch) {
      this.gh = new GitHub({ owner: s.owner, repo: s.repo, branch: s.branch || 'main', token: s.token });
    }
    return this.gh;
  }

  setStatus(status, error = '') {
    this.status = status;
    this.error = error;
    this.dispatchEvent(new Event('change'));
  }

  /** 讀取筆記庫並建立索引。force=false 時，五分鐘內不重抓檔案清單 */
  load(force = false) {
    if (!this.configured()) { this.setStatus('error', '還沒設定 GitHub，請先到「設定」。'); return Promise.resolve(); }
    if (this._loading) return this._loading;
    if (!force && this.status === 'ready' && Date.now() - this.loadedAt < 5 * 60 * 1000) return Promise.resolve();
    this._loading = this._load().finally(() => { this._loading = null; });
    return this._loading;
  }

  async _load() {
    this.setStatus('loading');
    try {
      const gh = this.client();
      this.files = await gh.listFiles();
      const notes = this.files.filter((f) => isIndexable(f.path));
      const texts = new Map();
      let i = 0;
      const worker = async () => {
        while (i < notes.length) {
          const f = notes[i++];
          let t = await cacheGet(f.sha);
          if (t === undefined) {
            t = await gh.getBlobText(f.sha);
            cachePut(f.sha, t);
          }
          texts.set(f.path, t);
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      this.texts = texts;
      const docs = [];
      for (const [p, t] of texts) docs.push(...docsFromNote(p, t));
      this.index = new SearchIndex().build(docs);
      this.loadedAt = Date.now();
      this.setStatus('ready');
    } catch (e) {
      this.setStatus('error', e.message);
      throw e;
    }
  }

  noteCount() { return this.texts.size; }

  search(q, opts) { return this.index.search(q, opts); }

  meta(path) {
    const t = this.texts.get(path);
    return t ? parseFrontmatter(t).data : {};
  }

  whiteboards() {
    return this.files
      .filter((f) => f.path.startsWith('_attachments/whiteboards/') && f.path.endsWith('.json'))
      .map((f) => f.path)
      .sort()
      .reverse();
  }

  exists(path) { return this.files.some((f) => f.path === path); }

  async commit(files, message) {
    const sha = await this.client().commitFiles(files, message);
    // 新檔案馬上可以搜尋，不必等重新載入
    for (const f of files) {
      if (typeof f.content === 'string' && isIndexable(f.path)) this.texts.set(f.path, f.content);
      if (!this.exists(f.path)) this.files.push({ path: f.path, sha: '', size: 0 });
    }
    const docs = [];
    for (const [p, t] of this.texts) docs.push(...docsFromNote(p, t));
    this.index = new SearchIndex().build(docs);
    this.loadedAt = 0; // 下次進來時重抓，拿到正確的 sha
    this.dispatchEvent(new Event('change'));
    return sha;
  }

  /** 搬移或刪除檔案（類別改名、刪除用）。changes 可以混用 {path, content}、{path, sha}、{path, delete:true}。完成後重新讀取筆記庫。 */
  async restructure(changes, message) {
    const sha = await this.client().commitFiles(changes, message);
    if (this._loading) await this._loading.catch(() => {});
    await this.load(true);
    return sha;
  }

  async readText(path) {
    if (this.texts.has(path)) return this.texts.get(path);
    return this.client().getFileText(path);
  }

  async readBytes(path) {
    const f = this.files.find((x) => x.path === path);
    if (f?.sha) return this.client().getBlobBytes(f.sha);
    const t = await this.client().getFileText(path);
    return new TextEncoder().encode(t);
  }

  webUrl(path) { return this.client().webUrl(path); }
}

export const vault = new Vault();
