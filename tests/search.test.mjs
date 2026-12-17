import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, chunkMarkdown, docsFromNote, SearchIndex, snippet } from '../js/search.js';
import { buildNote, parseFrontmatter, noteFileName, isIndexable, safeTitle } from '../js/notes.js';

test('tokenize Chinese and English', () => {
  const t = tokenize('Nginx 限流設定 nginx.conf');
  assert.ok(t.includes('nginx'));
  assert.ok(t.includes('限流'));
  assert.ok(t.includes('nginx.conf'));
  assert.ok(t.includes('conf'));
});

test('chunk by heading', () => {
  const c = chunkMarkdown('intro\n\n## A\naaa\n## B\nbbb');
  assert.equal(c.length, 3);
  assert.equal(c[1].heading, 'A');
  assert.equal(c[2].line, 5);
});

test('build and parse note', () => {
  const md = buildNote({ type: 'pitfall', tags: 'nginx, 限流', summary: ['一', '二'], body: '設定 limit_req', related: ['2026-12-01 Nginx 筆記'], date: new Date(2026, 11, 17) });
  const { data, body } = parseFrontmatter(md);
  assert.equal(data.type, 'pitfall');
  assert.deepEqual(data.tags, ['nginx', '限流']);
  assert.equal(data.created, '2026-12-17');
  assert.match(body, /> \[!summary\] 三行摘要\n> 1\. 一\n> 2\. 二\n> 3\. /);
  assert.match(body, /\[\[2026-12-01 Nginx 筆記\]\]/);
  assert.match(body, /## 情境\n設定 limit_req/);
});

test('file names', () => {
  assert.equal(noteFileName('Nginx: 限流/設定?', new Date(2026, 11, 17)), '2026-12-17 Nginx 限流 設定.md');
  assert.equal(safeTitle(''), '未命名');
  assert.ok(isIndexable('30_Resources/a b.md'));
  assert.ok(!isIndexable('_templates/x.md'));
  assert.ok(!isIndexable('.obsidian/app.json'));
  assert.ok(!isIndexable('_attachments/a.png'));
});

test('search ranks relevant note first and returns source path', () => {
  const docs = [
    ...docsFromNote('30_Resources/2026-12-01 Nginx 限流.md', buildNote({ tags: ['nginx'], summary: ['limit_req 限流設定'], body: '## 設定\nlimit_req_zone $binary_remote_addr zone=one:10m rate=5r/s;' })),
    ...docsFromNote('20_Areas/2026-11-01 保健品.md', buildNote({ tags: ['健康'], summary: ['麩醯胺酸早上吃'], body: '益生菌晚上吃' })),
    ...docsFromNote('30_Resources/2026-10-01 Python 筆記.md', buildNote({ tags: ['python'], body: 'list comprehension' })),
  ];
  const idx = new SearchIndex().build(docs);
  const r = idx.search('nginx 怎麼限流');
  assert.ok(r.length > 0);
  assert.equal(r[0].doc.path, '30_Resources/2026-12-01 Nginx 限流.md');
  const r2 = idx.search('益生菌什麼時候吃');
  assert.equal(r2[0].doc.path, '20_Areas/2026-11-01 保健品.md');
  assert.equal(idx.search('量子力學').length, 0);
  assert.match(snippet('aaaa bbbb nginx cccc', 'nginx', 10), /nginx/);
});
