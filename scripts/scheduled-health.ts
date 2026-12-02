// main で動く e2e-daily の結果を、マージ判定とは独立した Issue で追う。
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import type { Api, Job, Run } from './main-health.ts';

const LABEL = 'scheduled-check-failed';
const ISSUE_MARKER = '<!-- scheduled-health:v1 -->';
const RUNS = '/actions/workflows/e2e-daily.yml/runs?branch=main';
// GitHub の本文上限 65,536 文字から実行情報と対応手順の分を残す。
const DETAILS_BUDGET = 55_000;
const OMITTED_TESTS = '  - 残りのテスト名はジョブのログを確認してください。';
const RUN_MARKER = /^<!-- scheduled-health:run=(\d+):attempt=(\d+) -->$/gm;
type Author = { login: string; type: string };
type Comment = { body: string | null; user: Author | null };
type Issue = Comment & { number: number; state: 'open' | 'closed'; pull_request?: unknown };
type DailyJob = Job & { id: number };
type Trigger = { id: number; attempt: number };

function fromActions({ user }: Comment): boolean {
  return user?.login === 'github-actions[bot]' && user.type === 'Bot';
}

async function pages<T>(readPage: (query: string) => Promise<T[]>): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page++) {
    const items = await readPage(`per_page=100&page=${page}`);
    all.push(...items);
    if (items.length < 100) return all;
  }
}

export function failedTests(log: string): string[] {
  const tests = new Set<string>();
  let remaining = 0;
  for (const raw of stripVTControlCharacters(log).split('\n')) {
    const line = raw.replace(/^\d{4}-\d\d-\d\dT\S+ /, '').trimEnd();
    // Playwright の集計から読む。実行中の進捗行や再試行・期待された失敗は拾わない。
    const summary = /^ {2}(\d+) (?:failed|interrupted)$/.exec(line);
    if (summary) {
      remaining = Number(summary[1]);
      continue;
    }
    const title = /^ {4}(\[[^\]]+\] › e2e\/.+?:\d+:\d+ › .+)$/.exec(line);
    if (!title || remaining === 0) {
      remaining = 0;
      continue;
    }
    tests.add(title[1]!.replace(/\s+─+$/, ''));
    remaining--;
  }
  return [...tests];
}

