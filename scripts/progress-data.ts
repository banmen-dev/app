// 開発ボードのデータを GitHub から作る（node scripts/progress-data.ts <出力のパス>）。
// GitHub を読む部分（readGitHub）と、JSON を組む部分（buildProgress。I/O を持たない）を分けてある。
// 読み方の根拠は docs/development.md の「スプリントとポイント」と「Issue の状態」、スキルの daily-scrum と sprint-pick。
//
// 出力: { asOf, sprint, issues, history }
//   asOf     作った日時（日本時間の ISO 8601、+09:00 付き）
//   sprint   今のスプリント。開いている記録（sprint-log）が無ければ null、2つ開いていれば番号の大きいほう
//            { n, log, from, to, goal, plan: [{ number, title, pt, outsider? }],
//              planned, plannedDone, added, addedDone, withdrawn, accepting, wip }
//            数はどれも { pt, count }。wip は作業中の数
//   issues   sprint-log を除く Issue（番号の昇順）。not_planned と duplicate で閉じたものは入れない
//            { number, title, outsider, level: epic | story | task, s: done | accept | review | wip | refining | todo,
//              parent, children, pt, sprint, areas, deps, waitingOn, prs, closeReason, milestone }
//            outsider は、作者の書き込み権限を確かめられなかった Issue の印。title は空で、本文も読まない。
//            計画の表（sprint.plan）の行も、その Issue なら title を空にして outsider を付ける
//            pt は pt: のラベルの数で、子を持つ Issue は null（合計は使う側が子から出す）。
//            sprint は sprint:<番号> の付いた最大の番号、areas は area: の後ろ、
//            deps は開いた Issue の前に要るものすべて、waitingOn はそのうち開いていて status:accepting の無いもの、
//            prs は開いた PR の番号、closeReason は閉じた Issue の state_reason
//   history  閉じた記録のうち、書き込み権限を確かめた作者の締めのコメントのあるもの（番号の昇順）
//            { n, log, planned: { pt, count }, velocity, accepted: [{ number, prs }] }
//            accepted は sprint:<n> と status:done が付いて completed で閉じた Issue で、prs はそのマージ済みの PR
// Issue と PR の本文は、計画の表と PR の参照を読むのに使うだけで、出力に入れない
// Issue の題と本文は、書き込み権限を API で確かめた作者と github-actions[bot] のものだけを読む。
// それ以外の作者（外の人、権限を確かめられなかった人、画面のフィードバックを立てる App の bot）の Issue は、
// 題と本文を読み込む前に空にして outsider の印を付ける（題にも指示を仕込めるため）
// 締めのコメントと PR は、書き込み権限を API で確かめた作者のものだけを読む（docs/development.md の「GitHub の書き込み権限」）。
// 外の人の PR は、ブランチ名も本文の Closes も、Issue の状態と prs に数えない
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import {
  cachedLookup,
  ghPermissionLookup,
  normalizeLogin,
  resolveWriteUsers,
  type PermissionLookup,
} from './github-write-permissions.ts';

export type State = 'done' | 'accept' | 'review' | 'wip' | 'refining' | 'todo';
export type Level = 'epic' | 'story' | 'task';
export type Count = { pt: number; count: number };
export type PlanRow = { number: number; title: string; pt: number; outsider?: true };

export type BoardIssue = {
  number: number;
  title: string;
  outsider: boolean;
  level: Level;
  s: State;
  parent: number | null;
  children: number[];
  pt: number | null;
  sprint: number | null;
  areas: string[];
  deps: number[];
  waitingOn: number[];
  prs: number[];
  closeReason: string | null;
  milestone: string | null;
};

export type SprintView = {
  n: number;
  log: number;
  from: string;
  to: string;
  goal: string | null;
  plan: PlanRow[];
  planned: Count;
  plannedDone: Count;
  added: Count;
  addedDone: Count;
  withdrawn: Count;
  accepting: Count;
  wip: Count;
};

export type HistoryEntry = {
  n: number;
  log: number;
  planned: Count;
  velocity: number;
  accepted: { number: number; prs: number[] }[];
};

export type Progress = { asOf: string; sprint: SprintView | null; issues: BoardIssue[]; history: HistoryEntry[] };

