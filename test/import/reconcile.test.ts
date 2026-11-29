// #914: 取り込み済みの項目を1日1回、不変の ID で照合し、「取り込み元で見つからない」の印を付けたり外したりする。
// 本物の同期の保存・再開と、GitHub の fetchKnownItem を、偽 GitHub でつなぐ。
// 例のデータはすべて架空
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import { orgDb } from '../../src/server/db/index.ts';
import { encryptCredential } from '../../src/server/crypto/credential.ts';
import { syncConnection } from '../../src/server/import/sync.ts';
import {
  createConnection,
  createConnectionScope,
  createMembership,
  createOrganization,
  createUser,
  createWorkspace,
  uuidv7,
} from '../factories.ts';
import { fakeIssue } from './fake-github-pat.ts';
import { PULL_LOGIN, PULL_PAT, PULL_SCOPE } from './fake-github-pulls.ts';

type Raw = Record<string, unknown>;
// 1件の引き口の応答。moved は 301 の移動先、status は失敗の状態、どちらも無ければ本文
type Route = Raw;

// 一覧（担当の Issue）と、保存した入れ物のリポジトリ ID・番号で1件を引く口を持つ偽の GitHub
function fakeGithub() {
  const calls: string[] = [];
  const issues = new Map<string, Raw[]>();
  const single = new Map<string, Route>();
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    if (url.origin !== 'https://api.github.com') throw new Error('想定外のホスト');
    if (url.pathname === '/user') return Response.json({ type: 'User', id: 42, login: PULL_LOGIN });
    const list = /^\/repositories\/(\d+)\/(issues|pulls)$/.exec(url.pathname);
    if (list) {
      if (list[2] === 'pulls') return Response.json([]);
      const assignee = url.searchParams.get('assignee');
      const rows = (issues.get(list[1]!) ?? []).filter((item) =>
        ((item.assignees ?? []) as { login: string }[]).some((a) => a.login === assignee),
      );
      return Response.json(rows);
    }
    const one = /^\/repositories\/(\d+)\/(issues|pulls)\/(\d+)$/.exec(url.pathname);
    const route = one ? single.get(url.pathname) : undefined;
    if (route === undefined) return Response.json({ message: 'Not Found' }, { status: 404 });
    if (typeof route.moved === 'string') return new Response(null, { status: 301, headers: { Location: route.moved } });
    if (typeof route.status === 'number') return Response.json({ message: 'denied' }, { status: route.status });
    return Response.json(route);
  };
  return { calls, issues, single, fetcher };
}

async function setup(scopes = [PULL_SCOPE], scopeMode: 'include' | 'exclude' = 'include') {
  const organization = await createOrganization();
  const owner = await createUser(organization);
  const workspace = await createWorkspace(organization, owner.id);
  await createMembership(organization, workspace.id, owner.id);
  const db = orgDb(env, organization.verified);
  const id = uuidv7();
  const sealed = await encryptCredential(env, PULL_PAT, id);
  await createConnection(organization, workspace.id, owner.id, {
    id,
    credential_ciphertext: sealed.ciphertext,
    credential_key_version: sealed.keyVersion,
    credential_last4: PULL_PAT.slice(-4),
    scope_mode: scopeMode,
  });
  for (const scope of scopes) {
    await createConnectionScope(organization, id, { source_id: scope.id, source_name: scope.name });
  }
  const clock = { at: new Date('2026-12-01T00:00:00.000Z') };
  const sync = (f: ReturnType<typeof fakeGithub>, options: { reconcileLimit?: number; fetcher?: typeof fetch } = {}) =>
    syncConnection(env, db, workspace.id, id, { fetcher: f.fetcher, now: () => clock.at, ...options });
  const later = (hours: number) => {
    clock.at = new Date(clock.at.getTime() + hours * 3_600_000);
    return clock.at.toISOString();
  };
  const sources = () =>
    db.rows(
      db.statement((q) =>
        q.selectFrom('task_sources').selectAll().where('workspace_id', '=', workspace.id).orderBy('source_id'),
      ),
    );
  const tasks = () =>
    db.rows(db.statement((q) => q.selectFrom('tasks').selectAll().where('workspace_id', '=', workspace.id)));
  const reconcile = async () =>
    db.first(
      db.statement((q) =>
        q
          .selectFrom('connections')
          .select(['reconcile_state_json', 'last_reconciled_at', 'status'])
          .where('id', '=', id),
      ),
    );
  return { db, organization, owner, workspace, id, sync, sources, tasks, reconcile, later, clock };
}

// 1001 のリポジトリの Issue n を、一覧と1件の引き口の両方に置く
function put(f: ReturnType<typeof fakeGithub>, scope: { id: string; name: string }, n: number, patch: Raw = {}) {
  const issue: Raw = { ...fakeIssue(scope.name, n), ...patch };
  const list = f.issues.get(scope.id) ?? [];
  f.issues.set(scope.id, [...list.filter((item) => item.id !== issue.id), issue]);
  f.single.set(`/repositories/${scope.id}/issues/${n}`, issue);
  return issue;
}

