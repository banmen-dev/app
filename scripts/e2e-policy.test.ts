import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listE2eFiles, readWeights, weightsOf, type Weights } from './e2e-shard.ts';

const journeys = new URL('./e2e-journeys.json', import.meta.url);
const legacy = new URL('./e2e-legacy-counts.json', import.meta.url);
const journeyName = /^journey-[a-z0-9-]+\.test\.ts$/;
const maxJourneySeconds = 60;
const maxTotalSeconds = 600;
const playwright = fileURLToPath(new URL('./cli.js', import.meta.resolve('@playwright/test/package.json')));

type Counts = Record<string, number>;
type Suite = { file: string; specs?: { tests: { expectedStatus: string }[] }[]; suites?: Suite[] };

function countSpecs(suite: Suite, runnableOnly: boolean): number {
  const specs = suite.specs ?? [];
  const count = runnableOnly
    ? specs.filter((spec) => spec.tests.some((test) => test.expectedStatus === 'passed')).length
    : specs.length;
  return count + (suite.suites?.reduce((sum, child) => sum + countSpecs(child, runnableOnly), 0) ?? 0);
}

function listTestCounts(config: string): Counts {
  // テストの登録だけを列挙する。ブラウザ・サーバー・globalSetup は起動しない。
  // ソース行を数える方法と違い、ループで登録するテストや skip 付きのテストも 1 件ずつ数えられる。
  const report = JSON.parse(
    execFileSync(
      process.execPath,
      [playwright, 'test', '--config', config, '--list', '--reporter=json', '--pass-with-no-tests'],
      {
        encoding: 'utf8',
        // 普段の E2E のレポート先に書かず、この検査は標準出力から読む。
        env: {
          ...process.env,
          PLAYWRIGHT_JSON_OUTPUT_FILE: '',
          PLAYWRIGHT_JSON_OUTPUT_DIR: '',
          PLAYWRIGHT_JSON_OUTPUT_NAME: '',
        },
        maxBuffer: 10 * 1024 * 1024,
        timeout: 60_000,
      },
    ),
  ) as { suites: Suite[] };
  // 既存の E2E は条件付き skip も上限に数える。流れは実行して成功を求めるテストが必要。
  return Object.fromEntries(
    report.suites.map((suite) => [suite.file, countSpecs(suite, suite.file.startsWith('journey-'))]),
  );
}

function checkPolicy(
  files: readonly string[],
  counts: Counts,
  approved: readonly string[],
  baseline: Counts,
  weights: Weights,
): void {
  const errors: string[] = [];
  const presentJourneys = files.filter((file) => file.startsWith('journey-'));
  for (const file of presentJourneys) {
    if (!approved.includes(file)) errors.push(`承認済みの流れの一覧に無い: ${file}`);
  }
  for (const file of files.filter((file) => !file.startsWith('journey-'))) {
    if (!Object.hasOwn(baseline, file)) {
      errors.push(`既存の e2e に無いファイル: ${file}`);
      continue;
    }
    const count = counts[file] ?? 0;
    if (count > baseline[file]!)
      errors.push(`既存の e2e のテストが増えた: ${file} (${count} 件、上限 ${baseline[file]} 件)`);
  }

  const journeyWeights = weightsOf(presentJourneys, weights);
  let total = 0;
  for (const [file, seconds] of journeyWeights) {
    total += seconds;
    if (seconds > maxJourneySeconds) errors.push(`${file}: ${seconds} 秒、1 ファイルの上限 ${maxJourneySeconds} 秒`);
  }
  if (total > maxTotalSeconds) errors.push(`流れの重みの合計: ${total} 秒、上限 ${maxTotalSeconds} 秒`);
  assert.deepEqual(errors, []);
}

