import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import { findConflicts, formatConflicts } from './migration-conflict.ts';

describe('findConflicts', () => {
  test('main に同じ番号の別のファイルがあれば見つける', () => {
    const conflicts = findConflicts(['0050_b.sql'], ['0049_a.sql', '0050_a.sql']);
    assert.deepEqual(conflicts, [{ number: '0050', added: '0050_b.sql', onBase: ['0050_a.sql'] }]);
  });

  test('番号が重ならなければ見つけない', () => {
    assert.deepEqual(findConflicts(['0051_b.sql'], ['0049_a.sql', '0050_a.sql']), []);
  });

  test('同じファイル名は重なりに数えない', () => {
    assert.deepEqual(findConflicts(['0050_a.sql'], ['0050_a.sql']), []);
  });

  test('出力にファイルと番号が出る', () => {
    const text = formatConflicts(findConflicts(['0050_b.sql'], ['0050_a.sql']), 'origin/main');
    assert.match(text, /0050/);
    assert.match(text, /0050_b\.sql/);
    assert.match(text, /0050_a\.sql/);
  });
});

describe('CLI', () => {
  const script = fileURLToPath(new URL('./migration-conflict.ts', import.meta.url));
  const run = (cwd: string, ...args: string[]) => {
    try {
      const stdout = execFileSync('node', [script, ...args], { cwd, encoding: 'utf8', stdio: 'pipe' });
      return { status: 0, stdout, stderr: '' };
    } catch (e) {
      const err = e as { status: number; stdout: string; stderr: string };
      return { status: err.status, stdout: err.stdout, stderr: err.stderr };
    }
  };

  test('同じ番号を別々に足した枝は、先に main に入った側と重なって失敗する', () => {
    const dir = mkdtempSync(join(tmpdir(), 'migration-conflict-'));
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
        cwd: dir,
        stdio: 'pipe',
      });
    git('init', '-q', '-b', 'main');
    mkdirSync(join(dir, 'migrations'));
    writeFileSync(join(dir, 'migrations/0001_init.sql'), 'select 1;');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    git('checkout', '-q', '-b', 'a');
    writeFileSync(join(dir, 'migrations/0002_a.sql'), 'select 1;');
    git('add', '.');
    git('commit', '-q', '-m', 'a');
    git('checkout', '-q', 'main');
    git('checkout', '-q', '-b', 'b');
    writeFileSync(join(dir, 'migrations/0002_b.sql'), 'select 1;');
    git('add', '.');
    git('commit', '-q', '-m', 'b');

    // b の head を、a が入る前の main と比べると通り、a が入った後の main と比べると重なる
    assert.equal(run(dir, 'main', 'b').status, 0);
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'a');
    const result = run(dir, 'main', 'b');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /0002_b\.sql/);
    assert.match(result.stderr, /0002_a\.sql/);
  });
});
