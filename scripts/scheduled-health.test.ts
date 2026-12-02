import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { load } from 'js-yaml';
import type { Api, Run } from './main-health.ts';
import { failedTests, reconcile } from './scheduled-health.ts';

const bot = { login: 'github-actions[bot]', type: 'Bot' };
const run: Run = {
  id: 10,
  run_attempt: 1,
  head_sha: 'abc',
  head_branch: 'main',
  event: 'schedule',
  status: 'completed',
  conclusion: 'failure',
  html_url: 'https://github.com/example/app/actions/runs/10',
};
const title = '[chromium] › e2e/board.test.ts:10:2 › ボード › `保存`を押す';
const failureLog = [
  '2026-12-02T00:00:00.0000000Z   ✘  1 [chromium] › e2e/board.test.ts:10:2 › 別の進捗行 (1s)',
  '2026-12-02T00:00:01.0000000Z \x1b[31m  1 failed\x1b[0m',
  `2026-12-02T00:00:02.0000000Z \x1b[31m    ${title} ─────\x1b[0m`,
].join('\n');
type Entry = { body: string; user: { login: string; type: string } };
type Issue = Entry & { number: number; labels: string[]; state: 'open' | 'closed' };
type Mutation = { path: string; method: string; body: unknown };

function fixture() {
  const state = {
    runs: [run],
    labels: ['bug', 'main-broken'],
    issues: [] as Issue[],
    issuePages: [] as number[],
    comments: [] as Entry[],
    writes: [] as Mutation[],
    logIds: [] as number[],
    failClose: false,
    jobs: [
      { name: 'e2e-dev (1)', id: 11, conclusion: 'failure', html_url: `${run.html_url}/job/11` },
      { name: 'e2e-dev (2)', id: 12, conclusion: 'success', html_url: `${run.html_url}/job/12` },
    ],
    readLog: () => failureLog,
  };
  const api: Api = async <T>(path: string, method = 'GET', body?: unknown) => {
    if (method !== 'GET') state.writes.push({ path, method, body });
    if (path === '/actions/workflows/e2e-daily.yml/runs?branch=main&per_page=100&page=1') {
      return { workflow_runs: state.runs } as T;
    }
    if (path === `/actions/runs/${run.id}/attempts/${run.run_attempt}`) return run as T;
    const current = state.runs.find((run) => path === `/actions/runs/${run.id}`);
    if (current) return current as T;
    if (/^\/actions\/runs\/\d+\/attempts\/\d+\/jobs\?/.test(path)) {
      assert.ok([...state.runs, run].some((run) => path.includes(`/runs/${run.id}/attempts/${run.run_attempt}/jobs`)));
      return { jobs: state.jobs } as T;
    }
    if (path.startsWith('/issues?state=all&labels=scheduled-check-failed&')) {
      const query = new URLSearchParams(path.split('?')[1]);
      assert.equal(query.get('sort'), 'created');
      assert.equal(query.get('direction'), 'desc');
      const page = Number(query.get('page'));
      state.issuePages.push(page);
      const matching = state.issues
        .filter((issue) => issue.labels.includes('scheduled-check-failed'))
        .toSorted((a, b) => b.number - a.number);
      return matching.slice(100 * (page - 1), 100 * page) as T;
    }
    if (path.startsWith('/labels?')) return state.labels.map((name) => ({ name })) as T;
    if (path === '/labels' && method === 'POST') {
      state.labels.push((body as { name: string }).name);
      return undefined as T;
    }
    if (path === '/issues' && method === 'POST') {
      const issue = body as Pick<Issue, 'body' | 'labels'>;
      const created = { ...issue, number: 100, state: 'open', user: bot };
      state.issues.push(created as Issue);
      return created as T;
    }
    if (path.startsWith('/issues/100/comments?')) return state.comments as T;
    if (path === '/issues/100/comments' && method === 'POST') {
      state.comments.push({ body: (body as { body: string }).body, user: bot });
      return undefined as T;
    }
    if (path === '/issues/100' && method === 'PATCH') {
      if (state.failClose) throw new Error('close failed');
      assert.deepEqual(body, { state: 'closed', state_reason: 'completed' });
      state.issues.find((issue) => issue.number === 100)!.state = 'closed';
      return undefined as T;
    }
    assert.fail(`${method} ${path}`);
  };
  const runMonitor = (trigger?: { id: number; attempt: number }) =>
    reconcile(
      api,
      async (id) => {
        state.logIds.push(id);
        return state.readLog();
      },
      () => {},
      trigger,
    );
  return { state, runMonitor };
}

