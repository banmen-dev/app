import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, test, type TestContext } from 'node:test';
import { load } from 'js-yaml';

const workflow = load(readFileSync(new URL('../.github/workflows/done.yml', import.meta.url), 'utf8')) as {
  on: { issues: { types: string[] } };
  jobs: { done: { if: string; steps: { name: string; run: string }[] } };
};
const step = workflow.jobs.done.steps.find((candidate) => candidate.name === 'status:done を付け外しする');
assert.ok(step, 'status:done を付け外しするステップが無い');
const script = step.run;

// 条件をテスト側に書き直さず、YAML の if をそのまま評価する（ready-workflow.test.ts と同じ）
function runs(action: string, association: string, author: string, sender: string): boolean {
  return Boolean(
    runInNewContext(`(${workflow.jobs.done.if})`, {
      github: {
        event: {
          action,
          issue: { author_association: association, user: { login: author } },
          sender: { login: sender },
        },
      },
      contains: (values: string[], value: string) =>
        values.some((candidate) => candidate.toLowerCase() === value.toLowerCase()),
      fromJSON: JSON.parse,
    }),
  );
}

describe('done の起動条件', () => {
  test('閉じたときと開き直したときだけ購読する', () => {
    assert.deepEqual([...workflow.on.issues.types].sort(), ['closed', 'reopened']);
  });

  for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR']) {
    test(`${association} の作者の Issue は作者自身が閉じても動く`, () => {
      assert.equal(runs('closed', association, 'aoba', 'aoba'), true);
    });
  }

  for (const association of ['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR']) {
    test(`${association} の作者が自分で閉じても動かない`, () => {
      assert.equal(runs('closed', association, 'aoba', 'aoba'), false);
    });

    test(`${association} の作者の Issue を別の人が閉じたら動く`, () => {
      assert.equal(runs('closed', association, 'aoba', 'kaede'), true);
    });

    test(`${association} の作者が自分で開き直しても動く（済みの印を外すため）`, () => {
      assert.equal(runs('reopened', association, 'aoba', 'aoba'), true);
    });
  }

  test('閉じたときに作者か実行者の識別が欠けた外部の Issue では動かない', () => {
    assert.equal(runs('closed', 'NONE', '', 'kaede'), false);
    assert.equal(runs('closed', 'NONE', 'aoba', ''), false);
  });
});

type Issue = { state: string; state_reason: string | null; labels: readonly string[] };

// 偽の gh: 呼び出しを記録し、Issue の読み取りには、ワークフローの --jq の式を本物の jq で issue に当てて返す
// （式の列の順を取り違えたら落ちるようにするため）。extra は特定の呼び出しを失敗させる行
function run(t: TestContext, issue: Issue, extra = '', action = 'closed') {
  const dir = mkdtempSync(join(tmpdir(), 'done-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const capture = join(dir, 'calls');
  writeFileSync(capture, '');
  writeFileSync(join(dir, 'issue.json'), JSON.stringify({ ...issue, labels: issue.labels.map((name) => ({ name })) }));
  writeFileSync(
    join(dir, 'gh'),
    `#!/bin/bash\nprintf "%s\\n" "$*" >> "$CAPTURE"\n${extra}\nif [[ "$2" =~ /issues/[0-9]+$ && "$3" == "--jq" ]]; then jq -r "$4" "$ISSUE_JSON"; fi\n`,
  );
  chmodSync(join(dir, 'gh'), 0o755);
  const result = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      CAPTURE: capture,
      ISSUE_JSON: join(dir, 'issue.json'),
      REPO: 'example/app',
      NUMBER: '12',
      ACTION: action,
    },
  });
  const calls = readFileSync(capture, 'utf8').trim().split('\n').filter(Boolean);
  return { result, calls: calls.slice(1) };
}

const ADD = 'api repos/example/app/issues/12/labels -f labels[]=status:done --silent';
const REMOVE = 'api -X DELETE repos/example/app/issues/12/labels/status%3Adone --silent';
const closed = (labels: string[] = [], reason = 'completed'): Issue => ({
  state: 'closed',
  state_reason: reason,
  labels,
});
const open = (labels: string[] = []): Issue => ({ state: 'open', state_reason: 'reopened', labels });

describe('done の付け外し', () => {
  test('completed で閉じた Issue に付ける', (t) => {
    const { result, calls } = run(t, closed(['bug']));
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(calls, [ADD]);
  });

  test('開き直しのイベントで読み直した状態が completed で閉じていても付けない（外の人の開き直してすぐ閉じ直し）', (t) => {
    const { result, calls } = run(t, closed(), '', 'reopened');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(calls, []);
  });

  test('開き直しのイベントでも、付いていて開いていれば外す', (t) => {
    const { result, calls } = run(t, open(['status:done']), '', 'reopened');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(calls, [REMOVE]);
  });

  test('付いていれば付け直さない', (t) => {
    const { result, calls } = run(t, closed(['status:done']));
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(calls, []);
  });

  for (const [name, issue] of [
    ['受け入れ待ちの', closed(['status:accepting'])],
    ['受け入れ待ちと済みが同居した（付け替えの途中の）', closed(['status:accepting', 'status:done'])],
    ['スプリントの記録の', closed(['sprint-log'])],
    ['not_planned で閉じた', closed([], 'not_planned')],
    ['duplicate で閉じた', closed([], 'duplicate')],
    ['state_reason の無い閉じた', { state: 'closed', state_reason: null, labels: [] }],
    ['開いていて付いていない', open()],
  ] as const) {
    test(`${name} Issue には触らない`, (t) => {
      const { result, calls } = run(t, issue);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(calls, []);
    });
  }

  for (const [name, issue] of [
    ['開き直した', open(['status:done'])],
    ['開き直した受け入れ待ちの', open(['status:accepting', 'status:done'])],
    ['not_planned で閉じた', closed(['status:done'], 'not_planned')],
    ['duplicate で閉じた', closed(['status:done'], 'duplicate')],
  ] as const) {
    test(`${name} Issue から外す`, (t) => {
      const { result, calls } = run(t, issue);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(calls, [REMOVE]);
    });
  }

  test('外すときの 404 は成功に扱う', (t) => {
    const { result } = run(t, open(['status:done']), 'if [ "$2" = "-X" ]; then echo "HTTP 404" >&2; exit 1; fi');
    assert.equal(result.status, 0, result.stderr);
  });

  test('外すのに 404 以外で失敗したら落とす', (t) => {
    const { result } = run(t, open(['status:done']), 'if [ "$2" = "-X" ]; then echo "HTTP 500" >&2; exit 1; fi');
    assert.equal(result.status, 1);
  });

  test('付けるのに失敗したら落とす', (t) => {
    const { result } = run(t, closed(), 'if [[ "$2" == */labels ]]; then exit 1; fi');
    assert.notEqual(result.status, 0);
  });
});
