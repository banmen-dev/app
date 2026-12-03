import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const screens = ['today', 'gantt', 'my-gantt', 'backlog', 'backlog-search', 'board', 'records'] as const;
export type ScreenReviewScreen = (typeof screens)[number];

type ScreenReviewOptions = {
  screen: ScreenReviewScreen;
  state: 'list' | 'footer';
  round: string;
  exclusions: string | undefined;
};

export function screenReviewOptions(args: string[]): ScreenReviewOptions {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: { round: { type: 'string', default: '1' }, exclusions: { type: 'string' } },
  });
  const [screenArg, state = 'list', ...extra] = positionals;
  const screen = screens.find((candidate) => candidate === screenArg);
  if (screen === undefined || extra.length > 0 || (state !== 'list' && !(screen === 'gantt' && state === 'footer')))
    throw new Error(
      '使い方: pnpm screen-review <today|gantt|my-gantt|backlog|backlog-search|board|records> [list|footer（gantt のみ）] [--round <1–3>] [--exclusions <ファイル>]',
    );
  if (!/^[123]$/.test(values.round)) throw new Error('--round は 1、2、3 のいずれかを指定してください');
  return { screen, state, round: values.round, exclusions: values.exclusions };
}

// 直近の水曜10時（日本時間）。平日の区分を揃えつつ、実時刻で認証する seed のセッションを期限内に保つ。
export function reviewCaptureTime(now: Date): Date {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 1));
  const sinceWednesday = (day.getUTCDay() + 4) % 7;
  day.setUTCDate(day.getUTCDate() - sinceWednesday);
  if (day.getTime() > now.getTime()) day.setUTCDate(day.getUTCDate() - 7);
  return day;
}

export function screenReviewOutput(root: string, options: ReturnType<typeof screenReviewOptions>): string {
  return resolve(root, 'screen-review-results', options.screen, options.state, options.round);
}