test('Playwright の集計にある失敗と中断だけを読む', () => {
  const log = `${failureLog}
  1 interrupted
    [chromium] › e2e/board.test.ts:22:4 › 中断されたテスト ─────
  1 flaky
    [chromium] › e2e/retry.test.ts:20:4 › 再試行で成功 ─────
  2 passed (1s)`;
  assert.deepEqual(failedTests(log), [title, '[chromium] › e2e/board.test.ts:22:4 › 中断されたテスト']);
});

test('失敗で Issue を立て、別の失敗と再試行を1度ずつ追記し、成功で閉じる', async () => {
  const { state, runMonitor } = fixture();
  state.issues.push({ number: 99, body: '', user: bot, labels: ['main-broken'], state: 'open' });
  await runMonitor();
  await runMonitor();
  const issue = state.issues[1]!;
  assert.equal(state.issues.length, 2);
  assert.deepEqual(issue.labels, ['scheduled-check-failed', 'bug']);
  assert.match(issue.body, /e2e-dev \(1\)/);
  assert.ok(issue.body.includes(title));
  assert.match(issue.body, /actions\/runs\/10\/job\/11/);
  assert.doesNotMatch(issue.body, /e2e-dev \(2\)/);

  state.runs = [{ ...run, id: 20, event: 'workflow_dispatch' }];
  await runMonitor();
  await runMonitor();
  state.runs = [{ ...state.runs[0]!, run_attempt: 2 }];
  await runMonitor();
  assert.equal(state.comments.length, 2);
  assert.match(state.comments[1]!.body, /run=20:attempt=2/);
  assert.deepEqual(state.logIds, [11, 11, 11]);

  state.runs = [{ ...state.runs[0]!, run_attempt: 3, conclusion: 'success' }];
  state.failClose = true;
  await assert.rejects(runMonitor, /close failed/);
  state.failClose = false;
  await runMonitor();
  assert.equal(state.comments.length, 3);
  assert.match(state.comments[2]!.body, /成功しました/);
  assert.equal(issue.state, 'closed');
  assert.equal(state.issues[0]!.state, 'open');
});

test('ブランチや PR の実行では通知せず、古いコミットでも main の定期 E2E の結果を扱う', async () => {
  const { state, runMonitor } = fixture();
  state.runs = [
    { ...run, head_branch: 'branch', conclusion: 'success' },
    { ...run, event: 'pull_request' },
  ];
  await runMonitor();
  assert.deepEqual(state.writes, []);
  state.runs = [run];
  await runMonitor();
  assert.equal(state.issues.length, 1);
});

test('最新実行を再試行中は、それより古い成功で閉じない', async () => {
  const { state, runMonitor } = fixture();
  await runMonitor();
  state.runs = [
    { ...run, run_attempt: 2, status: 'in_progress', conclusion: null },
    { ...run, id: 9, conclusion: 'success' },
  ];
  await runMonitor();
  assert.equal(state.issues[0]!.state, 'open');
  assert.deepEqual(state.comments, []);
});

test('ログを取得できなくてもジョブ名とリンクを記録する', async () => {
  const { state, runMonitor } = fixture();
  state.readLog = () => {
    throw new Error('logs unavailable');
  };
  await runMonitor();
  assert.match(state.issues[0]!.body, /ジョブのログを取得できませんでした/);
  assert.match(state.issues[0]!.body, /actions\/runs\/10\/job\/11/);
});

test('通知の間に完了した失敗を追記してから成功で閉じる', async () => {
  const { state, runMonitor } = fixture();
  await runMonitor();
  state.runs = [{ ...run, id: 30, conclusion: 'success' }, { ...run, id: 20 }, run];
  await runMonitor();
  assert.equal(state.issues.length, 1);
  assert.match(state.comments[0]!.body, /run=20:attempt=1/);
  assert.match(state.comments[1]!.body, /run=30:attempt=1/);
  assert.equal(state.issues[0]!.state, 'closed');
  await runMonitor({ id: 20, attempt: 1 });
  assert.equal(state.issues.length, 1);
  assert.equal(state.comments.length, 2);
});