export type RawIssue = {
  number: number;
  title: string;
  state: 'open' | 'closed';
  stateReason: string | null;
  labels: string[];
  milestone: string | null;
  parent: number | null;
  body: string;
  // 作者の書き込み権限を確かめられなかった Issue。title と body は読み込まず空にしてある
  outsider?: true;
};
// author は PR の user.login、type は user.type。取れなければ null（許可しない側に倒す）
export type RawPull = { number: number; head: string; body: string; author: string | null; type: string | null };
export type RawBlocker = { number: number; state: 'open' | 'closed'; labels: string[] };
export type RawData = {
  issues: RawIssue[];
  openPulls: RawPull[];
  mergedPulls: RawPull[];
  // 開いた Issue の番号から前に要るものへ。blocked_by が 0 の Issue は引かないので、キーが無い
  blockers: Record<number, RawBlocker[]>;
  // 親の番号から、サブ Issue の並び（作る順）へ。サブ Issue を持つ親だけ引く
  subOrder: Record<number, number[]>;
  // 閉じた記録の Issue の番号から、書き込み権限を確かめた作者の締めのコメントの本文へ（trustedClosings）
  comments: Record<number, string[]>;
  // PR の作者のうち、書き込み権限を API で確かめた User の login（小文字）。ここに無い User の PR は数えない
  writeUsers: string[];
};

const SPRINT_LOG = 'sprint-log';
const ACCEPTING = 'status:accepting';
const DONE = 'status:done';
const IN_PROGRESS = 'status:in-progress';
const REFINING = 'status:refining';
const CLOSING_HEADING = '## 締め';
// 重複と対応しないものは作業ではないので、ボードから外す
const DROPPED_REASONS = new Set(['not_planned', 'duplicate']);
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

// 実行する環境のタイムゾーンに依らず日本時間で出すため、9 時間ずらした UTC の壁時計を切り出す
export function jstIso(now: Date): string {
  return `${new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 19)}+09:00`;
}

const isDropped = (issue: RawIssue): boolean =>
  issue.state === 'closed' && issue.stateReason !== null && DROPPED_REASONS.has(issue.stateReason);
// マージで閉じた Issue は受け入れを待つので、閉じただけでは済みにしない。受け入れで status:done に付け替えて済みになる。
// 付け替えの途中で status:accepting と同居する間は受け入れ待ちに数え、済みと二重に数えない
const isAccepted = (issue: RawIssue): boolean =>
  issue.state === 'closed' &&
  issue.stateReason === 'completed' &&
  issue.labels.includes(DONE) &&
  !issue.labels.includes(ACCEPTING);
// completed で閉じたのに済みの印も受け入れ待ちの印も無い Issue（done.yml の取りこぼし）。どの数にも入らないので警告に出す
const isUnlabeledDone = (issue: RawIssue): boolean =>
  issue.state === 'closed' &&
  issue.stateReason === 'completed' &&
  !issue.labels.includes(DONE) &&
  !issue.labels.includes(ACCEPTING);
// 受け入れ待ちは開閉を問わない。取り下げで閉じたものは、ラベルが残っていても受け入れを待たない
const isAwaiting = (issue: RawIssue): boolean => issue.labels.includes(ACCEPTING) && !isDropped(issue);

function pointsOf(labels: string[]): number | null {
  for (const label of labels) {
    const match = /^pt:(\d+)$/.exec(label);
    if (match) return Number(match[1]);
  }
  return null;
}

function sprintsOf(labels: string[]): number[] {
  return labels.flatMap((label) => {
    const match = /^sprint:(\d+)$/.exec(label);
    return match ? [Number(match[1])] : [];
  });
}

function levelOf(labels: string[]): Level {
  if (labels.includes('epic')) return 'epic';
  if (labels.includes('story')) return 'story';
  return 'task';
}

