import test from 'node:test';
import assert from 'node:assert/strict';
import { linkTargets, resolveTarget, backlinks, planMove, planRemoval, deleteChanges } from '../js/fileops.js';

const files = [
  { path: '00_Inbox/2026-12-17 A.md', sha: 'a' },
  { path: '00_Inbox/2026-12-17 B.md', sha: 'b' },
  { path: '30_Resources/Python/C.md', sha: 'c' },
  { path: '30_Resources/Python/.gitkeep', sha: 'k' },
  { path: '_attachments/pic.png', sha: 'p' },
  { path: '_attachments/shared.png', sha: 's' },
  { path: '_attachments/whiteboards/2026-12-17 白板.png', sha: 'wp' },
  { path: '_attachments/whiteboards/2026-12-17 白板.json', sha: 'wj' },
  { path: '20_Areas/2026-12-17 白板.md', sha: 'wn' },
];
const texts = new Map([
  ['00_Inbox/2026-12-17 A.md', '看 [[2026-12-17 B]] 和 ![[pic.png]] ![[shared.png]]'],
  ['00_Inbox/2026-12-17 B.md', '路徑連結 [[00_Inbox/2026-12-17 A|A]] 和 [a](00_Inbox/2026-12-17%20A.md)'],
  ['30_Resources/Python/C.md', '也用 ![[shared.png]]，連到 [[2026-12-17 A#段落]]'],
  ['20_Areas/2026-12-17 白板.md', '![[2026-12-17 白板.png]]'],
]);

test('linkTargets 找出各種連結', () => {
  assert.deepEqual(linkTargets('[[a|x]] ![[b.png]] [t](c%20d.md#h) [w](https://x.y)'), ['a', 'b.png', 'c d.md']);
});

test('resolveTarget 用檔名或路徑找到檔案', () => {
  assert.equal(resolveTarget(files, '2026-12-17 B'), '00_Inbox/2026-12-17 B.md');
  assert.equal(resolveTarget(files, 'pic.png'), '_attachments/pic.png');
  assert.equal(resolveTarget(files, '30_Resources/Python/C'), '30_Resources/Python/C.md');
  assert.equal(resolveTarget(files, '沒有'), null);
});

test('backlinks', () => {
  assert.deepEqual(backlinks(files, texts, '00_Inbox/2026-12-17 A.md').sort(), ['00_Inbox/2026-12-17 B.md', '30_Resources/Python/C.md']);
});

test('planMove 搬檔並改掉完整路徑的連結', () => {
  const { changes, moved } = planMove(files, texts, ['00_Inbox/2026-12-17 A.md'], '30_Resources/Python');
  assert.deepEqual(moved, [{ from: '00_Inbox/2026-12-17 A.md', to: '30_Resources/Python/2026-12-17 A.md' }]);
  assert.ok(changes.some((c) => c.path === '00_Inbox/2026-12-17 A.md' && c.delete));
  assert.ok(changes.some((c) => c.path === '30_Resources/Python/2026-12-17 A.md' && c.sha === 'a'));
  const b = changes.find((c) => c.path === '00_Inbox/2026-12-17 B.md');
  assert.equal(b.content, '路徑連結 [[30_Resources/Python/2026-12-17 A|A]] 和 [a](30_Resources/Python/2026-12-17%20A.md)');
  assert.ok(!changes.some((c) => c.path === '30_Resources/Python/C.md'), '只用檔名的連結不用改');
});

test('planMove 同名就不做、同一類別就不做', () => {
  assert.throws(() => planMove(files, texts, ['00_Inbox/2026-12-17 A.md'], '00_Inbox'), /已經在/);
  const f2 = [...files, { path: '20_Areas/2026-12-17 B.md', sha: 'x' }];
  assert.throws(() => planMove(f2, texts, ['00_Inbox/2026-12-17 B.md'], '20_Areas'), /同名/);
});

test('planMove 搬空子類別時留下 .gitkeep', () => {
  const { changes } = planMove(files, texts, ['30_Resources/Python/C.md'], '20_Areas');
  assert.ok(!changes.some((c) => c.path === '30_Resources/Python/.gitkeep'), '原本就有 .gitkeep');
  const f2 = files.filter((f) => !f.path.endsWith('.gitkeep'));
  const r = planMove(f2, texts, ['30_Resources/Python/C.md'], '20_Areas');
  assert.ok(r.changes.some((c) => c.path === '30_Resources/Python/.gitkeep' && c.content === ''));
});

test('planRemoval 找出附件和連到它的筆記', () => {
  const r = planRemoval(files, texts, ['00_Inbox/2026-12-17 A.md']);
  assert.deepEqual(r.links[0].from.sort(), ['00_Inbox/2026-12-17 B.md', '30_Resources/Python/C.md']);
  const pic = r.attachments.find((a) => a.path === '_attachments/pic.png');
  const shared = r.attachments.find((a) => a.path === '_attachments/shared.png');
  assert.deepEqual(pic.sharedBy, []);
  assert.deepEqual(shared.sharedBy, ['30_Resources/Python/C.md']);
  assert.ok(!r.attachments.some((a) => a.path.endsWith('B.md')), '筆記不算附件');
});

test('planRemoval 白板筆記帶出圖片和白板資料', () => {
  const r = planRemoval(files, texts, ['20_Areas/2026-12-17 白板.md']);
  assert.deepEqual(r.attachments.map((a) => a.path).sort(), ['_attachments/whiteboards/2026-12-17 白板.json', '_attachments/whiteboards/2026-12-17 白板.png']);
});

test('deleteChanges', () => {
  const c = deleteChanges(files, ['00_Inbox/2026-12-17 A.md', '00_Inbox/2026-12-17 B.md', '不存在.md']);
  assert.deepEqual(c.map((x) => x.path), ['00_Inbox/2026-12-17 A.md', '00_Inbox/2026-12-17 B.md', '00_Inbox/.gitkeep']);
});
