// Gemini API（Google AI Studio 的金鑰）：在瀏覽器直接呼叫，金鑰只存在這台裝置。
const API = 'https://generativelanguage.googleapis.com/v1beta';

export const GEMINI_MODELS = [
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite（免費方案可用，預設）' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash（較強）' },
  { id: 'gemini-flash-latest', label: 'Gemini Flash 最新版（自動跟新）' },
];
export const DEFAULT_GEMINI_MODEL = GEMINI_MODELS[0].id;

export class GeminiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function friendly(status, msg) {
  if (status === 400 && /api key|API_KEY/i.test(msg)) return 'Gemini API 金鑰無效，請到「設定」確認。';
  if (status === 401 || status === 403) return `Gemini 拒絕這個請求（${msg}）。請確認金鑰正確，且已在 Google AI Studio 啟用。`;
  if (status === 404) return `找不到這個 Gemini 模型（${msg}）。請到「設定」換一個模型。`;
  if (status === 429) return 'Gemini 免費額度暫時用完或請求太快，請等一下再試，或到「設定」換模型。';
  if (status >= 500) return 'Gemini 目前忙碌中，請稍後再試。';
  return `Gemini 錯誤 ${status}：${msg}`;
}

/** 把 [{role:'user'|'assistant', text, image?:{data,mime}}] 轉成 Gemini contents */
export function toContents(turns) {
  return turns.map((t) => ({
    role: t.role === 'assistant' ? 'model' : 'user',
    parts: [
      ...(t.image ? [{ inline_data: { mime_type: t.image.mime, data: t.image.data } }] : []),
      ...(t.fileUri ? [{ file_data: { file_uri: t.fileUri } }] : []),
      { text: t.text },
    ],
  }));
}

/** 取出回覆文字（略過模型的思考內容），被安全機制擋下時丟出錯誤 */
export function textFromResponse(r) {
  if (r?.promptFeedback?.blockReason) throw new GeminiError(0, `Gemini 沒有回答這個請求（${r.promptFeedback.blockReason}）。`);
  const cand = r?.candidates?.[0];
  if (!cand) return '';
  if (cand.finishReason && /SAFETY|BLOCKLIST|PROHIBITED|RECITATION/.test(cand.finishReason) && !cand.content?.parts?.length) {
    throw new GeminiError(0, `Gemini 沒有回答這個請求（${cand.finishReason}）。`);
  }
  return (cand.content?.parts || []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
}

export class Gemini {
  constructor({ apiKey, model = DEFAULT_GEMINI_MODEL, fetchImpl }) {
    if (!apiKey) throw new Error('還沒設定 Gemini API 金鑰。');
    this.apiKey = apiKey;
    this.model = model;
    this.fetch = fetchImpl || ((...a) => fetch(...a));
  }

  async post(method, body, query = '', signal) {
    const res = await this.fetch(`${API}/models/${encodeURIComponent(this.model)}:${method}${query}`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let msg = String(res.status);
      try { const j = await res.json(); msg = j.error?.message || msg; } catch { /* ignore */ }
      throw new GeminiError(res.status, friendly(res.status, msg));
    }
    return res;
  }

  body({ system, turns, maxTokens = 8000, tools }) {
    return {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: toContents(turns),
      ...(tools?.length ? { tools } : {}),
      generationConfig: { maxOutputTokens: maxTokens },
    };
  }

  async generate(opts, signal) {
    const res = await this.post('generateContent', this.body(opts), '', signal);
    return textFromResponse(await res.json());
  }

  /** 和 generate 一樣，另外回傳讀網址工具的結果：{ text, urls: [{ url, status }] } */
  async generateFull(opts, signal) {
    const res = await this.post('generateContent', this.body(opts), '', signal);
    const j = await res.json();
    const urls = (j?.candidates?.[0]?.urlContextMetadata?.urlMetadata || []).map((m) => ({ url: m.retrievedUrl || '', status: String(m.urlRetrievalStatus || '') }));
    return { text: textFromResponse(j), urls };
  }

  /** 串流回覆，onText 收到每一小段文字；回傳完整文字 */
  async stream(opts, onText, signal) {
    const res = await this.post('streamGenerateContent', this.body(opts), '?alt=sse', signal);
    if (!res.body?.getReader) { const t = textFromResponse(await res.json()); onText?.(t); return t; }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let full = '';
    const handle = (line) => {
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') return;
      const t = textFromResponse(JSON.parse(data));
      if (t) { full += t; onText?.(t); }
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1); }
    }
    if (buf.trim()) handle(buf.trim());
    return full;
  }
}

/** 從模型回覆裡取出 JSON 物件（容許外面包了 ```json 或多餘文字） */
export function extractJson(text) {
  const s = String(text).replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('AI 沒有回傳可用的整理結果，請再試一次。');
  return JSON.parse(s.slice(a, b + 1));
}
