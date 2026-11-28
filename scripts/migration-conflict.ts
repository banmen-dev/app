// PR が足したマイグレーションの番号が、最新の main にある別のファイルの番号と重なっていないかを確かめる。
// 番号が重なる検査は scripts/migration-numbers.test.ts が受け持つが、あれは PR の head の中だけを見る。
// 2つの PR が別々に同じ番号を取ると、どちらの head の CI も通るので、2つ目を main へ取り込まずにマージすると
// 重なりが main に入ってから分かる（#1681 と #1682 の 0049、#1708）。マージの直前にこのスクリプトを走らせる。
// 使い方: node scripts/migration-conflict.ts [<base> [<head>]]（既定は origin/main と HEAD。先に git fetch origin main）
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const DIR = 'migrations/';

export type Conflict = { number: string; added: string; onBase: string[] };

const numberOf = (name: string) => /^(\d{4})_/.exec(name)?.[1];

// added: PR が足したファイル名。base: 最新の main にあるファイル名（ディレクトリ名なし）。
export function findConflicts(added: string[], base: string[]): Conflict[] {
  const conflicts: Conflict[] = [];
  for (const name of added) {
    const n = numberOf(name);
    if (!n) continue;
    const onBase = base.filter((other) => other !== name && numberOf(other) === n).sort();
    if (onBase.length > 0) conflicts.push({ number: n, added: name, onBase });
  }
  return conflicts;
}

export function formatConflicts(conflicts: Conflict[], baseRef: string): string {
  return conflicts
    .map(
      (c) =>
        `${c.number}: この PR が足した ${c.added} と、${baseRef} の ${c.onBase.join(', ')} の番号が重なっている。` +
        `sync-base で ${baseRef} を取り込み、この PR のファイルの番号を取り直す（まだマージしていないので改名してよい）`,
    )
    .join('\n');
}

const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8' });
const names = (out: string) =>
  out
    .split('\n')
    .filter((line) => line.startsWith(DIR) && line.endsWith('.sql'))
    .map((line) => line.slice(DIR.length));

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const baseRef = process.argv[2] ?? 'origin/main';
  const headRef = process.argv[3] ?? 'HEAD';
  // 三点の diff は、head の枝が分かれた時点（merge-base）から head までに足されたファイルだけを出す。
  const added = names(git(['diff', '--name-only', '--diff-filter=A', `${baseRef}...${headRef}`, '--', DIR]));
  // 取り込み済みの main のファイルは、足した扱いにならない（merge-base 以降に main が足したものは入らない）。
  const onBase = names(git(['ls-tree', '-r', '--name-only', baseRef, '--', DIR]));
  const conflicts = findConflicts(added, onBase);
  if (conflicts.length > 0) {
    console.error(formatConflicts(conflicts, baseRef));
    process.exit(1);
  }
  console.log(`マイグレーションの番号は ${baseRef} と重ならない（足したファイル ${added.length} 件）`);
}
