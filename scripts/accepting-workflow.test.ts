import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { load } from 'js-yaml';

const workflow = load(readFileSync(new URL('../.github/workflows/accepting.yml', import.meta.url), 'utf8')) as {
  jobs: { accepting: { steps: { name: string; run: string }[] } };
};
const step = workflow.jobs.accepting.steps.find(
  (candidate) => candidate.name === '指している Issue に status:accepting を付けて閉じる',
);
assert.ok(step, 'Issue のラベルを更新するステップが無い');
const script = step.run;

const READ_JQ =
  '[(.pull_request != null), .state, (.sub_issues_summary.total // 0), ([.labels[].name] | any(. == "epic" or . == "sprint-log"))] | @tsv';

// 既定の gh の偽物: 呼び出しをすべて記録し、Issue の読み取りには開いた作業の Issue を返す。
// extra は記録の後に足すシェルの行で、特定の呼び出しだけを失敗させるのに使う
function run(t: TestContext, branch: string, body: string, { issue = 'false\\topen\\t0\\tfalse', extra = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'accepting-'));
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
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      CAPTURE: capture,
      REPO: 'example/app',
      BRANCH: branch,
      BODY: body,
    },
  });
  const calls = readFileSync(capture, 'utf8').trim().split('\n').filter(Boolean);
  return { result, calls };
}

const fullCalls = (n: string) => [
  `api repos/example/app/issues/${n} --jq ${READ_JQ}`,
  `api repos/example/app/issues/${n}/labels -f labels[]=status:accepting --silent`,
  `api -X DELETE repos/example/app/issues/${n}/labels/status%3Ain-progress --silent`,
  `api -X DELETE repos/example/app/issues/${n}/labels/status%3Arefining --silent`,
  `api -X DELETE repos/example/app/issues/${n}/labels/status%3Aready --silent`,
  `api -X PATCH repos/example/app/issues/${n} -f state=closed -f state_reason=completed --silent`,
];

