import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceSite, splitNoteName, firstSummary } from '../js/notes.js';

test('sourceSite 找出網站', () => {
  assert.deepEqual(sourceSite('https://www.nginx.org/en/docs/'), { url: 'https://www.nginx.org/en/docs/', site: 'nginx.org' });
  assert.equal(sourceSite('看到 https://developer.mozilla.org/zh-TW/docs 這篇').site, 'developer.mozilla.org');
  assert.equal(sourceSite('Claude 對話'), null);
  assert.equal(sourceSite(''), null);
  assert.equal(sourceSite('javascript:alert(1)'), null);
});

test('splitNoteName 拆日期和標題', () => {
  assert.deepEqual(splitNoteName('30_Resources/2026-12-17 openssl 加密 token.md'), { date: '2026-12-17', title: 'openssl 加密 token' });
  assert.deepEqual(splitNoteName('README.md'), { date: '', title: 'README' });
});

test('firstSummary 優先用三行摘要', () => {
  assert.equal(firstSummary('> [!summary] 三行摘要\n> 1. 用 openssl 加密 token\n> 2. b\n\n## 內容\n其他'), '用 openssl 加密 token');
  assert.equal(firstSummary('# 標題\n\n第一段文字 [[別篇|連結]]'), '第一段文字 連結');
});

test('isNewsDoc 認得每日新聞', async () => {
  const { isNewsDoc } = await import('../js/notes.js');
  assert.equal(isNewsDoc({ type: 'news', path: 'x.md' }), true);
  assert.equal(isNewsDoc({ type: '', path: '30_Resources/新聞/2026/12/2026-12-18 每日新聞.md' }), true);
  assert.equal(isNewsDoc({ type: '', path: '40_Archive/新聞/2026/11/2026-11-30 每日新聞.md' }), true);
  assert.equal(isNewsDoc({ type: 'note', path: '30_Resources/新聞筆記.md' }), false);
  assert.equal(isNewsDoc({ type: 'learning', path: '20_Areas/a.md' }), false);
});