// Issue を指す PR は、ブランチ名の `<番号>-` の先頭か、本文の Refs、Closes、Fixes で引く
// （sprint-pick と同じ。クラウドのブランチ（claude/*）は番号を持たず、決まりの前の PR は Closes で指している）
export function pullTargets(pull: RawPull): number[] {
  const found = new Set<number>();
  const head = /^(\d+)-/.exec(pull.head);
  if (head) found.add(Number(head[1]));
  for (const match of pull.body.matchAll(/\b(?:closes|fixes|refs) #(\d+)/gi)) found.add(Number(match[1]));
  return [...found];
}

// github-actions[bot] は、login と type の Bot の両方が一致したときだけ許可する（ほかの bot は許可しない）
const isWorkflowBot = (pull: RawPull): boolean => pull.author === 'github-actions[bot]' && pull.type === 'Bot';

// 書き込み権限を確かめた作者の PR だけを残す。外した件数も返す（呼び出し側が警告にする。ブランチ名と本文は出さない）。
// 件数に数えるのは Issue を指す PR だけ（Issue と無関係な bot の PR などで、警告が毎回出て埋もれないため）
export function trustedPulls(pulls: RawPull[], writeUsers: readonly string[]): { kept: RawPull[]; rejected: number } {
  const writers = new Set(writeUsers);
  const kept: RawPull[] = [];
  let rejected = 0;
  for (const pull of pulls) {
    const login = normalizeLogin(pull.author);
    if (isWorkflowBot(pull) || (pull.type === 'User' && login !== undefined && writers.has(login))) kept.push(pull);
    else if (pullTargets(pull).length > 0) rejected += 1;
  }
  return { kept, rejected };
}

// PR の作者のうち、書き込み権限を確かめられた User の login。権限を引くのは Issue を指す PR の作者だけにする
// （閉じた PR は全期間を引くので、無関係な作者まで1人ずつ引くと遅くなる）
export async function pullWriters(pulls: readonly RawPull[], lookup: PermissionLookup): Promise<ReadonlySet<string>> {
  return resolveWriteUsers(
    pulls.filter((pull) => pullTargets(pull).length > 0).map((pull) => ({ login: pull.author, type: pull.type })),
    lookup,
  );
}

export function rejectedPullWarning(kind: '開いた' | 'マージ済みの', rejected: number): string | null {
  return rejected > 0
    ? `${kind} PR ${rejected} 件は、作者の書き込み権限を確認できないので、Issue の状態と prs に数えなかった`
    : null;
}

function pullsByIssue(pulls: RawPull[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const pull of pulls) {
    for (const target of pullTargets(pull)) out.set(target, [...(out.get(target) ?? []), pull.number]);
  }
  for (const [target, numbers] of out)
    out.set(
      target,
      numbers.toSorted((a, b) => a - b),
    );
  return out;
}

// 子は各 Issue の parent を親の側に集めて作り、並びは親のサブ Issue の並びに合わせる
function childrenByParent(work: RawIssue[], subOrder: Record<number, number[]>): Map<number, number[]> {
  const byParent = new Map<number, number[]>();
  for (const issue of work) {
    if (issue.parent !== null) byParent.set(issue.parent, [...(byParent.get(issue.parent) ?? []), issue.number]);
  }
  const out = new Map<number, number[]>();
  for (const [parent, found] of byParent) {
    const listed = (subOrder[parent] ?? []).filter((n) => found.includes(n));
    const rest = found.filter((n) => !listed.includes(n)).toSorted((a, b) => a - b);
    out.set(parent, [...listed, ...rest]);
  }
  return out;
}

// 子を持つストーリーとエピックが開いていて、子がすべて done か accept なら accept（子を持つ子にも同じ判定を当てる）。
// 子を持つタスクは通常の読み方にする。status:accepting の付いた子は閉じていても accept、
// ラベルの無い閉じた子は、除外される not_planned のものも done に数える
function stateReader(
  byNumber: Map<number, RawIssue>,
  children: Map<number, number[]>,
  openPrs: Map<number, number[]>,
): (number: number) => State {
  const memo = new Map<number, State>();
  const visiting = new Set<number>();
  const read = (number: number): State => {
    const hit = memo.get(number);
    if (hit) return hit;
    const issue = byNumber.get(number);
    // 親子の輪（GitHub は作らせない）で止まらないための保険
    if (!issue || visiting.has(number)) return 'todo';
    visiting.add(number);
    const kids = children.get(number) ?? [];
    let state: State;
    if (isAwaiting(issue)) state = 'accept';
    else if (issue.state === 'closed') state = 'done';
    else if (
      levelOf(issue.labels) !== 'task' &&
      kids.length > 0 &&
      kids.every((kid) => ['done', 'accept'].includes(read(kid)))
    )
      state = 'accept';
    else if (openPrs.has(number)) state = 'review';
    else if (issue.labels.includes(IN_PROGRESS)) state = 'wip';
    else if (issue.labels.includes(REFINING)) state = 'refining';
    else state = 'todo';
    visiting.delete(number);
    memo.set(number, state);
    return state;
  };
  return read;
}

function sections(body: string): Map<string, string> {
  const out = new Map<string, string>();
  let name: string | null = null;
  let lines: string[] = [];
  const flush = () => {
    if (name !== null) out.set(name, lines.join('\n').trim());
  };
  for (const line of body.replace(/\r\n?/g, '\n').split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      flush();
      name = heading[1] ?? '';
      lines = [];
    } else {
      lines.push(line);
    }
  }
  flush();
  return out;
}

export function parseSprintTitle(title: string): { n: number; from: string; to: string } {
  const match = /^スプリント\s*(\d+)\s*[（(]\s*(\d{4}-\d{2}-\d{2})\s*〜\s*(\d{4}-\d{2}-\d{2})\s*[）)]/.exec(title);
  if (!match) throw new Error(`記録の Issue の題を読めない: ${title}`);
  return { n: Number(match[1]), from: match[2] ?? '', to: match[3] ?? '' };
}

export type SprintLog = {
  n: number;
  from: string;
  to: string;
  goal: string | null;
  plan: PlanRow[];
};

// 記録の Issue の題（番号と期間）と本文（ゴール、期間、計画の表）を読む。計画の表は番号、題、ポイントの列を読み、番号の右の PR の列とポイントの後ろの列は読み捨てる
export function parseSprintLog(title: string, body: string): SprintLog {
  const head = parseSprintTitle(title);
  const parts = sections(body);
  const period = /(\d{4}-\d{2}-\d{2})\s*〜\s*(\d{4}-\d{2}-\d{2})/.exec(parts.get('期間') ?? '');
  const plan: PlanRow[] = [];
  for (const line of (parts.get('計画') ?? '').split('\n')) {
    // 列は 番号、PR、題、ポイントの順。題の `|` は `\|` で書かれるので、`\` の付かない `|` で区切って列で読む。
    // ポイントは題の後ろで最初の数字だけの列とし、`\` を付け忘れた題の `|` があっても行を落とさない。
    // PR の列と、ポイントより後ろの列は人が自由に書くため、中身を問わず読み捨てる
    const [lead, numberCell, , ...rest] = line.trim().split(/(?<!\\)\|/);
    const rowNumber = /^\s*#(\d+)\s*$/.exec(numberCell ?? '');
    const pointAt = rest.findIndex((cell, i) => i > 0 && /^\s*\d+\s*$/.test(cell));
    if (lead !== '' || !rowNumber || pointAt === -1) continue;
    const number = Number(rowNumber[1]);
    // 同じ番号の行が2つあっても二重に数えないよう、最初の行だけ取る
    if (plan.some((existing) => existing.number === number)) continue;
    plan.push({
      number,
      title: rest.slice(0, pointAt).join('|').trim().replace(/\\\|/g, '|'),
      pt: Number(rest[pointAt]),
    });
  }
  return {
    n: head.n,
    from: period?.[1] ?? head.from,
    to: period?.[2] ?? head.to,
    goal: parts.get('ゴール') || null,
    plan,
  };
}

// 締めのコメントの表の「計画」の行（ポイント、件数）と `ベロシティ:` の行を読む。読めなければ null
export function parseClosing(comment: string): { planned: Count; velocity: number } | null {
  const text = comment.replace(/\r\n?/g, '\n');
  const planned = /^\|\s*計画\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|/m.exec(text);
  const velocity = /^ベロシティ\s*[:：]\s*(\d+)/m.exec(text);
  if (!planned || !velocity) return null;
  return { planned: { pt: Number(planned[1]), count: Number(planned[2]) }, velocity: Number(velocity[1]) };
}

const tally = (points: number[]): Count => ({ pt: points.reduce((sum, pt) => sum + pt, 0), count: points.length });

type SprintInput = {
  log: RawIssue;
  work: RawIssue[];
  pointsOfIssue: (issue: RawIssue) => number | null;
  openPrs: Map<number, number[]>;
};

function buildSprint({ log, work, pointsOfIssue, openPrs }: SprintInput): SprintView {
  const parsed = parseSprintLog(log.title, log.body);
  const label = `sprint:${parsed.n}`;
  const byNumber = new Map(work.map((issue) => [issue.number, issue]));
  const planned = new Map(parsed.plan.map((row) => [row.number, row]));
  // 計画の一覧にある Issue のポイントは記録の値、ほかは pt: のラベルの数
  const pointsFor = (issue: RawIssue): number => planned.get(issue.number)?.pt ?? pointsOfIssue(issue) ?? 0;
  const labeled = work.filter((issue) => issue.labels.includes(label));

  const rows = parsed.plan.map((row) => ({ row, issue: byNumber.get(row.number) }));
  // ラベルを外してバックログに戻したものと、not_planned で閉じたもの。受け入れで済みになったものは、sprint のラベルが無くても済み
  const withdrawn = rows.filter(
    ({ issue }) => !issue || isDropped(issue) || (!isAccepted(issue) && !issue.labels.includes(label)),
  );
  // 途中で足した分は、docs/development.md の定義どおり、計画に無い sprint:<番号> 付きすべて（not_planned で閉じたものも含む）
  const added = labeled.filter((issue) => !planned.has(issue.number));

  return {
    n: parsed.n,
    log: log.number,
    from: parsed.from,
    to: parsed.to,
    goal: parsed.goal,
    // 外の人の Issue の行は、記録の表に写った題も出さない
    plan: parsed.plan.map((row) => (byNumber.get(row.number)?.outsider ? { ...row, title: '', outsider: true } : row)),
    planned: tally(parsed.plan.map((row) => row.pt)),
    plannedDone: tally(rows.filter(({ issue }) => issue && isAccepted(issue)).map(({ row }) => row.pt)),
    added: tally(added.map(pointsFor)),
    addedDone: tally(added.filter(isAccepted).map(pointsFor)),
    withdrawn: tally(withdrawn.map(({ row }) => row.pt)),
    accepting: tally(labeled.filter(isAwaiting).map(pointsFor)),
    // スプリントの外も含む
    wip: tally(
      work
        .filter(
          (issue) =>
            issue.state === 'open' &&
            !issue.labels.includes(ACCEPTING) &&
            (issue.labels.includes(IN_PROGRESS) || openPrs.has(issue.number)),
        )
        .map(pointsFor),
    ),
  };
}

function buildHistory(
  logs: RawIssue[],
  work: RawIssue[],
  mergedPrs: Map<number, number[]>,
  comments: Record<number, string[]>,
): { history: HistoryEntry[]; warnings: string[] } {
  const out: HistoryEntry[] = [];
  const warnings: string[] = [];
  for (const log of logs.filter((issue) => issue.state === 'closed')) {
    // 締めのコメントの無い記録は飛ばす
    const closing = (comments[log.number] ?? []).filter((body) => body.startsWith(CLOSING_HEADING)).at(-1);
    if (closing === undefined) continue;
    // 読めない記録1つで全体を止めないよう、飛ばして知らせる
    let n: number;
    try {
      n = parseSprintTitle(log.title).n;
    } catch {
      warnings.push(`記録 #${log.number} の題を読めないので、履歴から飛ばした`);
      continue;
    }
    const parsed = parseClosing(closing);
    if (!parsed) {
      warnings.push(`記録 #${log.number} の締めのコメントの「計画」の行かベロシティを読めないので、履歴から飛ばした`);
      continue;
    }
    const label = `sprint:${n}`;
    out.push({
      n,
      log: log.number,
      ...parsed,
      accepted: work
        .filter((issue) => isAccepted(issue) && issue.labels.includes(label))
        .toSorted((a, b) => a.number - b.number)
        .map((issue) => ({ number: issue.number, prs: mergedPrs.get(issue.number) ?? [] })),
    });
  }
  return { history: out.toSorted((a, b) => a.n - b.n), warnings };
}

// warnings は JSON に書かず、呼び出し側が stderr に出す（組む部分に I/O を持たせないため）
export type Built = Progress & { warnings: string[] };

export function buildProgress(raw: RawData, now: Date): Built {
  const allLogs = raw.issues.filter((issue) => issue.labels.includes(SPRINT_LOG));
  // 作者の書き込み権限を確かめられない記録は、題も本文も空なので読めない。題が壊れたものと分けて飛ばし、理由を警告に出す
  const logs = allLogs.filter((issue) => issue.outsider !== true);
  const unreadableLogs = allLogs.filter((issue) => issue.outsider === true);
  const work = raw.issues.filter((issue) => !issue.labels.includes(SPRINT_LOG));
  const byNumber = new Map(work.map((issue) => [issue.number, issue]));
  const open = trustedPulls(raw.openPulls, raw.writeUsers);
  const merged = trustedPulls(raw.mergedPulls, raw.writeUsers);
  const openPrs = pullsByIssue(open.kept);
  const mergedPrs = pullsByIssue(merged.kept);
  const children = childrenByParent(work, raw.subOrder);
  const stateOf = stateReader(byNumber, children, openPrs);
  // 子を持つ Issue のポイントは子の合計なので、自分のラベルは数えない
  const pointsOfIssue = (issue: RawIssue): number | null =>
    children.has(issue.number) ? null : pointsOf(issue.labels);

  const issues = work
    .filter((issue) => !isDropped(issue))
    .toSorted((a, b) => a.number - b.number)
    .map((issue): BoardIssue => {
      const isOpen = issue.state === 'open';
      const blockers = isOpen ? (raw.blockers[issue.number] ?? []) : [];
      return {
        number: issue.number,
        title: issue.title,
        outsider: issue.outsider === true,
        level: levelOf(issue.labels),
        s: stateOf(issue.number),
        parent: issue.parent,
        children: (children.get(issue.number) ?? []).filter((kid) => !isDropped(byNumber.get(kid) as RawIssue)),
        pt: pointsOfIssue(issue),
        sprint: sprintsOf(issue.labels).reduce<number | null>((max, n) => (max === null || n > max ? n : max), null),
        areas: issue.labels.filter((l) => l.startsWith('area:')).map((l) => l.slice('area:'.length)),
        deps: blockers.map((b) => b.number).toSorted((a, b) => a - b),
        // 前に要るものが受け入れ待ちの間は待ちに数えない（実装を止めず、動作の確認を受け入れでまとめて行うため）
        waitingOn: blockers
          .filter((b) => b.state === 'open' && !b.labels.includes(ACCEPTING))
          .map((b) => b.number)
          .toSorted((a, b) => a - b),
        prs: openPrs.get(issue.number) ?? [],
        closeReason: isOpen ? null : issue.stateReason,
        milestone: issue.milestone,
      };
    });

  const { history, warnings } = buildHistory(logs, work, mergedPrs, raw.comments);
  for (const log of unreadableLogs)
    warnings.push(`記録 #${log.number} は、作者の書き込み権限を確認できないので読まなかった（題を読めないのではない）`);
  const outsiders = raw.issues.filter((issue) => issue.outsider === true).length;
  if (outsiders > 0)
    warnings.push(`外の人の Issue ${outsiders} 件は、作者の書き込み権限を確認できないので、題と本文を読まなかった`);
  for (const warning of [
    rejectedPullWarning('開いた', open.rejected),
    rejectedPullWarning('マージ済みの', merged.rejected),
  ])
    if (warning) warnings.push(warning);
  const unlabeled = work
    .filter(isUnlabeledDone)
    .map((issue) => issue.number)
    .toSorted((a, b) => a - b);
  if (unlabeled.length > 0)
    warnings.push(
      `completed で閉じて status:done も status:accepting も無い Issue ${unlabeled.length} 件は、済みに数えなかった（${unlabeled
        .slice(0, 10)
        .map((n) => `#${n}`)
        .join('、')}${unlabeled.length > 10 ? ' ほか' : ''}）。済みなら status:done を付ける`,
    );

  // 今のスプリントは開いている記録。2つ開いていれば番号の大きいほう。題を読めない記録は飛ばし、どれも読めなければ止まる
  const openLogs = logs.filter((issue) => issue.state === 'open');
  // 開いた記録が、作者を確かめられなかったものしか無いときは、「スプリントが無い」と取り違えないよう止まる
  const unreadableOpen = unreadableLogs.filter((issue) => issue.state === 'open');
  if (openLogs.length === 0 && unreadableOpen.length > 0)
    throw new Error(
      `開いた記録 ${unreadableOpen.map((issue) => `#${issue.number}`).join('、')} の作者の書き込み権限を確認できないので、スプリントを読めない`,
    );
  const readable = openLogs.flatMap((log) => {
    try {
      return [{ log, n: parseSprintTitle(log.title).n }];
    } catch (error) {
      if (openLogs.length === 1) throw error;
      warnings.push(`開いた記録 #${log.number} の題を読めないので飛ばした`);
      return [];
    }
  });
  if (openLogs.length > 0 && readable.length === 0) throw new Error('開いた記録の題をどれも読めない');
  const current = readable.toSorted((a, b) => b.n - a.n)[0];
  const sprint = current ? buildSprint({ log: current.log, work, pointsOfIssue, openPrs }) : null;
  // 表の形が崩れると、計画が空になってスプリントの Issue がすべて途中で足した分に見えるため、黙らずに知らせる
  if (sprint && sprint.plan.length === 0) warnings.push(`記録 #${sprint.log} の計画の表を1行も読めない`);
  return { asOf: jstIso(now), sprint, issues, history, warnings };
}

