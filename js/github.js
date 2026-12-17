// GitHub REST API：讀取筆記庫檔案樹、讀檔、一次 commit 多個檔案。
// 只在瀏覽器裡用使用者自己的 token 直接呼叫 api.github.com，不經過任何其他伺服器。

const API = 'https://api.github.com';

export function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const clean = b64.replace(/\s/g, '');
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(clean, 'base64'));
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

export class GitHubError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export class GitHub {
  constructor({ owner, repo, branch = 'main', token, fetchImpl }) {
    this.owner = owner;
    this.repo = repo;
    this.branch = branch;
    this.token = token;
    this.fetch = fetchImpl || ((...a) => fetch(...a));
  }

  get base() { return `${API}/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`; }

  async req(method, url, body) {
    const res = await this.fetch(url.startsWith('http') ? url : this.base + url, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let msg = `${res.status}`;
      try { const j = await res.json(); msg = j.message || msg; } catch { /* ignore */ }
      throw new GitHubError(res.status, friendlyError(res.status, msg));
    }
    return res.status === 204 ? null : res.json();
  }

  /** 檢查 token 能否讀寫這個 repo */
  async checkAccess() {
    let info;
    try {
      info = await this.req('GET', '');
    } catch (e) {
      if (e.status === 404) throw new GitHubError(404, await this.explainNotFound());
      throw e;
    }
    if (!this.branch) this.branch = info.default_branch;
    try {
      await this.req('GET', `/branches/${encodeURIComponent(this.branch)}`);
    } catch (e) {
      if (e.status === 404) throw new GitHubError(404, `repo 找到了，但沒有「${this.branch}」這個分支。預設分支是「${info.default_branch}」，請把「分支」改成它。`);
      throw e;
    }
    return { private: info.private, defaultBranch: info.default_branch, canPush: !!info.permissions?.push };
  }

  /** GitHub 對「token 沒有權限看的私有 repo」也回 404，這裡分辨是哪一種情況 */
  async explainNotFound() {
    const name = `${this.owner}/${this.repo}`;
    let me;
    try { me = await this.req('GET', `${API}/user`); } catch (e) {
      if (e.status === 401) return 'GitHub token 無效或已過期，請重新產生後貼上。';
      return `找不到 ${name}，而且無法確認 token 屬於哪個帳號（${e.message}）。`;
    }
    if (me.login.toLowerCase() !== this.owner.toLowerCase()) {
      return `這個 token 屬於「${me.login}」，不是「${this.owner}」。請確認「GitHub 帳號」欄位，或用 ${this.owner} 帳號產生 token。`;
    }
    return `token 有效（帳號 ${me.login}），但它沒有被允許存取 ${name}。請到 GitHub 編輯這個 token：Repository access 選「Only select repositories」並勾選 ${this.repo}；Repository permissions 的 Contents 設成「Read and write」，然後按 Update。改完不用換 token，直接回來再按一次「儲存並測試連線」。`;
  }

  /** 回傳所有檔案 [{path, sha, size}] */
  async listFiles() {
    const t = await this.req('GET', `/git/trees/${encodeURIComponent(this.branch)}?recursive=1`);
    return t.tree.filter((e) => e.type === 'blob').map((e) => ({ path: e.path, sha: e.sha, size: e.size }));
  }

  async getBlobBytes(sha) {
    const b = await this.req('GET', `/git/blobs/${sha}`);
    return base64ToBytes(b.content);
  }

  async getBlobText(sha) {
    return new TextDecoder().decode(await this.getBlobBytes(sha));
  }

  async getFileText(path) {
    const f = await this.req('GET', `/contents/${encodePath(path)}?ref=${encodeURIComponent(this.branch)}`);
    if (f.encoding === 'base64' && f.content) return new TextDecoder().decode(base64ToBytes(f.content));
    return this.getBlobText(f.sha);
  }

  /**
   * 把多個檔案放進同一個 commit。
   * files: [{ path, content: string | Uint8Array }]
   */
  async commitFiles(files, message, attempt = 0) {
    const ref = await this.req('GET', `/git/ref/heads/${encodeURIComponent(this.branch)}`);
    const parentSha = ref.object.sha;
    const parent = await this.req('GET', `/git/commits/${parentSha}`);
    const tree = [];
    for (const f of files) {
      // delete：刪掉這個路徑；sha：沿用現有的內容（搬移檔案時用，不必重新上傳）
      if (f.delete) { tree.push({ path: f.path, mode: '100644', type: 'blob', sha: null }); continue; }
      if (f.sha && f.content == null) { tree.push({ path: f.path, mode: '100644', type: 'blob', sha: f.sha }); continue; }
      const bytes = typeof f.content === 'string' ? new TextEncoder().encode(f.content) : f.content;
      const blob = await this.req('POST', '/git/blobs', { content: bytesToBase64(bytes), encoding: 'base64' });
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    const newTree = await this.req('POST', '/git/trees', { base_tree: parent.tree.sha, tree });
    const commit = await this.req('POST', '/git/commits', { message, tree: newTree.sha, parents: [parentSha] });
    try {
      await this.req('PATCH', `/git/refs/heads/${encodeURIComponent(this.branch)}`, { sha: commit.sha });
    } catch (e) {
      // 另一台裝置（例如 Obsidian）剛好也推了東西：重新抓最新版本再試一次
      if (attempt < 2 && (e.status === 422 || e.status === 409)) return this.commitFiles(files, message, attempt + 1);
      throw e;
    }
    return commit.sha;
  }

  webUrl(path) {
    return `https://github.com/${this.owner}/${this.repo}/blob/${encodeURIComponent(this.branch)}/${encodePath(path)}`;
  }
}

function friendlyError(status, msg) {
  if (status === 401) return 'GitHub token 無效或已過期，請到「設定」重新貼上。';
  if (status === 403) return `GitHub 拒絕這個動作（${msg}）。請確認 token 有這個 repo 的 Contents 讀寫權限。`;
  if (status === 404) return '找不到 repo 或分支。請確認「設定」裡的帳號、repo 名稱與分支，以及 token 能存取這個 repo。';
  if (status === 409) return 'repo 是空的，請先在 GitHub 上放進至少一個檔案。';
  return `GitHub 錯誤 ${status}：${msg}`;
}
