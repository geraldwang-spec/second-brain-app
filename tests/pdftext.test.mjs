import test from 'node:test';
import assert from 'node:assert/strict';
import { pageText, buildFulltext, fulltextPath, fulltextSection, attachFulltextToNote, splitPages, findPage, pdfsWithoutFulltext, isFulltext } from '../js/pdftext.js';
import { docsFromNote, SearchIndex, fuseHits } from '../js/search.js';
import { parseFrontmatter } from '../js/notes.js';
import { planRemoval } from '../js/fileops.js';

const PDF = '_attachments/RM0351.pdf';
const NOTE = '30_Resources/embedding/ST/2026-12-17 RM0351 參考手冊.md';
const pages = [
  { n: 1, text: 'Reference manual\nSTM32L4 series' },
  { n: 2, text: '# not a heading\nThe RCC clock control register (RCC_CR) enables the HSI16 oscillator.' },
  { n: 5, text: 'USART baud rate generation uses USARTDIV.' },
];

test('fulltextPath 和 isFulltext', () => {
  assert.equal(fulltextPath(PDF), '_attachments/fulltext/RM0351 全文.md');
  assert.ok(isFulltext(fulltextPath(PDF)));
  assert.ok(!isFulltext(NOTE));
});

test('pageText 接起文字並保留換行', () => {
  assert.equal(pageText([{ str: 'A', hasEOL: true }, { str: 'B ' }, { str: 'C', hasEOL: false }, {}]), 'A\nB C');
});

test('buildFulltext 每頁一段，可以切回來、找到頁', () => {
  const md = buildFulltext({ title: 'RM0351 參考手冊', notePath: NOTE, pdfPath: PDF, pages, numPages: 1893 });
  const { data, body } = parseFrontmatter(md);
  assert.equal(data.type, 'fulltext');
  assert.equal(data.title, 'RM0351 參考手冊（PDF 全文）');
  const sp = splitPages(body);
  assert.deepEqual(sp.map((p) => p.n), [1, 2, 5]);
  assert.match(sp[1].text, /^\\# not a heading/);
  assert.equal(findPage(sp, 'USART baud rate generation').n, 5);
  // 搜尋：英文關鍵字找得到正確頁面，出處小標是頁碼
  const docs = docsFromNote(fulltextPath(PDF), md);
  const hits = new SearchIndex().build(docs).search('RCC clock HSI16', { limit: 3 });
  assert.equal(hits[0].doc.heading, '第 2 頁');
  assert.equal(hits[0].doc.title, 'RM0351 參考手冊（PDF 全文）');
});

test('fulltextSection 與 attachFulltextToNote 取代舊的原文擷取', () => {
  const note = '---\ntype: file\n---\n# T\n\n## 檔案\n![[RM0351.pdf]]\n\n## 原文擷取\n很長的舊文字\n第二行\n\n## 備註\n留著';
  const sec = fulltextSection({ ftPath: fulltextPath(PDF), numPages: 1893, pagesWithText: 1893 });
  const out = attachFulltextToNote(note, sec);
  assert.ok(!out.includes('很長的舊文字'));
  assert.ok(out.includes('[[RM0351 全文]]'));
  assert.ok(out.includes('## 備註\n留著'));
  assert.equal(attachFulltextToNote(out, sec), out, '再做一次不會變');
  const noOld = attachFulltextToNote('# T\n\n## 檔案\n![[RM0351.pdf]]\n\n## 其他\nx', sec);
  assert.ok(noOld.indexOf('## 全文') > noOld.indexOf('## 檔案') && noOld.indexOf('## 全文') < noOld.indexOf('## 其他'));
  assert.match(fulltextSection({ ftPath: 'x', numPages: 3, pagesWithText: 0 }), /讀不到文字/);
});

test('pdfsWithoutFulltext 只列還沒有全文的 PDF', () => {
  const files = [{ path: NOTE }, { path: PDF }, { path: '_attachments/b.pdf' }, { path: 'n2.md' }, { path: fulltextPath('_attachments/b.pdf') }];
  const texts = new Map([[NOTE, '![[RM0351.pdf]]'], ['n2.md', '![[b.pdf]]']]);
  assert.deepEqual(pdfsWithoutFulltext(files, texts), [{ pdfPath: PDF, notePath: NOTE, title: 'RM0351 參考手冊' }]);
});

test('刪除 PDF 筆記時，全文跟著 PDF 一起列出，且不算別的筆記連到它', () => {
  const ft = fulltextPath(PDF);
  const files = [{ path: NOTE }, { path: PDF }, { path: ft }];
  const texts = new Map([[NOTE, '![[RM0351.pdf]] 看 [[RM0351 全文]]'], [ft, `---\nnote: "[[2026-12-17 RM0351 參考手冊]]"\nfile: "[[RM0351.pdf]]"\n---\n`]]);
  const r = planRemoval(files, texts, [NOTE]);
  assert.deepEqual(r.links[0].from, []);
  assert.deepEqual(r.attachments.map((a) => a.path).sort(), [PDF, ft].sort());
  assert.ok(r.attachments.every((a) => a.sharedBy.length === 0));
});

test('fuseHits 合併兩份結果，兩邊都有的排前面', () => {
  const d = (id) => ({ doc: { id } });
  const out = fuseHits([[d('a'), d('b'), d('c')], [d('x'), d('c')]], 3);
  assert.equal(out[0].doc.id, 'c');
  assert.equal(out.length, 3);
});
