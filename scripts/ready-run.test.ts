// scripts/ready.ts を偽の gh で走らせ、閉じた Issue に残った status:ready を外す流れを確かめる
// （readyChanges と closedReadyRemovals の判定は ready.test.ts で見る）
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

const SCRIPT = new URL('./ready.ts', import.meta.url).pathname;
const CLOSED_LIST = 'api repos/example/app/issues?state=closed&labels=status%3Aready&per_page=100 --paginate --jq';
const deleteReady = (n: number) => `api -X DELETE repos/example/app/issues/${n}/labels/status%3Aready --silent`;

type Options = {
  // 閉じた Issue の一覧の応答（jq を通した後の1行1件）。null なら一覧の取得を失敗させる
  closed?: string[] | null;
  // DELETE を失敗させる Issue の番号と、返す HTTP の状態
  deleteFailures?: Record<number, 404 | 500>;
};

const closedLine = (number: number, labels: string[], pullRequest = false) =>
  JSON.stringify({ number, labels: labels.map((name) => ({ name })), pull_request: pullRequest ? true : null });

// 開いた Issue と開いた PR は0件にして、閉じた Issue の処理だけを通す
function run(t: TestContext, { closed = [], deleteFailures = {} }: Options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ready-run-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const capture = join(dir, 'calls');
  writeFileSync(capture, '');
  writeFileSync(join(dir, 'closed'), closed === null ? '' : closed.map((line) => `${line}\n`).join(''));
  const failures = Object.entries(deleteFailures)
    .map(
      ([n, status]) =>
        `if [[ "$*" == *"/issues/${n}/labels/"* ]]; then echo "gh: failed (HTTP ${status})" >&2; exit 1; fi`,
    )
    .join('\n');
  writeFileSync(
    join(dir, 'gh'),
    [
      '#!/bin/bash',
      'printf "%s\\n" "$*" >> "$CAPTURE"',
      'case "$*" in',
      '  *"issues?state=closed"*)',
      closed === null ? '    echo "gh: failed (HTTP 502)" >&2; exit 1 ;;' : '    cat "$CLOSED_FILE" ;;',
      '  *"-X DELETE"*)',
      `    ${failures || ':'}`,
      '    ;;',
      'esac',
      '',
    ].join('\n'),
  );
  chmodSync(join(dir, 'gh'), 0o755);
  const result = spawnSync(process.execPath, [SCRIPT], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      CAPTURE: capture,
      CLOSED_FILE: join(dir, 'closed'),
      REPO: 'example/app',
    },
  });
  const calls = readFileSync(capture, 'utf8').trim().split('\n').filter(Boolean);
  return { result, calls };
}

const deletes = (calls: string[]) => calls.filter((call) => call.startsWith('api -X DELETE'));

test('閉じた Issue の一覧を status:ready で絞って引き、残った Issue から status:ready だけを外す', (t) => {
  const { result, calls } = run(t, {
    closed: [closedLine(12, ['status:ready', 'status:accepting']), closedLine(34, ['status:ready', 'pt:2'])],
  });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(
    calls.some((call) => call.startsWith(CLOSED_LIST)),
    calls.join('\n'),
  );
  // status:accepting など、ほかのラベルには DELETE を送らない
  assert.deepEqual(deletes(calls), [deleteReady(12), deleteReady(34)]);
  assert.match(result.stdout, /閉じた Issue から外した 2 件、失敗 0 件/);
});

test('一覧に混ざった PR とラベルの無い Issue からは外さない', (t) => {
  const { result, calls } = run(t, {
    closed: [
      closedLine(5, ['status:ready'], true),
      closedLine(6, ['status:accepting']),
      closedLine(7, ['status:ready']),
    ],
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(deletes(calls), [deleteReady(7)]);
});

test('閉じた Issue が無ければ DELETE を送らず、成功で終わる', (t) => {
  const { result, calls } = run(t);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(deletes(calls), []);
  assert.match(result.stdout, /閉じた Issue から外した 0 件、失敗 0 件/);
});

test('閉じた Issue の一覧を読めなかったら、外さずに失敗で終わる', (t) => {
  const { result, calls } = run(t, { closed: null });
  assert.equal(result.status, 1);
  assert.deepEqual(deletes(calls), []);
  assert.match(result.stderr, /閉じた Issue の一覧を読めなかった/);
});

test('DELETE の 404（誰かが先に外した）は成功に数える', (t) => {
  const { result } = run(t, { closed: [closedLine(12, ['status:ready'])], deleteFailures: { 12: 404 } });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /閉じた Issue から外した 1 件、失敗 0 件/);
});

test('DELETE が 404 以外で失敗したら、残りを外したうえで失敗で終わる', (t) => {
  const { result, calls } = run(t, {
    closed: [closedLine(12, ['status:ready']), closedLine(34, ['status:ready'])],
    deleteFailures: { 12: 500 },
  });
  assert.equal(result.status, 1);
  assert.deepEqual(deletes(calls), [deleteReady(12), deleteReady(34)]);
  assert.match(result.stderr, /閉じた #12 から status:ready を外せなかった/);
  assert.match(result.stdout, /閉じた Issue から外した 1 件、失敗 1 件/);
});