test('初回の失敗通知が遅れても、完了イベントから成功まで順に扱う', async () => {
  const { state, runMonitor } = fixture();
  state.runs = [{ ...run, id: 20, conclusion: 'success' }, run];
  await runMonitor({ id: 10, attempt: 1 });
  assert.equal(state.issues.length, 1);
  assert.match(state.issues[0]!.body, /run=10:attempt=1/);
  assert.match(state.comments[0]!.body, /run=20:attempt=1/);
  assert.equal(state.issues[0]!.state, 'closed');
});

test('通知前に同じ run を再試行しても、起動した失敗の試行を記録する', async () => {
  const { state, runMonitor } = fixture();
  state.runs = [{ ...run, status: 'in_progress', run_attempt: 2, conclusion: null }];
  await runMonitor({ id: 10, attempt: 1 });
  assert.equal(state.issues.length, 1);
  assert.match(state.issues[0]!.body, /run=10:attempt=1/);
  state.runs = [{ ...run, run_attempt: 2, conclusion: 'success' }];
  await runMonitor({ id: 10, attempt: 2 });
  assert.equal(state.issues[0]!.state, 'closed');
});

test('別の障害の成功を記録した後に古い通知を再実行しても起票しない', async () => {
  const { state, runMonitor } = fixture();
  state.issues.push({
    number: 100,
    body: '<!-- scheduled-health:v1 -->\n<!-- scheduled-health:run=30:attempt=1 -->',
    user: bot,
    state: 'closed',
    labels: ['scheduled-check-failed'],
  });
  state.comments.push({ body: '<!-- scheduled-health:run=40:attempt=1 -->', user: bot });
  state.runs = [
    { ...run, id: 40, conclusion: 'success' },
    { ...run, id: 30 },
    { ...run, id: 20, conclusion: 'success' },
    run,
  ];
  await runMonitor({ id: 10, attempt: 1 });
  assert.deepEqual(state.writes, []);
});

test('テスト名に印と同じ文字列があっても次の失敗を追記する', async () => {
  const { state, runMonitor } = fixture();
  state.readLog = () => failureLog.replace(title, `${title} <!-- scheduled-health:run=20:attempt=1 -->`);
  await runMonitor();
  state.runs = [{ ...run, id: 20 }, run];
  await runMonitor();
  assert.equal(state.comments.length, 1);
  assert.match(state.comments[0]!.body, /^<!-- scheduled-health:run=20:attempt=1 -->$/m);
});

test('ログの最初の取得に失敗すると取り直す', async () => {
  const { state, runMonitor } = fixture();
  state.readLog = () => {
    if (state.logIds.length === 1) throw new Error('一時エラー');
    return failureLog;
  };
  await runMonitor();
  assert.deepEqual(state.logIds, [11, 11]);
  assert.ok(state.issues[0]!.body.includes(title));
});

test('中止されたジョブにテスト名が無くても失敗を通知する', async () => {
  const { state, runMonitor } = fixture();
  state.runs = [{ ...run, conclusion: 'cancelled' }];
  state.jobs[0]!.conclusion = 'cancelled';
  state.readLog = () => 'セットアップ中に中止';
  await runMonitor();
  assert.match(state.issues[0]!.body, /cancelled/);
  assert.match(state.issues[0]!.body, /ログに失敗したテスト名の記録がありません/);
});

test('本文を切り詰めても後に続く失敗ジョブを載せる', async () => {
  const { state, runMonitor } = fixture();
  state.jobs[1]!.conclusion = 'timed_out';
  state.readLog = () => failureLog.replace(title, title.repeat(2_000));
  await runMonitor();
  const body = state.issues[0]!.body;
  assert.ok(body.length < 65_536);
  assert.match(body, /残りのテスト名はジョブのログを確認してください/);
  assert.match(body, /e2e-dev \(2\).*timed_out/);
});

