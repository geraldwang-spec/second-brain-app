import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Gemini, toContents, textFromResponse, extractJson } from '../js/gemini.js';
import { normalizeOrganized } from '../js/ai.js';

test('對話紀錄轉成 Gemini 格式', () => {
  const c = toContents([{ role: 'user', text: 'hi', image: { data: 'AAA', mime: 'image/png' } }, { role: 'assistant', text: 'yo' }]);
  assert.equal(c[0].role, 'user');
  assert.deepEqual(c[0].parts[0], { inline_data: { mime_type: 'image/png', data: 'AAA' } });
  assert.equal(c[1].role, 'model');
});

test('略過思考內容、被擋下時報錯', () => {
  assert.equal(textFromResponse({ candidates: [{ content: { parts: [{ text: '想', thought: true }, { text: '答案' }] } }] }), '答案');
  assert.throws(() => textFromResponse({ promptFeedback: { blockReason: 'SAFETY' } }), /沒有回答/);
});

test('從回覆取出 JSON', () => {
  assert.deepEqual(extractJson('好的\n```json\n{"title":"x"}\n```'), { title: 'x' });
});

test('整理結果不合規定時用預設值', () => {
  const o = normalizeOrganized({ title: 't', summary: ['a', 'b', 'c', 'd'], tags: ['#py'], type: 'bad', folder: '99' });
  assert.equal(o.type, 'note'); assert.equal(o.folder, '00_Inbox'); assert.deepEqual(o.tags, ['py']); assert.equal(o.summary.length, 3);
});

test('串流回覆與請求格式', async () => {
  let req;
  const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"筆記"}]}}]}\r\n\r\ndata: {"candidates":[{"content":{"parts":[{"text":"裡寫的"}]},"finishReason":"STOP"}]}\r\n\r\n';
  const g = new Gemini({ apiKey: 'k', model: 'gemini-3.1-flash-lite', fetchImpl: async (url, opts) => { req = { url, opts }; return new Response(sse, { status: 200 }); } });
  const parts = [];
  const full = await g.stream({ system: 'sys', turns: [{ role: 'user', text: 'q' }] }, (t) => parts.push(t));
  assert.equal(full, '筆記裡寫的');
  assert.deepEqual(parts, ['筆記', '裡寫的']);
  assert.equal(req.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:streamGenerateContent?alt=sse');
  assert.equal(req.opts.headers['x-goog-api-key'], 'k');
  const body = JSON.parse(req.opts.body);
  assert.equal(body.systemInstruction.parts[0].text, 'sys');
});

test('額度用完的錯誤訊息', async () => {
  const g = new Gemini({ apiKey: 'k', fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429 }) });
  await assert.rejects(g.generate({ turns: [{ role: 'user', text: 'q' }] }), /免費額度/);
});
