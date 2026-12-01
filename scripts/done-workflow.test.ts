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
function runs(association: string, author: string, sender: string): boolean {
  return Boolean(
    runInNewContext(`(${workflow.jobs.done.if})`, {
      github: {
        event: { issue: { author_association: association, user: { login: author } }, sender: { login: sender } },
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
    test(`${association} の作者の Issue は作者自身の開閉でも動く`, () => {
      assert.equal(runs(association, 'aoba', 'aoba'), true);
    });
  }

  for (const association of ['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR']) {
    test(`${association} の作者が自分で開閉しても動かない`, () => {
      assert.equal(runs(association, 'aoba', 'aoba'), false);
    });

    test(`${association} の作者の Issue を別の人が開閉したら動く`, () => {
      assert.equal(runs(association, 'aoba', 'kaede'), true);
    });
  }

  test('作者か実行者の識別が欠けた外部の Issue では動かない', () => {
    assert.equal(runs('NONE', '', 'kaede'), false);
    assert.equal(runs('NONE', 'aoba', ''), false);
  });
});

// 偽の gh: 呼び出しを記録し、Issue の読み取りには issue を返す。extra は特定の呼び出しを失敗させる行
function run(t: TestContext, issue: string, extra = '') {
  const dir = mkdtempSync(join(tmpdir(), 'done-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const capture = join(dir, 'calls');
  writeFileSync(capture, '');
  writeFileSync(
    join(dir, 'gh'),
    `#!/bin/bash\nprintf "%s\\n" "$*" >> "$CAPTURE"\n${extra}\nif [[ "$2" =~ /issues/[0-9]+$ ]]; then printf "${issue}\\n"; fi\n`,
  );
  chmodSync(join(dir, 'gh'), 0o755);
  const result = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, CAPTURE: capture, REPO: 'example/app', NUMBER: '12' },
  });
  const calls = readFileSync(capture, 'utf8').trim().split('\n').filter(Boolean);
  return { result, calls: calls.slice(1) };
}

const ADD = 'api repos/example/app/issues/12/labels -f labels[]=status:done --silent';
const REMOVE = 'api -X DELETE repos/example/app/issues/12/labels/status%3Adone --silent';

describe('done の付け外し', () => {
  test('completed で閉じた Issue に付ける', (t) => {
    const { result, calls } = run(t, 'closed\\tcompleted\\tfalse\\tfalse\\tfalse');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(calls, [ADD]);
  });

  test('付いていれば付け直さない', (t) => {
    const { result, calls } = run(t, 'closed\\tcompleted\\tfalse\\tfalse\\ttrue');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(calls, []);
  });

  for (const [name, issue] of [
    ['受け入れ待ち', 'closed\\tcompleted\\ttrue\\tfalse\\tfalse'],
    ['スプリントの記録', 'closed\\tcompleted\\tfalse\\ttrue\\tfalse'],
    ['not_planned で閉じた', 'closed\\tnot_planned\\tfalse\\tfalse\\tfalse'],
    ['duplicate で閉じた', 'closed\\tduplicate\\tfalse\\tfalse\\tfalse'],
    ['開いていて付いていない', 'open\\tnone\\tfalse\\tfalse\\tfalse'],
  ]) {
    test(`${name} Issue には触らない`, (t) => {
      const { result, calls } = run(t, issue);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(calls, []);
    });
  }

  test('開き直した Issue から外す', (t) => {
    const { result, calls } = run(t, 'open\\treopened\\tfalse\\tfalse\\ttrue');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(calls, [REMOVE]);
  });

  test('外すときの 404 は成功に扱う', (t) => {
    const { result } = run(
      t,
      'open\\treopened\\tfalse\\tfalse\\ttrue',
      'if [ "$2" = "-X" ]; then echo "HTTP 404" >&2; exit 1; fi',
    );
    assert.equal(result.status, 0, result.stderr);
  });

  test('外すのに 404 以外で失敗したら落とす', (t) => {
    const { result } = run(
      t,
      'open\\treopened\\tfalse\\tfalse\\ttrue',
      'if [ "$2" = "-X" ]; then echo "HTTP 500" >&2; exit 1; fi',
    );
    assert.equal(result.status, 1);
  });

  test('付けるのに失敗したら落とす', (t) => {
    const { result } = run(
      t,
      'closed\\tcompleted\\tfalse\\tfalse\\tfalse',
      'if [[ "$2" == */labels ]]; then exit 1; fi',
    );
    assert.notEqual(result.status, 0);
  });
});
