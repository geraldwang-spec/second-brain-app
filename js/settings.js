// 設定：GitHub 筆記庫與 Claude API 金鑰。全部只存在這台裝置。
import { h, toast } from './ui.js';
import { loadSettings, saveSettings, clearSettings, cacheClear } from './store.js';
import { GitHub } from './github.js';
import { vault } from './vault.js';
import { MODELS, PROVIDERS, providerOf } from './ai.js';
import { GEMINI_MODELS, DEFAULT_GEMINI_MODEL } from './gemini.js';
import { pdfsWithoutFulltext, extractPdf, buildFulltext, fulltextPath, fulltextSection, attachFulltextToNote } from './pdftext.js';
import { loadPdfjs } from './upload.js';

export function mountSettings(root) {
  root.classList.add('pad');
  const s = loadSettings();
  const owner = h('input', { type: 'text', value: s.owner, placeholder: '例如 geraldwang-spec', autocomplete: 'off', autocapitalize: 'off' });
  const repo = h('input', { type: 'text', value: s.repo, autocomplete: 'off', autocapitalize: 'off' });
  const branch = h('input', { type: 'text', value: s.branch, autocomplete: 'off', autocapitalize: 'off' });
  const token = h('input', { type: 'password', value: s.token, placeholder: 'github_pat_…', autocomplete: 'off' });
  const key = h('input', { type: 'password', value: s.anthropicKey, placeholder: 'sk-ant-…（選填）', autocomplete: 'off' });
  const model = h('select', {}, MODELS.map((m) => h('option', { value: m.id, selected: m.id === s.model }, m.label)));
  const provider = h('select', {}, PROVIDERS.map((p) => h('option', { value: p.id, selected: p.id === providerOf(s) }, p.label)));
  const gKey = h('input', { type: 'password', value: s.geminiKey || '', placeholder: 'AIza…（選填）', autocomplete: 'off' });
  const gModelId = s.geminiModel || DEFAULT_GEMINI_MODEL;
  const gModel = h('select', {}, [...GEMINI_MODELS, ...(GEMINI_MODELS.some((m) => m.id === gModelId) ? [] : [{ id: gModelId, label: gModelId }])]
    .map((m) => h('option', { value: m.id, selected: m.id === gModelId }, m.label)));
  const claudeBox = h('div', {},
    h('div', { class: 'field' }, h('label', {}, 'Claude API 金鑰（在 platform.claude.com 建立）'), key),
    h('div', { class: 'field' }, h('label', {}, 'Claude 模型'), model),
    h('p', { class: 'muted' }, 'Claude 的用量由 Anthropic 向你的帳戶收費。'));
  const geminiBox = h('div', {},
    h('div', { class: 'field' }, h('label', {}, 'Gemini API 金鑰（在 Google AI Studio 的「Get API key」建立）'), gKey),
    h('div', { class: 'field' }, h('label', {}, 'Gemini 模型'), gModel),
    h('p', { class: 'muted' }, '免費方案有每分鐘和每天的次數上限，用完要等一下或隔天。注意：免費方案送出的內容（你的問題和搜尋到的筆記段落）可能被 Google 用來改進產品，太私密的筆記請斟酌。'));
  const syncProvider = () => { claudeBox.hidden = provider.value !== 'claude'; geminiBox.hidden = provider.value !== 'gemini'; };
  provider.addEventListener('change', syncProvider);
  syncProvider();
  const result = h('p', { class: 'muted' });

  // 語音輸入：改了就存，不用按「儲存並測試連線」
  const autoSend = h('input', { type: 'checkbox', checked: s.voiceAutoSend !== false });
  const silence = h('select', {}, [1, 1.5, 2, 2.5, 3, 4].map((v) => h('option', { value: String(v), selected: Number(s.voiceSilence || 1.5) === v }, `${v} 秒`)));
  const handsFree = h('input', { type: 'checkbox', checked: s.voiceHandsFree === true });
  const syncVoice = () => { silence.disabled = !autoSend.checked; handsFree.disabled = !autoSend.checked; };
  const saveVoice = () => {
    syncVoice();
    saveSettings({ ...loadSettings(), voiceAutoSend: autoSend.checked, voiceSilence: Number(silence.value), voiceHandsFree: handsFree.checked && autoSend.checked });
    toast('語音設定已儲存');
  };
  [autoSend, silence, handsFree].forEach((el) => el.addEventListener('change', saveVoice));
  syncVoice();
  const voiceCard = h('div', { class: 'card', style: 'margin-top:20px' },
    h('h3', { style: 'margin-top:0' }, '語音輸入'),
    h('label', { class: 'check' }, autoSend, ' 說完停一下就自動送出'),
    h('div', { class: 'field', style: 'max-width:220px' }, h('label', {}, '停頓多久算說完'), silence),
    h('label', { class: 'check' }, handsFree, ' 免手持：回答完自動再聽下一句'),
    h('p', { class: 'muted' }, '送出前會倒數，可以按「取消」改成自己修改後再送。關掉自動送出時，說完要再按一次 🎤，確認文字後按 ↑ 送出。免手持在 iPhone、iPad 上可能要再按一次 🎤 才會開始聽。'));

  const collect = () => ({ owner: owner.value.trim(), repo: repo.value.trim(), branch: branch.value.trim() || 'main', token: token.value.trim(), anthropicKey: key.value.trim(), model: model.value, provider: provider.value, geminiKey: gKey.value.trim(), geminiModel: gModel.value });

  const saveBtn = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    const n = collect();
    saveSettings({ ...loadSettings(), ...n });
    result.className = 'muted';
    result.textContent = '測試連線中…';
    try {
      const info = await new GitHub(n).checkAccess();
      if (!info.canPush) throw new Error('這個 token 只能讀、不能寫。請給它 Contents 的 Read and write 權限。');
      await vault.load(true);
      result.className = 'ok';
      result.textContent = `連線成功：${n.owner}/${n.repo}（${info.private ? '私有' : '公開'}），共 ${vault.noteCount()} 篇筆記。`;
      toast('設定已儲存');
    } catch (e) {
      result.className = 'error';
      result.textContent = `已儲存，但連線失敗：${e.message}`;
    }
  } }, '儲存並測試連線');

  // 以前上傳的 PDF 只存了前面一小段文字，這裡補上全文
  const ftResult = h('p', { class: 'muted' });
  const ftBtn = h('button', { class: 'btn', type: 'button', onclick: async () => {
    ftBtn.disabled = true;
    try {
      if (!vault.configured()) throw new Error('請先連上 GitHub 筆記庫');
      await vault.load(true);
      const todo = pdfsWithoutFulltext(vault.files, vault.texts);
      if (!todo.length) { ftResult.className = 'ok'; ftResult.textContent = '所有 PDF 都已經有全文了。'; return; }
      const pdfjs = await loadPdfjs();
      let done = 0;
      for (const t of todo) {
        const name = t.pdfPath.split('/').pop();
        ftResult.className = 'muted';
        ftResult.textContent = `（${done + 1}/${todo.length}）讀取 ${name}…`;
        const r = await extractPdf(pdfjs, await vault.readBytes(t.pdfPath), { onProgress: (n, total) => { ftResult.textContent = `（${done + 1}/${todo.length}）讀取 ${name} 第 ${n} / ${total} 頁…`; } });
        const ftPath = fulltextPath(t.pdfPath);
        const pagesWithText = r.pages.filter((p) => p.text.trim()).length;
        const note = await vault.readText(t.notePath);
        const files = [{ path: t.notePath, content: attachFulltextToNote(note, fulltextSection({ ftPath, numPages: r.numPages, pagesWithText, truncated: r.truncated, lastPage: r.lastPage })) }];
        if (pagesWithText) files.push({ path: ftPath, content: buildFulltext({ title: t.title, notePath: t.notePath, pdfPath: t.pdfPath, ...r }) });
        ftResult.textContent = `（${done + 1}/${todo.length}）存檔 ${name}…`;
        await vault.commit(files, `補上 PDF 全文：${name}`);
        done++;
      }
      await vault.load(true);
      ftResult.className = 'ok';
      ftResult.textContent = `完成，${done} 份 PDF 補上了全文，現在對話可以搜尋它們的內容。`;
    } catch (e) {
      ftResult.className = 'error';
      ftResult.textContent = `沒有完成：${e.message}`;
    } finally { ftBtn.disabled = false; }
  } }, '幫已上傳的 PDF 建立全文');
  const ftCard = h('div', { class: 'card', style: 'margin-top:20px' },
    h('h3', { style: 'margin-top:0' }, 'PDF 全文'),
    h('p', { class: 'muted' }, '新上傳的 PDF 會讀完整份，全文另存在 _attachments/fulltext，對話會搜尋它。比較早上傳的 PDF 只存了前面一小段，按下面的按鈕可以補上全文，不用重新上傳。很大的 PDF 要讀一陣子，請讓這個頁面開著。'),
    h('div', { class: 'row' }, ftBtn),
    ftResult);

  root.append(
    h('h2', {}, '設定'),
    h('div', { class: 'card' },
      h('h3', { style: 'margin-top:0' }, 'GitHub 筆記庫'),
      h('div', { class: 'row' },
        h('div', { class: 'field' }, h('label', {}, 'GitHub 帳號'), owner),
        h('div', { class: 'field' }, h('label', {}, 'Repo'), repo),
        h('div', { class: 'field', style: 'max-width:140px' }, h('label', {}, '分支'), branch)),
      h('div', { class: 'field' }, h('label', {}, 'GitHub token（Fine-grained，只給 second-brain 的 Contents 讀寫權限）'), token),
      h('details', {},
        h('summary', { class: 'muted' }, '怎麼建立 token？'),
        h('ol', { class: 'muted' },
          h('li', {}, '到 GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token。'),
          h('li', {}, 'Repository access 選「Only select repositories」，只選 second-brain。'),
          h('li', {}, 'Permissions → Repository permissions → Contents 設成「Read and write」。'),
          h('li', {}, '設定到期日，產生後把 token 貼到上面。每台裝置各貼一次。')))),
    h('div', { class: 'card' },
      h('h3', { style: 'margin-top:0' }, 'AI（選填）'),
      h('p', { class: 'muted' }, '加上 API 金鑰後，對話會由 AI 整理成答案，上傳時也能自動產生摘要與標籤，白板可以把手寫轉成文字。沒有金鑰時，對話會改成列出最相關的筆記段落。'),
      h('div', { class: 'field' }, h('label', {}, '用哪一個 AI'), provider),
      claudeBox,
      geminiBox),
    h('div', { class: 'row' }, saveBtn),
    result,
    voiceCard,
    ftCard,
    h('div', { class: 'card', style: 'margin-top:20px' },
      h('h3', { style: 'margin-top:0' }, '資料與安全'),
      h('p', { class: 'muted' }, 'token 和金鑰只存在這台裝置的瀏覽器裡，網頁直接連到 GitHub 和 Anthropic，不經過其他伺服器。在公用電腦用完請按「清除這台裝置的設定」。'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', type: 'button', onclick: async () => { await cacheClear(); await vault.load(true).catch(() => {}); toast('已重新讀取筆記庫'); } }, '重新讀取筆記庫'),
        h('button', { class: 'btn', type: 'button', onclick: async () => {
          if (!confirm('清除這台裝置上的 token、API 金鑰和筆記快取？筆記庫本身不受影響。')) return;
          clearSettings(); await cacheClear(); localStorage.removeItem('sb.whiteboard.draft.v1'); location.reload();
        } }, '清除這台裝置的設定'))));
}