for (const [name, branch, body, expected] of [
  ['先頭ゼロの Refs', 'claude/work', 'Refs #01238\nPart of #1238', []],
  ['先頭ゼロの印', '1238-part', 'Part of #01238', []],
  ['先頭ゼロのブランチ', '01238-part', 'Part of #1238', []],
  ['複数の途中の印', 'claude/work', 'Refs #1238\nRefs #999\nPart of #1238\nPart of #999', []],
  ['題なしの CRLF', '1238-part', 'Part of #1238\r\n', []],
  ['句点を直結した印は警告', '1238-part', 'Part of #1238.', ['1238']],
  ['番号付きの途中', '1238-part', 'Refs #1238\nPart of #1238 題', []],
  ['本文から選ぶ途中', 'claude/work', 'Refs #1238\nPart of #1238', []],
  ['空白・大小文字・CRLF', '1238-part', '  pArT oF #1238 題\r\n', []],
  ['Refs がなくても番号付きの途中', '1238-part', 'Part of #1238', []],
  ['別番号は除外しない', '1238-part', 'Part of #123', ['1238']],
  ['番号の前方一致をしない', '1238-part', 'Part of #12380', ['1238']],
  ['番号の直後の文字を認めない', '1238-part', 'Part of #1238oops', ['1238']],
  ['文中の印は除外しない', '1238-part', '説明 Part of #1238', ['1238']],
  ['番号付きの完了', '1238-done', 'Refs #999', ['1238']],
  ['本文から選ぶ完了', 'claude/work', 'Refs #1238\nRefs #999', ['999', '1238']],
  ['同じ PR の途中だけ除外', 'claude/work', 'Refs #1238\nRefs #999\nPart of #1238', ['999']],
  ['印だけでは対象を増やさない', 'claude/work', 'Part of #1238', []],
  ['文中の Refs は対象外', 'claude/work', '説明 Refs #1238', []],
  ['番号付きの Closes は GitHub に任せる', '1238-fix', 'Closes #1238 題', []],
  ['文中の閉じる語も除く', '1238-fix', '説明 fixes #1238', []],
  ['閉じる語の大小文字とコロン', '1238-fix', 'RESOLVED: #01238', []],
  ['Closes と Refs の混在は Refs だけ', 'claude/work', 'Refs #999\nCloses #1238', ['999']],
  ['閉じる語の番号の前方一致をしない', '1238-fix', 'Closes #12380', ['1238']],
  ['語の一部の閉じる語は除外しない', '1238-fix', 'enclosed #1238', ['1238']],
  ['同じ行に空白1つで並んだ閉じる語を両方除く', 'claude/work', 'Refs #1\nRefs #2\nCloses #1 Closes #2', []],
  ['このリポジトリの owner/repo#N を除く', '1238-fix', 'Closes example/app#1238', []],
  ['このリポジトリの Issue の URL を除く', '1238-fix', 'Fixes https://github.com/example/app/issues/1238', []],
  ['別のリポジトリの閉じる語では除かない', '1238-fix', 'Closes other/app#1238', ['1238']],
] as const) {
  test(name, (t) => {
    const { result, calls } = run(t, branch, body);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    if (name === '番号の直後の文字を認めない' || name === '句点を直結した印は警告') {
      assert.match(result.stdout, /::warning::#1238/);
    }
    assert.deepEqual(calls, expected.flatMap(fullCalls));
  });
}

test('ラベルを付けられなければ、作業中を外さず閉じない', (t) => {
  const { result, calls } = run(t, '1238-done', 'Refs #1238', {
    extra: 'if [[ "$2" =~ /labels$ ]]; then echo "HTTP 500" >&2; exit 1; fi',
  });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.deepEqual(calls, fullCalls('1238').slice(0, 2));
});

for (const label of ['in-progress', 'refining', 'ready']) {
  test(`status:${label} を外せなければ閉じない（再実行できるように開いたまま残す）`, (t) => {
    const { result, calls } = run(t, '1238-done', 'Refs #1238', {
      extra: `if [[ "$2" == "-X" && "$3" == "DELETE" && "$4" == *status%3A${label} ]]; then echo "HTTP 500" >&2; exit 1; fi`,
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.deepEqual(calls, fullCalls('1238').slice(0, -1));
  });
}

test('Refs で指した Issue の status:ready を外したことをログに出す', (t) => {
  const { result } = run(t, 'claude/work', 'Refs #1238');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /#1238 から status:ready を外した\n#1238 を閉じた/);
});

test('付いていないラベルの 404 は失敗に数えず閉じる', (t) => {
  const { result, calls } = run(t, '1238-done', 'Refs #1238', {
    extra: 'if [[ "$2" == "-X" && "$3" == "DELETE" ]]; then echo "HTTP 404" >&2; exit 1; fi',
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(calls, fullCalls('1238'));
});

test('閉じられなければ失敗にし、ほかの番号は続ける', (t) => {
  const { result, calls } = run(t, 'claude/work', 'Refs #1\nRefs #2', {
    extra: 'if [[ "$2" == "-X" && "$3" == "PATCH" && "$4" == */1 ]]; then echo "HTTP 500" >&2; exit 1; fi',
  });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.deepEqual(calls, [...fullCalls('1'), ...fullCalls('2')]);
});

for (const [name, issue] of [
  ['エピックとスプリントの記録は付けず閉じない', 'false\\topen\\t0\\ttrue'],
  ['閉じている Issue は対象外', 'false\\tclosed\\t0\\tfalse'],
  ['子を持つ Issue は対象外', 'false\\topen\\t2\\tfalse'],
  ['PR の番号は対象外', 'true\\topen\\t0\\tfalse'],
] as const) {
  test(name, (t) => {
    const { result, calls } = run(t, '1238-done', 'Refs #1238', { issue });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(calls, fullCalls('1238').slice(0, 1));
  });
}