test('流れの一覧と既存 e2e の上限は、ファイル名と文書に対応する', () => {
  const approved = JSON.parse(readFileSync(journeys, 'utf8')) as Record<string, string>;
  const baseline = JSON.parse(readFileSync(legacy, 'utf8')) as Counts;
  assert.ok(Object.keys(approved).length > 0);
  for (const [file, name] of Object.entries(approved)) {
    assert.match(file, journeyName);
    assert.ok(name.trim(), file);
  }
  for (const [file, count] of Object.entries(baseline)) {
    assert.match(file, /^[a-z0-9-]+\.test\.ts$/);
    assert.doesNotMatch(file, /^journey-/);
    assert.ok(Number.isInteger(count) && count > 0, file);
  }

  const docs = readFileSync(new URL('../docs/development.md', import.meta.url), 'utf8');
  const documented = [...docs.matchAll(/^\|[ \t]*`e2e\/(journey-[a-z0-9-]+\.test\.ts)`[ \t]*\|/gm)].map(
    ([, file]) => file,
  );
  assert.deepEqual(documented, Object.keys(approved));
});

test('現在の e2e は、流れの一覧・重みの予算・既存テストの上限を守る', () => {
  const config = fileURLToPath(new URL('../playwright.config.ts', import.meta.url));
  const approved = Object.keys(JSON.parse(readFileSync(journeys, 'utf8')));
  const baseline = JSON.parse(readFileSync(legacy, 'utf8')) as Counts;
  const counts = listTestCounts(config);
  for (const file of approved) {
    assert.ok((counts[file] ?? 0) > 0, `実行できる承認済みの流れのテストが見つからない: ${file}`);
  }
  checkPolicy(listE2eFiles(), counts, approved, baseline, readWeights());
});

test('一時ファイルで一覧外の流れ、既存テストの増加、新しい既存枠のファイルを止める', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-policy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, 'playwright.config.ts');
  writeFileSync(config, "export default { testDir: '.' };\n");
  const testImport = fileURLToPath(new URL('./index.js', import.meta.resolve('@playwright/test/package.json')));
  writeFileSync(
    join(dir, 'legacy.test.ts'),
    `import { test } from ${JSON.stringify(testImport)};
    test.describe('既存のグループ', () => {
      for (const number of [1, 2]) test('場面 ' + number, () => {});
      test.skip('条件付きの場面', () => {});
    });`,
  );
  writeFileSync(
    join(dir, 'journey-unapproved.test.ts'),
    `import { test } from ${JSON.stringify(testImport)}; test.skip('実行しない流れ', () => {});`,
  );
  writeFileSync(join(dir, 'legacy-new.test.ts'), '');
  const counts = listTestCounts(config);
  assert.equal(counts['legacy.test.ts'], 3);
  assert.equal(counts['journey-unapproved.test.ts'], 0);
  const files = listE2eFiles(new URL('./', pathToFileURL(config)));
  assert.throws(() => checkPolicy(files, counts, [], { 'legacy.test.ts': 2 }, {}), {
    message:
      /承認済みの流れの一覧に無い: journey-unapproved\.test\.ts[\s\S]*既存の e2e に無いファイル: legacy-new\.test\.ts[\s\S]*既存の e2e のテストが増えた: legacy\.test\.ts/,
  });
  assert.doesNotThrow(() =>
    checkPolicy(['legacy.test.ts'], counts, [], { 'legacy.test.ts': 4, 'deleted.test.ts': 1 }, {}),
  );
});

test('流れの予算は 600 秒・1 ファイル 60 秒までで、未計測には中央値を使う', () => {
  const files = Array.from({ length: 10 }, (_, i) => `journey-${i}.test.ts`);
  const weights = Object.fromEntries(files.slice(0, 9).map((file) => [file, 60]));
  assert.doesNotThrow(() => checkPolicy(files, {}, files, {}, weights));
  const more = [...files, 'journey-extra.test.ts'];
  assert.throws(() => checkPolicy(more, {}, more, {}, weights), /流れの重みの合計: 660 秒、上限 600 秒/);
  assert.throws(
    () => checkPolicy(files.slice(0, 1), {}, files, {}, { 'journey-0.test.ts': 61 }),
    /journey-0\.test\.ts: 61 秒、1 ファイルの上限 60 秒/,
  );
});
