import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GitHub } from '../js/github.js';

function mock(routes) {
  return async (url) => {
    const path = url.replace('https://api.github.com', '');
    const r = routes[path] || [404, { message: 'Not Found' }];
    return new Response(JSON.stringify(r[1]), { status: r[0] });
  };
}
const repoOk = [200, { private: true, default_branch: 'main', permissions: { push: true } }];

test('checkAccess 成功', async () => {
  const gh = new GitHub({ owner: 'me', repo: 'second-brain', token: 't', fetchImpl: mock({ '/repos/me/second-brain': repoOk, '/repos/me/second-brain/branches/main': [200, {}] }) });
  assert.deepEqual(await gh.checkAccess(), { private: true, defaultBranch: 'main', canPush: true });
});

test('token 沒被授權這個 repo 時說清楚', async () => {
  const gh = new GitHub({ owner: 'me', repo: 'second-brain', token: 't', fetchImpl: mock({ '/user': [200, { login: 'Me' }] }) });
  await assert.rejects(gh.checkAccess(), /沒有被允許存取 me\/second-brain.*Only select repositories/);
});

test('token 屬於別的帳號', async () => {
  const gh = new GitHub({ owner: 'me', repo: 'second-brain', token: 't', fetchImpl: mock({ '/user': [200, { login: 'other' }] }) });
  await assert.rejects(gh.checkAccess(), /屬於「other」/);
});

test('token 無效', async () => {
  const gh = new GitHub({ owner: 'me', repo: 'second-brain', token: 't', fetchImpl: mock({ '/user': [401, { message: 'Bad credentials' }] }) });
  await assert.rejects(gh.checkAccess(), /無效或已過期/);
});

test('分支不存在', async () => {
  const gh = new GitHub({ owner: 'me', repo: 'second-brain', branch: 'master', token: 't', fetchImpl: mock({ '/repos/me/second-brain': repoOk }) });
  await assert.rejects(gh.checkAccess(), /沒有「master」.*預設分支是「main」/);
});