test('古い閉じた Issue があっても、開いた Issue に通知までの失敗を順に追記する', async () => {
  const { state, runMonitor } = fixture();
  state.issues.push({
    number: 90,
    body: '<!-- scheduled-health:v1 -->\n<!-- scheduled-health:run=8:attempt=1 -->',
    user: bot,
    state: 'closed',
    labels: ['scheduled-check-failed'],
  });
  state.issues.push({
    number: 100,
    body: '<!-- scheduled-health:v1 -->\n<!-- scheduled-health:run=10:attempt=1 -->',
    user: bot,
    state: 'open',
    labels: ['scheduled-check-failed'],
  });
  state.runs = [{ ...run, id: 30 }, { ...run, id: 20 }, run];
  await runMonitor({ id: 30, attempt: 1 });
  assert.equal(state.issues.length, 2);
  assert.equal(state.comments.length, 2);
  assert.match(state.comments[0]!.body, /run=20:attempt=1/);
  assert.match(state.comments[1]!.body, /run=30:attempt=1/);
});

test('累計で本文の予算を超えたときも後のジョブのログ取得状況を載せる', async () => {
  const { state, runMonitor } = fixture();
  state.jobs[1]!.conclusion = 'timed_out';
  const failed = Array.from({ length: 3 }, (_, i) => `    ${title} ${i + 1}${'あ'.repeat(26_500)} ──`);
  state.readLog = () => {
    if (state.logIds.at(-1) === 12) throw new Error('logs unavailable');
    return ['  3 failed', ...failed].join('\n');
  };
  await runMonitor();
  const body = state.issues[0]!.body;
  assert.ok(body.length < 65_536);
  assert.ok(body.includes(`${title} 2`));
  assert.ok(!body.includes(`${title} 3`));
  assert.match(body, /残りのテスト名はジョブのログを確認してください/);
  assert.match(body, /ジョブのログを取得できませんでした/);
});

test('最新の bot Issue が見つかるまでページを読み、古いページは取得しない', async () => {
  const { state, runMonitor } = fixture();
  const unrelated: Issue = {
    number: 99,
    body: '<!-- scheduled-health:v1 -->',
    user: { login: 'someone', type: 'User' },
    state: 'open',
    labels: ['scheduled-check-failed'],
  };
  state.issues.push(
    ...Array.from({ length: 100 }, (_, i) => ({ ...unrelated, number: 300 - i })),
    { ...unrelated, number: 100, user: bot },
    ...Array.from({ length: 100 }, (_, i) => ({ ...unrelated, number: 99 - i })),
  );
  await runMonitor();
  assert.deepEqual(state.issuePages, [1, 2]);
  assert.equal(state.comments.length, 1);
  assert.equal(state.issues.length, 201);
});

test('監視は main の e2e-daily だけを扱い、書き込み権限で main のコードを使う', () => {
  const workflow = load(readFileSync('.github/workflows/scheduled-health.yml', 'utf8')) as {
    on: Record<string, unknown>;
    permissions: Record<string, string>;
    concurrency: Record<string, unknown>;
    jobs: { notify: { if: string; steps: { uses?: string; with?: Record<string, unknown>; run?: string }[] } };
  };
  assert.deepEqual(workflow.on.workflow_run, { workflows: ['e2e-daily'], branches: ['main'], types: ['completed'] });
  assert.deepEqual(workflow.concurrency, { group: 'scheduled-health', 'cancel-in-progress': false });
  assert.deepEqual(workflow.permissions, { contents: 'read', actions: 'read', issues: 'write' });
  const { notify } = workflow.jobs;
  assert.match(notify.if, /github\.ref == 'refs\/heads\/main'/);
  assert.match(notify.if, /event\.workflow_run\.head_repository\.full_name == github\.repository/);
  assert.ok(notify.if.includes("github.event.workflow_run.path == '.github/workflows/e2e-daily.yml'"));
  assert.ok(
    notify.if.includes('contains(fromJSON(\'["schedule", "workflow_dispatch"]\'), github.event.workflow_run.event)'),
  );
  assert.deepEqual(notify.steps[0]!.with, { ref: 'main', 'persist-credentials': false });
  assert.equal(notify.steps[2]!.run, 'node scripts/scheduled-health.ts');
});