export type ApiIssue = {
  number: number;
  title: string;
  state: 'open' | 'closed';
  state_reason: string | null;
  labels: { name: string }[];
  milestone: { title: string } | null;
  parent_issue_url?: string | null;
  body: string | null;
  user?: { login?: string | null; type?: string | null } | null;
  pull_request?: unknown;
  issue_dependencies_summary?: { blocked_by: number; total_blocked_by: number };
  sub_issues_summary?: { total: number };
};
type ApiPull = {
  number: number;
  head: { ref: string };
  body: string | null;
  merged_at: string | null;
  user?: { login?: string | null; type?: string | null } | null;
};
type ApiBlocker = { number: number; state: 'open' | 'closed'; labels: { name: string }[] };
export type ApiComment = { body: string | null; user?: { login?: string | null; type?: string | null } | null };

// gh の出力は大きくなりうる
const MAX_BUFFER = 512 * 1024 * 1024;

// シェルを通さず、パイプもせずに gh を1回ずつ呼ぶ
function gh(args: string[]): string {
  return execFileSync('gh', ['api', ...args], {
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
}

// --slurp で、ページごとの配列を1つの JSON に束ねて読む
function ghPages<T>(path: string): T[] {
  return (JSON.parse(gh([path, '--paginate', '--slurp'])) as T[][]).flat();
}

// Issue の一覧には PR も混ざる
export const withoutPulls = (issues: ApiIssue[]): ApiIssue[] => issues.filter((issue) => !issue.pull_request);

// Issue ごとに追加で引くもの。前に要るものは、閉じたものも deps に残すため total_blocked_by（閉じたものも数える）で決める
// （blocked_by は開いたものだけの数なので、前提がすべて閉じた Issue の deps が欠ける）
export function lookupsFor(issue: ApiIssue): { comments: boolean; blockers: boolean; subIssues: boolean } {
  if (issue.labels.some((label) => label.name === SPRINT_LOG)) {
    return { comments: issue.state === 'closed', blockers: false, subIssues: false };
  }
  return {
    comments: false,
    blockers: issue.state === 'open' && (issue.issue_dependencies_summary?.total_blocked_by ?? 0) > 0,
    subIssues: (issue.sub_issues_summary?.total ?? 0) > 0,
  };
}

// 題と本文を読んでよい作者か。書き込み権限を確かめた User（writeUsers は小文字の login）と、
// login と type の Bot の両方が一致した github-actions[bot] だけ。ほかの bot、権限を確かめられない人は許可しない
export function isTrustedAuthor(user: ApiIssue['user'], writeUsers: ReadonlySet<string>): boolean {
  if (user?.login === 'github-actions[bot]') return user.type === 'Bot';
  const login = normalizeLogin(user?.login);
  return user?.type === 'User' && login !== undefined && writeUsers.has(login);
}

// 作者を許可できない Issue は、題と本文をここで空にして outsider の印を付ける。
// writeUsers を渡さなければ、全員を許可しない側に倒す
export function toRawIssue(issue: ApiIssue, writeUsers: ReadonlySet<string> = new Set()): RawIssue {
  const trusted = isTrustedAuthor(issue.user, writeUsers);
  return {
    number: issue.number,
    title: trusted ? issue.title : '',
    state: issue.state,
    stateReason: issue.state_reason,
    labels: issue.labels.map((label) => label.name),
    milestone: issue.milestone?.title ?? null,
    parent: issue.parent_issue_url ? Number(issue.parent_issue_url.split('/').at(-1)) : null,
    body: trusted ? (issue.body ?? '') : '',
    ...(trusted ? {} : { outsider: true as const }),
  };
}

export const toRawPull = (pull: ApiPull): RawPull => ({
  number: pull.number,
  head: pull.head.ref,
  body: pull.body ?? '',
  author: pull.user?.login ?? null,
  type: pull.user?.type ?? null,
});

// 締めのコメントのうち、書き込み権限を確かめた作者のものの本文（bodies）と、読まなかった締めの数（rejected）を返す。
// 締めでないコメントは、作者を確かめずに本文を運ばないよう、ここで捨てる
export async function trustedClosings(
  comments: ApiComment[],
  lookup: PermissionLookup,
): Promise<{ bodies: string[]; rejected: number }> {
  const closings = comments.filter((comment) => (comment.body ?? '').startsWith(CLOSING_HEADING));
  if (closings.length === 0) return { bodies: [], rejected: 0 };
  const writers = await resolveWriteUsers(
    closings.map((comment) => ({ login: comment.user?.login, type: comment.user?.type })),
    lookup,
  );
  const bodies = closings
    .filter((comment) => {
      const login = normalizeLogin(comment.user?.login);
      return comment.user?.type === 'User' && login !== undefined && writers.has(login);
    })
    .map((comment) => comment.body ?? '');
  return { bodies, rejected: closings.length - bodies.length };
}

// 読まなかった締めの警告。API の失敗と、権限が無いと分かった作者と、Bot や不正な login とを分けず、
// 原因を断定しない。本文は出さない
export function rejectedClosingWarning(log: number, rejected: number): string | null {
  return rejected > 0
    ? `記録 #${log} の締めのコメント ${rejected} 件は、作者の書き込み権限を確認できた締めではないので読まなかった`
    : null;
}

export async function readGitHub(
  lookup: PermissionLookup = ghPermissionLookup('{owner}/{repo}'),
): Promise<{ raw: RawData; warnings: string[] }> {
  const permission = cachedLookup(lookup);
  const warnings: string[] = [];
  const apiIssues = withoutPulls(ghPages<ApiIssue>('repos/{owner}/{repo}/issues?state=all&per_page=100'));
  // Issue の作者も、締めのコメントや PR と同じ確かめ（キャッシュ込み）で書き込み権限を確かめる。
  // 題と本文は、この判定を通った作者のものだけを RawIssue に入れる
  const issueWriters = await resolveWriteUsers(
    apiIssues.map((issue) => issue.user ?? {}),
    permission,
  );
  const issues = apiIssues.map((issue) => toRawIssue(issue, issueWriters));
  const openPulls = ghPages<ApiPull>('repos/{owner}/{repo}/pulls?state=open&per_page=100').map(toRawPull);
  const mergedPulls = ghPages<ApiPull>('repos/{owner}/{repo}/pulls?state=closed&per_page=100')
    .filter((pull) => pull.merged_at)
    .map(toRawPull);

  const blockers: RawData['blockers'] = {};
  const subOrder: RawData['subOrder'] = {};
  const comments: RawData['comments'] = {};
  for (const issue of apiIssues) {
    const lookups = lookupsFor(issue);
    if (lookups.comments) {
      const { bodies, rejected } = await trustedClosings(
        ghPages<ApiComment>(`repos/{owner}/{repo}/issues/${issue.number}/comments?per_page=100`),
        permission,
      );
      comments[issue.number] = bodies;
      const warning = rejectedClosingWarning(issue.number, rejected);
      if (warning) warnings.push(warning);
    }
    if (lookups.blockers) {
      blockers[issue.number] = ghPages<ApiBlocker>(
        `repos/{owner}/{repo}/issues/${issue.number}/dependencies/blocked_by?per_page=100`,
      ).map((b) => ({ number: b.number, state: b.state, labels: b.labels.map((label) => label.name) }));
    }
    if (lookups.subIssues) {
      subOrder[issue.number] = ghPages<{ number: number }>(
        `repos/{owner}/{repo}/issues/${issue.number}/sub_issues?per_page=100`,
      ).map((sub) => sub.number);
    }
  }
  // PR の作者も、締めのコメントと同じ確かめ（キャッシュ込み）で書き込み権限を確かめる
  const writers = await pullWriters([...openPulls, ...mergedPulls], permission);
  return {
    raw: { issues, openPulls, mergedPulls, blockers, subOrder, comments, writeUsers: [...writers] },
    warnings,
  };
}

// import されたとき（テスト）に gh を呼ばないよう、直に動かしたときだけ動く
if (import.meta.main) {
  const out = process.argv[2];
  if (!out) {
    console.error('使い方: node scripts/progress-data.ts <出力のパス>');
    process.exit(1);
  }
  const read = await readGitHub();
  const { warnings, ...progress } = buildProgress(read.raw, new Date());
  for (const warning of [...read.warnings, ...warnings]) console.error(`警告: ${warning}`);
  writeFileSync(out, `${JSON.stringify(progress, null, 2)}\n`);
  console.log(`${out} に書いた（Issue ${progress.issues.length} 件、スプリント ${progress.sprint?.n ?? 'なし'}）`);
}
