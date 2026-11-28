import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
      execFileSync(
        'git',
        ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
        {
          cwd: dir,
          stdio: 'pipe',
        },
      );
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

  test('リポジトリの直下でないディレクトリから走らせても重なりを見つける', () => {
    const dir = mkdtempSync(join(tmpdir(), 'migration-conflict-sub-'));
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
        {
          cwd: dir,
          stdio: 'pipe',
        },
      );
    git('init', '-q', '-b', 'main');
    mkdirSync(join(dir, 'migrations'));
    mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'migrations/0001_init.sql'), 'select 1;');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    git('checkout', '-q', '-b', 'b');
    writeFileSync(join(dir, 'migrations/0002_b.sql'), 'select 1;');
    git('add', '.');
    git('commit', '-q', '-m', 'b');
    git('checkout', '-q', 'main');
    writeFileSync(join(dir, 'migrations/0002_a.sql'), 'select 1;');
    git('add', '.');
    git('commit', '-q', '-m', 'a');
    assert.equal(run(join(dir, 'sub'), 'main', 'b').status, 1);
  });

  test('シンボリックリンク経由で走らせても検査が動く', () => {
    const link = join(mkdtempSync(join(tmpdir(), 'migration-conflict-link-')), 'scripts');
    symlinkSync(dirname(script), link);
    const result = execFileSync('node', [join(link, 'migration-conflict.ts'), 'HEAD', 'HEAD'], {
      encoding: 'utf8',
    });
    assert.match(result, /重ならない/);
  });

  const repo = (setup: (git: (...args: string[]) => void, write: (path: string, body?: string) => void) => void) => {
    const dir = mkdtempSync(join(tmpdir(), 'migration-conflict-case-'));
    const git = (...args: string[]) => {
      execFileSync(
        'git',
        ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
        { cwd: dir, stdio: 'pipe' },
      );
    };
    const write = (path: string, body = 'select 1;') => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), body);
    };
    git('init', '-q', '-b', 'main');
    setup(git, write);
    return dir;
  };
  const commit = (git: (...args: string[]) => void, message: string) => {
    git('add', '.');
    git('commit', '-q', '-m', message);
  };

  test('入れ子や形に合わない名前は、見逃さず終了コード 2 で名前を出す', () => {
    for (const bad of ['migrations/sub/0003_x.sql', 'migrations/0003_Bad-Name.sql']) {
      const dir = repo((git, write) => {
        write('migrations/0001_init.sql');
        commit(git, 'init');
        git('checkout', '-q', '-b', 'b');
        write(bad);
        commit(git, 'b');
      });
      const result = run(dir, 'main', 'b');
      assert.equal(result.status, 2, bad);
      assert.match(result.stderr, new RegExp(bad.split('/').pop()!.replace('.', '\\.')));
    }
  });

  test('既存ファイルを似た中身で改名して main の番号に重ねても、重なりとして見つける', () => {
    const body = 'create table t (a integer, b integer, c integer);\n';
    const dir = repo((git, write) => {
      write('migrations/0001_x.sql', body);
      write('migrations/0002_c.sql', 'select 2;');
      commit(git, 'init');
      git('checkout', '-q', '-b', 'b');
      git('mv', 'migrations/0001_x.sql', 'migrations/0002_z.sql');
      commit(git, 'b');
    });
    const result = run(dir, 'main', 'b');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /0002_z\.sql/);
  });

  test('存在しない ref では、重なりと区別できる終了コード 2 で ref 名を出して止まる', () => {
    const dir = repo((git, write) => {
      write('migrations/0001_init.sql');
      commit(git, 'init');
    });
    const result = run(dir, 'no-such-ref', 'HEAD');
    assert.equal(result.status, 2);
    assert.match(result.stderr, /確かめられなかった/);
    assert.match(result.stderr, /no-such-ref/);
  });
});
