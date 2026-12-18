import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findRange, matchBlocks, pageOfHeading, plainOf, squash } from '../js/locate.js';
import { chunkMarkdown } from '../js/search.js';
import { buildFulltext, splitPages } from '../js/pdftext.js';

test('pageOfHeading 讀出頁碼', () => {
  assert.equal(pageOfHeading('第 12 頁'), 12);
  assert.equal(pageOfHeading('安裝步驟'), null);
  assert.equal(pageOfHeading(''), null);
});

test('findRange 忽略換行和空白差異', () => {
  const raw = 'GPIO 設定\nGPIOx_MODER 選擇輸入、\n輸出、替代功能 AF 或類比模式\n其他文字';
  const r = findRange(raw, 'GPIOx_MODER 選擇輸入、輸出、替代功能 AF\n或類比模式');
  assert.ok(r);
  assert.equal(squash(raw.slice(r.start, r.end)), squash('GPIOx_MODER 選擇輸入、輸出、替代功能 AF 或類比模式'));
});

test('findRange 對到 PDF 全文切出來的段落', () => {
  const lines = Array.from({ length: 80 }, (_, i) => `第 ${i + 1} 行：PA6 可當 SPI1_MISO、TIM3_CH1 或 ADC_IN11 的腳位說明 ${i}`);
  const md = buildFulltext({ title: 'DS', notePath: 'a/b.md', pdfPath: '_attachments/ds.pdf', pages: [{ n: 1, text: 'x' }, { n: 7, text: lines.join('\n') }], numPages: 7 });
  const body = md.split('---\n').slice(2).join('---\n');
  const chunks = chunkMarkdown(body).filter((c) => c.heading === '第 7 頁');
  assert.ok(chunks.length > 1, '長頁面會切成好幾段');
  const page = splitPages(md).find((p) => p.n === 7);
  for (const c of chunks) {
    assert.equal(pageOfHeading(c.heading), 7);
    const r = findRange(page.text, c.text);
    assert.ok(r, '每段都找得到');
    assert.equal(squash(page.text.slice(r.start, r.end)), squash(c.text));
  }
});

test('findRange 行首 # 的跳脫字元也對得到', () => {
  const md = buildFulltext({ title: 'T', notePath: 'n.md', pdfPath: 'p.pdf', pages: [{ n: 3, text: '#define LED_PIN 6\n設定腳位' }], numPages: 3 });
  const body = md.split('---\n').slice(2).join('---\n');
  const c = chunkMarkdown(body).find((x) => x.heading === '第 3 頁');
  assert.match(c.text, /\\#define/);
  assert.ok(findRange('#define LED_PIN 6\n設定腳位', c.text));
});

test('findRange 筆記改過一點點時用開頭找，完全不同就找不到', () => {
  const raw = '這是一段很長的說明文字，講的是 STM32 的時脈設定和 PLL 的倍頻方式，最後加了一句新的話。';
  assert.ok(findRange(raw, '這是一段很長的說明文字，講的是 STM32 的時脈設定和 PLL 的倍頻方式，原本的結尾。'));
  assert.equal(findRange(raw, '完全無關的內容在這裡'), null);
  assert.equal(findRange(raw, ''), null);
});

test('plainOf 去掉 Markdown 記號', () => {
  assert.equal(plainOf('- **粗體** 和 [[筆記名|別名]] 和 [連結](https://x.y)').trim(), '粗體 和 別名 和 連結');
  assert.equal(plainOf('## 小標').trim(), '小標');
  assert.equal(plainOf('| a | b |\n|---|---|\n| c | d |').replace(/\s+/g, ''), 'abcd');
});

test('matchBlocks 標出引用的那幾段，從對的小標開始', () => {
  const blocks = ['總覽', '這段在別處也有：設定 GPIO', '設定', '這段在別處也有：設定 GPIO', '第二段，屬於設定', '其他', '不相干'];
  const heads = new Set([0, 2, 5]);
  const chunk = '這段在別處也有：設定 GPIO\n\n- 第二段，**屬於**設定';
  const r = matchBlocks(blocks, chunk, '設定', (i) => heads.has(i));
  assert.deepEqual(r.marks, [3, 4]);
  assert.equal(r.first, 2, '捲到小標，段落就在下面');
});

test('matchBlocks 沒有小標也找得到；長段落從中間切開也行', () => {
  const long = '甲'.repeat(10) + '這是長段落中間被切開的地方之後的內容' + '乙'.repeat(10);
  const r = matchBlocks(['無關', long], '這是長段落中間被切開的地方之後的內容' + '乙'.repeat(10));
  assert.deepEqual(r.marks, [1]);
  assert.equal(r.first, 1);
});

test('matchBlocks 找不到時不亂標', () => {
  const r = matchBlocks(['一', '二', '三段文字'], '完全沒有出現過的內容', '不存在的小標', () => false);
  assert.deepEqual(r.marks, []);
  assert.equal(r.first, -1);
  // 太短的段落不當起點
  assert.deepEqual(matchBlocks(['是', '的'], '是的，這是一段話').marks, []);
});

test('matchBlocks 底線和粗體不影響比對', () => {
  const r = matchBlocks(['問題', 'limit_req 對所有人一起限流。'], 'limit_req 對所有人一起限流。', '問題', (i) => i === 0);
  assert.deepEqual(r.marks, [1]);
  assert.deepEqual(matchBlocks(['PA6 可以當 SPI1_MISO'], '- PA6 可以當 **SPI1_MISO**').marks, [0]);
});
