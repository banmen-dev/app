// PR が足したマイグレーションの番号が、最新の main にある別のファイルの番号と重なっていないかを確かめる。
// 番号が重なる検査は scripts/migration-numbers.test.ts が受け持つが、あれは PR の head の中だけを見る。
// 2つの PR が別々に同じ番号を取ると、どちらの head の CI も通るので、2つ目を main へ取り込まずにマージすると
// 重なりが main に入ってから分かる（#1681 と #1682 の 0049、#1708）。マージの直前にこのスクリプトを走らせる。
// この PR の中で同じ番号を2つ足した場合は、あちらのテストが CI で落とす。ここは main との重なりだけを見る。
// 使い方: node scripts/migration-conflict.ts [<base> [<head>]]（既定は origin/main と HEAD。先に git fetch origin main）
// 終了コード: 0 は重ならない、1 は重なった、2 は git が失敗して確かめられなかった（どちらもマージしない）。
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DIR = 'migrations/';

export type Conflict = { number: string; added: string; onBase: string[] };

const numberOf = (name: string) => /^(\d{4})_/.exec(name)?.[1];

// added: PR が足したファイル名。base: 最新の main にあるファイル名（ディレクトリ名なし）。
// 同名のファイルは重なりに数えない。同名で内容が違えば add/add の衝突になり、sync-base が取り込みで止めるため。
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

// カレントがリポジトリの直下でなくても同じ場所を見る（cwd 相対だと scripts/migrations/ を見て、何も見つけずに成功する）
// 1回の実行で1度だけ引く
let topDir: string | undefined;
const top = () => (topDir ??= execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim());
const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8', cwd: top() });
const names = (out: string) =>
  out
    .split('\0')
    .filter((line) => line.startsWith(DIR))
    .map((line) => line.slice(DIR.length))
    .filter((name) => name.endsWith('.sql'));

// 形に当たらない名前は、番号を読めず重なりを見逃すので、黙って飛ばさず確かめられなかったことにする
function checkNames(list: string[]) {
  const bad = list.filter((name) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(name));
  if (bad.length > 0) throw new Error(`<4桁の番号>_<名前>.sql の形でない: ${bad.join(', ')}`);
}

const isMain = (() => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1] ?? '')).href;
  } catch {
    return false;
  }
})();

if (isMain) {
  const baseRef = process.argv[2] ?? 'origin/main';
  const headRef = process.argv[3] ?? 'HEAD';
  let added: string[];
  let onBase: string[];
  try {
    // 三点の diff は、head の枝が分かれた時点（merge-base）から head までに足されたファイルだけを出す。
    added = names(
      git(['diff', '-z', '--name-only', '--no-renames', '--diff-filter=A', `${baseRef}...${headRef}`, '--', DIR]),
    );
    // main の側は、最新の全ファイルを見る（merge-base 以降に main が足したものも入る）。
    // ただし、この PR が消したファイルは、マージすると無くなるので数えない（人が決めた Issue でまとめ直したとき専用。#1931）。
    // ベータが始まって既にあるファイルの書き換えを落とす検査を入れるときに、この扱いも見直す。
    // merge-base 以降に main が足したファイルは、この PR の三点の diff に消したものとして出ないので残る。
    const deleted = new Set(
      names(
        git(['diff', '-z', '--name-only', '--no-renames', '--diff-filter=D', `${baseRef}...${headRef}`, '--', DIR]),
      ),
    );
    onBase = names(git(['ls-tree', '-r', '-z', '--name-only', baseRef, '--', DIR])).filter(
      (name) => !deleted.has(name),
    );
    checkNames([...added, ...onBase]);
  } catch (e) {
    // 重なり（終了コード 1）と区別する。確かめられなかったときは、マージしない。
    console.error(`確かめられなかったので、マージしない: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
    process.exit(2);
  }
  const conflicts = findConflicts(added, onBase);
  if (conflicts.length > 0) {
    console.error(formatConflicts(conflicts, baseRef));
    process.exit(1);
  }
  console.log(`マイグレーションの番号は ${baseRef} と重ならない（足したファイル ${added.length} 件）`);
}