const START = '2026-12-01T00:00:00.000Z';
const mark = (t: Awaited<ReturnType<typeof setup>>) =>
  t.sources().then((rows) => rows.map((row) => [row.source_id, row.missing_since_at, row.last_seen_at]));

// 印の日時を、確かめる順（task_id の順）に並べる
const missingTimes = (t: Awaited<ReturnType<typeof setup>>) =>
  t.db
    .rows(
      t.db.statement((q) =>
        q.selectFrom('task_sources').select('missing_since_at').where('connection_id', '=', t.id).orderBy('task_id'),
      ),
    )
    .then((rows) => rows.map((row) => row.missing_since_at));

// 取り込んだ項目が消えたことにする（一覧からも1件の引き口からも外す）
function remove(f: ReturnType<typeof fakeGithub>, scope: { id: string; name: string }, n: number) {
  f.issues.set(
    scope.id,
    (f.issues.get(scope.id) ?? []).filter((item) => item.number !== n),
  );
  f.single.delete(`/repositories/${scope.id}/issues/${n}`);
}

describe('同期: 取り込み元で見つからない項目の照合', () => {
  test('消えた項目に印と最後に確認できた日時が付き、読めるようになった次の照合で印が外れる', async () => {
    const t = await setup();
    const f = fakeGithub();
    const issue = put(f, PULL_SCOPE, 1);
    expect(await t.sync(f)).toMatchObject({ outcome: 'success', imported: 1 });
    expect(await mark(t)).toEqual([['500001', null, START]]);
    expect((await t.reconcile())?.last_reconciled_at).toBe(START);

    // 1日たたないうちは照合しない
    remove(f, PULL_SCOPE, 1);
    t.later(23);
    await t.sync(f);
    expect((await t.reconcile())?.last_reconciled_at).toBe(START);
    expect(await mark(t)).toEqual([['500001', null, START]]);

    // 1日たつと照合し、見つからない印を付ける。最後に確認できた日時は動かさない
    const second = t.later(2);
    await t.sync(f);
    expect(await mark(t)).toEqual([['500001', second, START]]);
    expect(await t.reconcile()).toMatchObject({ reconcile_state_json: '{}', last_reconciled_at: second });
    // 印は付けても、タスクは消さず完了にもしない
    expect(await t.tasks()).toMatchObject([{ deleted_at: null, completed_at: null }]);

    // 次の日も見つからないままなら、最初に付けた日時を残す
    t.later(25);
    await t.sync(f);
    expect(await mark(t)).toEqual([['500001', second, START]]);

    // 読めるようになる（GitHub に戻った）と、次の照合で印が外れ、確認できた日時が進む
    f.single.set('/repositories/1001/issues/1', issue);
    const third = t.later(25);
    await t.sync(f);
    expect(await mark(t)).toEqual([['500001', null, third]]);
  });

  test('PAT で読めなくなったリポジトリでは、発見の走査が失敗しても、項目に印が付く', async () => {
    const t = await setup();
    const f = fakeGithub();
    put(f, PULL_SCOPE, 1);
    await t.sync(f);
    const at = t.later(25);
    // リポジトリが読めなくなり、一覧も1件の引き口も 404 を返す
    const denied: typeof fetch = async (input) => {
      const url = new URL(String(input));
      return url.pathname.startsWith('/repositories/')
        ? Response.json({ message: 'Not Found' }, { status: 404 })
        : f.fetcher(input);
    };
    const result = await t.sync(f, { fetcher: denied });
    expect(result.outcome).toBe('error');
    expect(await mark(t)).toEqual([['500001', at, START]]);
  });

  test('認証が失敗した日は、接続を止めて項目に印を付けない', async () => {
    const t = await setup();
    const f = fakeGithub();
    put(f, PULL_SCOPE, 1);
    await t.sync(f);
    t.later(25);
    const revoked: typeof fetch = async () => Response.json({ message: 'Bad credentials' }, { status: 401 });
    expect(await t.sync(f, { fetcher: revoked })).toMatchObject({ outcome: 'auth_failed' });
    expect(await mark(t)).toEqual([['500001', null, START]]);
    expect(await t.reconcile()).toMatchObject({ status: 'stopped', last_reconciled_at: START });
  });

  test.each([403, 429, 500, 503])('取り込み元の障害か制限（%i）で取れない項目は、印にしない', async (status) => {
    const t = await setup();
    const f = fakeGithub();
    for (const n of [1, 2, 3, 4]) put(f, PULL_SCOPE, n);
    await t.sync(f);
    t.later(25);
    for (const n of [1, 2, 3, 4]) f.single.set(`/repositories/1001/issues/${n}`, { status });
    await t.sync(f);
    expect((await mark(t)).map(([, missing]) => missing)).toEqual([null, null, null, null]);
    // 3件続けて取れなければその回の照合を止め、続きの位置を残す。照合を終えた印は進めない
    expect(await t.reconcile()).toMatchObject({ last_reconciled_at: START });
    expect(JSON.parse((await t.reconcile())!.reconcile_state_json)).toMatchObject({
      startedAt: t.clock.at.toISOString(),
    });
  });

  test('1回の上限に達したら位置を保存して止め、次の同期で続きから照合する', async () => {
    const t = await setup();
    const f = fakeGithub();
    for (const n of [1, 2, 3]) put(f, PULL_SCOPE, n);
    await t.sync(f);
    for (const n of [1, 2, 3]) remove(f, PULL_SCOPE, n);

    const first = t.later(25);
    await t.sync(f, { reconcileLimit: 2 });
    // 確かめた順（取り込んだ順）に2件だけ印が付き、残りの1件はまだ付かない
    expect(await missingTimes(t)).toEqual([first, first, null]);
    const saved = await t.reconcile();
    expect(saved?.last_reconciled_at).toBe(START);
    expect(JSON.parse(saved!.reconcile_state_json)).toMatchObject({ startedAt: first });

    // 同じ日の次の同期が残りを照合する。始めた日時を照合を終えた印に書き、その後の1日は照合しない
    const next = t.later(0.25);
    await t.sync(f, { reconcileLimit: 2 });
    expect(await missingTimes(t)).toEqual([first, first, next]);
    expect(await t.reconcile()).toMatchObject({ reconcile_state_json: '{}', last_reconciled_at: first });
    t.later(1);
    await t.sync(f);
    expect(await missingTimes(t)).toEqual([first, first, next]);
    expect((await t.reconcile())?.last_reconciled_at).toBe(first);
  });

  test('完了した項目は印を動かさず、番号が別の項目に再利用された応答は取れない項目として印を付ける', async () => {
    const t = await setup();
    const f = fakeGithub();
    put(f, PULL_SCOPE, 1);
    put(f, PULL_SCOPE, 2);
    await t.sync(f);
    await t.db.batch([
      t.db.statement((q) => q.updateTable('task_sources').set({ is_source_done: 1 }).where('source_id', '=', '500002')),
    ]);
    remove(f, PULL_SCOPE, 2);
    // 番号が別の項目に再利用された（ID が違う）応答は、確かめられたことにせず、取れない項目として印を付ける
    remove(f, PULL_SCOPE, 1);
    f.single.set('/repositories/1001/issues/1', { ...fakeIssue(PULL_SCOPE.name, 1), id: 999 });
    const at = t.later(25);
    await t.sync(f);
    expect(await mark(t)).toEqual([
      ['500001', at, START],
      ['500002', null, START],
    ]);
  });

  test('印が付いた項目が、照合より先に発見の走査で閉じた状態として読めても、印が外れる', async () => {
    const t = await setup();
    const f = fakeGithub();
    put(f, PULL_SCOPE, 1);
    await t.sync(f);
    remove(f, PULL_SCOPE, 1);
    const at = t.later(25);
    await t.sync(f);
    expect(await mark(t)).toEqual([['500001', at, START]]);

    // 読めるようになり、閉じられた状態で戻る。次の照合の前に、通常の同期がこの項目を更新する
    put(f, PULL_SCOPE, 1, { state: 'closed', updated_at: '2026-12-03T00:00:00.000Z' });
    const seen = t.later(1);
    await t.sync(f);
    expect(await mark(t)).toEqual([['500001', null, seen]]);
    expect(await t.sources()).toMatchObject([{ is_source_done: 1 }]);
  });

  test('最後の照合の始めからちょうど1日たった同期で、照合が動く', async () => {
    const t = await setup();
    const f = fakeGithub();
    put(f, PULL_SCOPE, 1);
    await t.sync(f);
    remove(f, PULL_SCOPE, 1);
    const at = t.later(24);
    await t.sync(f);
    expect(await mark(t)).toEqual([['500001', at, START]]);
  });

  test('値が変わらないまま読めるようになった項目も、通常の同期で印が外れる', async () => {
    const t = await setup();
    const f = fakeGithub();
    put(f, PULL_SCOPE, 1);
    await t.sync(f);
    remove(f, PULL_SCOPE, 1);
    const at = t.later(25);
    await t.sync(f);
    expect(await mark(t)).toEqual([['500001', at, START]]);

    put(f, PULL_SCOPE, 1);
    const seen = t.later(1);
    await t.sync(f);
    expect(await mark(t)).toEqual([['500001', null, seen]]);
  });
});