function code(value: string): string {
  const clean = stripVTControlCharacters(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
  const fence = '`'.repeat(1 + Math.max(0, ...(clean.match(/`+/g) ?? []).map((run) => run.length)));
  return `${fence} ${clean} ${fence}`;
}

async function failureDetails(api: Api, readLog: (id: number) => Promise<string>, run: Run): Promise<string> {
  const jobs = await pages(async (query) => {
    const path = `/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?${query}`;
    return (await api<{ jobs: DailyJob[] }>(path)).jobs;
  });
  const failed = jobs.filter((job) => !['success', 'skipped'].includes(job.conclusion ?? ''));
  if (!failed.length) return '失敗したジョブの記録がありません。実行のログを確認してください。';

  const details = await Promise.all(
    failed.map(async (job) => {
      const heading = `- ${code(job.name)}: ${code(job.conclusion ?? '未完了')}（${job.html_url}）`;
      try {
        // 一時エラーや署名付き URL の期限切れに備え、同じ API からログを取り直す。
        const output = await readLog(job.id).catch(async () => {
          await delay(500);
          return readLog(job.id);
        });
        const tests = failedTests(output);
        return {
          heading,
          lines: tests.map((test) => `  - ${code(test)}`),
          note: tests.length ? '' : '  - ログに失敗したテスト名の記録がありません。',
        };
      } catch {
        return { heading, lines: [], note: '  - ジョブのログを取得できませんでした。' };
      }
    }),
  );

  // GitHub の本文の長さ制限を超えても、すべてのジョブとリンクは載せる。
  let budget =
    DETAILS_BUDGET -
    details.reduce((length, { heading, note }) => length + heading.length + (note || OMITTED_TESTS).length + 2, 0);
  return details
    .map(({ heading, lines, note }) => {
      if (note) return `${heading}\n${note}`;
      const result = [heading];
      for (const line of lines) {
        if (line.length + 1 > budget) {
          result.push(OMITTED_TESTS);
          break;
        }
        budget -= line.length + 1;
        result.push(line);
      }
      return result.join('\n');
    })
    .join('\n');
}

function runMarker(run: Pick<Run, 'id' | 'run_attempt'>): string {
  return `<!-- scheduled-health:run=${run.id}:attempt=${run.run_attempt} -->`;
}

async function latestIssue(api: Api): Promise<Issue | undefined> {
  for (let page = 1; ; page++) {
    const issues = await api<Issue[]>(
      `/issues?state=all&labels=${LABEL}&sort=created&direction=desc&per_page=100&page=${page}`,
    );
    const issue = issues.find((item) => !item.pull_request && fromActions(item) && item.body?.includes(ISSUE_MARKER));
    if (issue || issues.length < 100) return issue;
  }
}

async function incidentRuns(
  api: Api,
  recordedRuns: ReadonlyMap<number, Set<number>> | undefined,
  triggeredRunId: number | undefined,
): Promise<Run[]> {
  const runs: Run[] = [];
  for (let page = 1; ; page++) {
    const { workflow_runs: batch } = await api<{ workflow_runs: Run[] }>(`${RUNS}&per_page=100&page=${page}`);
    for (const run of batch) {
      if (run.head_branch !== 'main' || !['schedule', 'workflow_dispatch'].includes(run.event)) continue;
      runs.push(run);
      // 最新の記録も含める。同じ run の再試行と、コメントを付けた後に失敗したクローズを拾い直せる。
      if (recordedRuns?.has(run.id) || triggeredRunId === run.id || (!recordedRuns?.size && !triggeredRunId)) {
        return runs.reverse();
      }
    }
    if (batch.length < 100) {
      // 保持期間などで起点が消えたときは、過去の結果をすべて通知し直さない。
      return runs.slice(0, 1);
    }
  }
}

export async function reconcile(
  api: Api,
  readLog: (id: number) => Promise<string>,
  log: (message: string) => void = console.log,
  trigger?: Trigger,
): Promise<void> {
  const previous = await latestIssue(api);
  const comments = previous
    ? await pages((query) => api<Comment[]>(`/issues/${previous.number}/comments?${query}`))
    : [];
  const records = [previous?.body ?? '', ...comments.filter(fromActions).map((comment) => comment.body ?? '')];
  const recordedRuns = new Map<number, Set<number>>();
  for (const record of records) {
    for (const [, id, attempt] of record.matchAll(RUN_MARKER)) {
      const attempts = recordedRuns.get(Number(id)) ?? new Set<number>();
      attempts.add(Number(attempt));
      recordedRuns.set(Number(id), attempts);
    }
  }
  let issue = previous?.state === 'open' ? previous : undefined;
  // 障害中は最後の記録から補う。復旧済みの記録より古いイベントは重複起票しない。
  const runs = await incidentRuns(
    api,
    issue || trigger ? recordedRuns : undefined,
    issue && recordedRuns.size ? undefined : trigger?.id,
  );
  if (trigger) {
    const index = runs.findIndex((run) => run.id === trigger.id && run.run_attempt > trigger.attempt);
    if (index >= 0 && !recordedRuns.get(trigger.id)?.has(trigger.attempt)) {
      const attempt = await api<Run>(`/actions/runs/${trigger.id}/attempts/${trigger.attempt}`);
      // 完了イベントの後に同じ run が再試行されたときも、先に失敗した試行を記録する。
      if (attempt.status === 'completed' && attempt.conclusion && attempt.conclusion !== 'success') {
        runs.splice(index, 0, attempt);
      }
    }
  }
  if (!runs.length) {
    log('main の e2e-daily は未実行です。');
    return;
  }

  for (const run of runs) {
    // 最新実行の再試行中も、その前の成功を新しい復旧として扱わない。
    if (run.status !== 'completed' || !run.conclusion) break;
    const marker = runMarker(run);
    const recorded = recordedRuns.get(run.id)?.has(run.run_attempt);
    const summary = `${marker}\nコミット: ${run.head_sha}\n実行: ${run.html_url}（試行 ${run.run_attempt}、${run.conclusion}）`;
    if (run.conclusion === 'success') {
      if (!issue) continue;
      const current = await api<Run>(`/actions/runs/${run.id}`);
      if (
        current.run_attempt !== run.run_attempt ||
        current.status !== 'completed' ||
        current.conclusion !== 'success'
      ) {
        log('確認中に e2e-daily の成功結果が変わりました。次の監視で確認します。');
        return;
      }
      if (!recorded) {
        await api(`/issues/${issue.number}/comments`, 'POST', {
          body: `main の e2e-daily が成功しました。\n\n${summary}`,
        });
      }
      await api(`/issues/${issue.number}`, 'PATCH', { state: 'closed', state_reason: 'completed' });
      issue = undefined;
      continue;
    }

    if (recorded) continue;
    const details = await failureDetails(api, readLog, run);
    const body = `main の e2e-daily の正常を確認できません。\n\n${summary}\n\n${details}\n\n対応手順: docs/development.md の「定期 E2E の失敗通知と復旧」を参照。`;
    if (issue) {
      await api(`/issues/${issue.number}/comments`, 'POST', { body });
    } else {
      const labels = await pages((query) => api<{ name: string }[]>(`/labels?${query}`));
      if (!labels.some(({ name }) => name === LABEL)) {
        await api('/labels', 'POST', { name: LABEL, color: 'fbca04', description: '定期 E2E の検査に失敗' });
      }
      issue = await api<Issue>('/issues', 'POST', {
        title: '[定期 E2E] 検査の失敗を調べる',
        labels: [LABEL, 'bug'],
        body: `${ISSUE_MARKER}\n${body}`,
      });
    }
  }
}

if (import.meta.main) {
  const repo = process.env.REPO;
  const token = process.env.GH_TOKEN;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) throw new Error('REPO と GH_TOKEN が必要です');

  const request = async (path: string, method = 'GET', body?: unknown): Promise<Response> => {
    const response = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`GitHub API ${method} ${path}: ${response.status}`);
    return response;
  };
  const api: Api = async <T>(path: string, method?: string, body?: unknown): Promise<T> => {
    const response = await request(path, method, body);
    return (response.status === 204 ? undefined : await response.json()) as T;
  };
  const readLog = async (id: number) => (await request(`/actions/jobs/${id}/logs`)).text();
  const id = Number(process.env.DAILY_RUN_ID);
  const attempt = Number(process.env.DAILY_RUN_ATTEMPT);
  const trigger =
    Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(attempt) && attempt > 0 ? { id, attempt } : undefined;
  await reconcile(api, readLog, console.log, trigger);
}
