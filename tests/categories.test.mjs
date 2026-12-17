import test from 'node:test';
import assert from 'node:assert/strict';
import { folderPaths, planCreate, planRename, planDelete, cleanCategoryName } from '../js/categories.js';

const files = [
  { path: '00_Inbox/.gitkeep', sha: 'k0' },
  { path: '00_Inbox/2026-12-01 a.md', sha: 'a' },
  { path: '30_Resources/Python/2026-12-02 b.md', sha: 'b' },
  { path: '30_Resources/Python/圖/x.png', sha: 'x' },
  { path: '30_Resources/Python/.gitkeep', sha: 'k1' },
  { path: '_attachments/whiteboards/w.png', sha: 'w' },
  { path: '.obsidian/app.json', sha: 'o' },
];
const texts = new Map([
  ['00_Inbox/2026-12-01 a.md', '看 [[30_Resources/Python/2026-12-02 b]] 和 [[2026-12-02 b]]'],
  ['30_Resources/Python/2026-12-02 b.md', '![[30_Resources/Python/圖/x.png]]'],
]);

test('folderPaths 列出類別，不含隱藏資料夾', () => {
  const f = folderPaths(files);
  assert.ok(f.includes('30_Resources/Python') && f.includes('30_Resources/Python/圖') && f.includes('40_Archive'));
  assert.ok(!f.some((p) => p.startsWith('_') || p.startsWith('.')));
});

test('新增類別放 .gitkeep，重複名稱擋下', () => {
  assert.deepEqual(planCreate(files, '', '讀書會').changes, [{ path: '讀書會/.gitkeep', content: '' }]);
  assert.equal(planCreate(files, '30_Resources', 'Go').path, '30_Resources/Go');
  assert.throws(() => planCreate(files, '30_Resources', 'python'), /已經有/);
  assert.throws(() => cleanCategoryName('_secret'), /不能用/);
  assert.equal(cleanCategoryName(' a/b '), 'a b');
});

test('改名搬移所有檔案並更新路徑連結', () => {
  const p = planRename(files, texts, '30_Resources/Python', 'Py');
  assert.equal(p.newPath, '30_Resources/Py');
  assert.equal(p.moved, 2);
  const byPath = Object.fromEntries(p.changes.map((c) => [c.path, c]));
  assert.equal(byPath['30_Resources/Python/2026-12-02 b.md'].delete, true);
  assert.equal(byPath['30_Resources/Py/圖/x.png'].sha, 'x');
  assert.equal(byPath['30_Resources/Py/.gitkeep'].sha, 'k1');
  assert.equal(byPath['30_Resources/Py/2026-12-02 b.md'].content, '![[30_Resources/Py/圖/x.png]]');
  assert.equal(byPath['00_Inbox/2026-12-01 a.md'].content, '看 [[30_Resources/Py/2026-12-02 b]] 和 [[2026-12-02 b]]');
  assert.throws(() => planRename(files, texts, '30_Resources', 'R'), /不能改名/);
});

test('刪除類別把檔案移到收件匣，不刪筆記', () => {
  const p = planDelete(files, '30_Resources/Python');
  assert.equal(p.moved, 2);
  assert.deepEqual(p.clashes, []);
  const adds = p.changes.filter((c) => !c.delete).map((c) => c.path).sort();
  assert.deepEqual(adds, ['00_Inbox/2026-12-02 b.md', '00_Inbox/x.png']);
  assert.ok(p.changes.some((c) => c.path === '30_Resources/Python/.gitkeep' && c.delete));
  const clash = planDelete([...files, { path: '00_Inbox/x.png', sha: 'y' }], '30_Resources/Python');
  assert.deepEqual(clash.clashes, ['x.png']);
  assert.throws(() => planDelete(files, '20_Areas'), /不能刪除/);
});
