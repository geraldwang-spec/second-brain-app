import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUrls, classifyUrl, unreachableReason, urlStatusMessage, fetchErrorMessage, fetchDirect, downloadImages, useLocalImages, buildWebBody, splitAiReply, textLength, CONTENT_MARK } from '../js/webpage.js';

test('parseUrls 只接受純網址', () => {
  assert.deepEqual(parseUrls(' https://a.com/x \n http://b.org '), ['https://a.com/x', 'http://b.org/']);
  assert.deepEqual(parseUrls('看這個 https://a.com'), []);
  assert.deepEqual(parseUrls('ftp://a.com'), []);
  assert.deepEqual(parseUrls(''), []);
  assert.deepEqual(parseUrls('https://a.com https://a.com'), ['https://a.com/']);
});

test('classifyUrl 分辨網址種類', () => {
  assert.equal(classifyUrl('https://www.youtube.com/watch?v=abc'), 'youtube');
  assert.equal(classifyUrl('https://youtu.be/abc'), 'youtube');
  assert.equal(classifyUrl('https://m.youtube.com/shorts/abc'), 'youtube');
  assert.equal(classifyUrl('https://x.com/v.mp4'), 'video');
  assert.equal(classifyUrl('https://vimeo.com/123'), 'video');
  assert.equal(classifyUrl('https://x.com/a.PDF'), 'pdf');
  assert.equal(classifyUrl('https://x.com/a.jpeg?w=1'), 'image');
  assert.equal(classifyUrl('https://docs.google.com/document/d/1'), 'gdoc');
  assert.equal(classifyUrl('https://x.com/song.mp3'), 'audio');
  assert.equal(classifyUrl('https://blog.example.com/post'), 'page');
});

test('本機和內部網路網址讀不到', () => {
  assert.ok(unreachableReason('http://localhost:3000'));
  assert.ok(unreachableReason('http://192.168.1.5/a'));
  assert.ok(unreachableReason('http://172.20.0.1'));
  assert.equal(unreachableReason('https://example.com'), '');
});

test('讀網址失敗的原因有白話說明', () => {
  assert.equal(urlStatusMessage('URL_RETRIEVAL_STATUS_SUCCESS'), '');
  assert.match(urlStatusMessage('URL_RETRIEVAL_STATUS_PAYWALL'), /付費或登入/);
  assert.match(urlStatusMessage('URL_RETRIEVAL_STATUS_UNSAFE'), /不安全/);
  assert.match(urlStatusMessage('URL_RETRIEVAL_STATUS_ERROR'), /讀不到/);
  assert.match(fetchErrorMessage('url_not_accessible'), /讀不到/);
  assert.match(fetchErrorMessage('unsupported_content_type'), /影片/);
});

const res = (body, { status = 200, type = 'text/html', url = '' } = {}) => ({
  ok: status < 400, status, url,
  headers: { get: (k) => (k.toLowerCase() === 'content-type' ? type : null) },
  arrayBuffer: async () => new TextEncoder().encode(body).buffer,
});

test('fetchDirect：被 CORS 擋回傳 null，HTTP 錯誤回傳 error', async () => {
  assert.equal(await fetchDirect('https://a.com', { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }), null);
  assert.deepEqual(await fetchDirect('https://a.com', { fetchImpl: async () => res('', { status: 404 }) }), { error: '網站回應 404' });
  const ok = await fetchDirect('https://a.com', { fetchImpl: async () => res('<p>hi</p>', { url: 'https://a.com/final' }) });
  assert.equal(ok.contentType, 'text/html');
  assert.equal(ok.finalUrl, 'https://a.com/final');
});

test('downloadImages：拿得到存原檔，拿不到留連結', async () => {
  const fetchImpl = async (u) => {
    if (u.includes('ok')) return res('PNGDATA', { type: 'image/png' });
    if (u.includes('html')) return res('<html>', { type: 'text/html' });
    throw new TypeError('cors');
  };
  const date = new Date(2026, 11, 18, 10, 0, 0);
  const out = await downloadImages([
    { url: 'https://cdn.x/ok/a%20b.png', alt: 'A' },
    { url: 'https://cdn.x/ok/a%20b.png?2', alt: 'B' },
    { url: 'https://cdn.x/blocked.jpg', alt: '' },
    { url: 'https://cdn.x/html.png', alt: '' },
  ], { fetchImpl, date });
  assert.equal(out[0].path, '_attachments/2026-12-18-100000 a b.png');
  assert.notEqual(out[1].path, out[0].path);
  assert.equal(out[2].path, undefined);
  assert.equal(out[3].path, undefined);
  const md = useLocalImages('x ![A](https://cdn.x/ok/a%20b.png) y ![](https://cdn.x/blocked.jpg)', out);
  assert.equal(md, 'x ![[2026-12-18-100000 a b.png]] y ![](https://cdn.x/blocked.jpg)');
});

test('buildWebBody 放原始連結、內容、多的圖片和影片', () => {
  const b = buildWebBody({
    url: 'https://a.com/p', title: '標題', content: '內文 ![](https://i/1.png)',
    images: [{ url: 'https://i/1.png' }, { url: 'https://i/2.png', name: 'x.png', path: '_attachments/x.png' }],
    videos: ['https://www.youtube.com/watch?v=1'], how: 'ai',
  });
  assert.match(b, /## 原始網頁\n\[標題\]\(https:\/\/a\.com\/p\)/);
  assert.match(b, /AI 讀網頁後整理/);
  assert.match(b, /## 圖片\n!\[\[x\.png\]\]/);
  assert.match(b, /有 1 張圖片的網站不允許下載原檔/);
  assert.match(b, /## 影片\n!\[\]\(https:\/\/www\.youtube\.com\/watch\?v=1\)/);
  const link = buildWebBody({ url: 'https://a.com', how: 'link', note: '只存了連結。' });
  assert.doesNotMatch(link, /## 內容/);
  assert.match(link, /> 只存了連結。/);
});

test('splitAiReply 拆開屬性和內容', () => {
  const r = splitAiReply(`{"title":"t"}\n${CONTENT_MARK}\n\`\`\`markdown\n# 內容\n\`\`\``);
  assert.equal(r.content, '# 內容');
  assert.match(r.head, /"title"/);
  assert.equal(splitAiReply('{"a":1}').content, '');
});

test('textLength 不算網址和符號', () => {
  assert.equal(textLength('# 標題\n![](https://x/very/long/url.png) [連結](https://y)'), 4);
});
