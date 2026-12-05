// スプリントの画面の見た目の検査（axe、狭い幅）で、sprint-board の応答に差し替える架空のスプリントと列とカード。
// seed の行も DB も書き換えず（ほかのファイルと並べて走るため）、4つの列に長い題や親のストーリーを含むカードを置く。
// ID は架空で、引き出しは開かない
import type { OutputOf } from '../src/shared/operations/define.ts';
import type { sprintBoard, sprintList } from '../src/shared/operations/sprint/index.ts';

type Board = OutputOf<typeof sprintBoard>;
type Plan = OutputOf<typeof sprintList>;

const card = (id: string, title: string, overrides: Partial<Board['columns'][number]['tasks'][number]> = {}) => ({
  id,
  title,
  points: null,
  assignee: null,
  completed_at: null,
  reopenable: false,
  story: null,
  epic: null,
  category: null,
  due_on: null,
  repository: null,
  can_delete: false,
  is_imported: false,
  ...overrides,
});

export const SAMPLE_BOARD: Board = {
  sprint: {
    id: '019a0000-0000-7000-8000-00000000f001',
    name: '第14回',
    goal: '会員ポイントの付与を管理画面で確かめられる所まで進め、決済の障害の検知を入れる',
    start_on: '2026-10-13',
    end_on: '2026-10-26',
    length: 14,
    extended_days: 0,
    status: 'active',
  },
  today: '2026-10-20',
  week_start: 1,
  stories: [],
  columns: [
    {
      id: '019a0000-0000-7000-8000-00000000f101',
      name: '未着手',
      is_done: false,
      wip_limit: null,
      tasks: [
        card('019a0000-0000-7000-8000-00000000f201', '管理画面にポイント履歴の一覧を出す', {
          points: 5,
          assignee: { id: '019a0000-0000-7000-8000-000000000302', name: 'ハルカ' },
          story: { id: '019a0000-0000-7000-8000-00000000f301', title: 'ポイントの付与と失効を管理画面で確かめられる' },
        }),
        card('019a0000-0000-7000-8000-00000000f202', '障害時の連絡手順を書く', {
          due_on: '2026-10-17',
          repository: { id: '019a0000-0000-7000-8000-00000000f401', name: 'point-api' },
        }),
      ],
    },
    {
      id: '019a0000-0000-7000-8000-00000000f102',
      name: '作業中',
      is_done: false,
      wip_limit: null,
      tasks: [
        card('019a0000-0000-7000-8000-00000000f203', 'ポイント付与のバッチを作る', {
          points: 3,
          assignee: { id: '019a0000-0000-7000-8000-000000000301', name: 'ミナト' },
        }),
      ],
    },
    { id: '019a0000-0000-7000-8000-00000000f103', name: 'レビュー', is_done: false, wip_limit: null, tasks: [] },
    {
      id: '019a0000-0000-7000-8000-00000000f104',
      name: null,
      is_done: true,
      wip_limit: null,
      tasks: [
        card('019a0000-0000-7000-8000-00000000f204', '付与の履歴を返す API を作る', {
          points: 2,
          assignee: { id: '019a0000-0000-7000-8000-000000000301', name: 'ミナト' },
          completed_at: '2026-10-19T08:00:00.000Z',
          reopenable: true,
        }),
      ],
    },
  ],
};

// SAMPLE_BOARD のスプリントが最終日を過ぎた日（today）の計画の画面。進行中のスプリントの下に、終えるときの持ち越し先になる先のスプリントが1つ。
// 進行中のスプリントの未完了のタスクは2件（未着手の1件と作業中の1件）、完了は1件
export const OVERDUE_TODAY = '2026-11-02';

export const OVERDUE_BOARD: Board = { ...SAMPLE_BOARD, today: OVERDUE_TODAY };

export const NEXT_SPRINT = {
  id: '019a0000-0000-7000-8000-00000000f002',
  name: '第15回',
  goal: null,
  start_on: '2026-10-27',
  end_on: '2026-11-09',
  length: 14,
  extended_days: 0,
  status: 'planned' as const,
};

export const OVERDUE_PLAN: Plan = {
  sprints: [
    {
      ...SAMPLE_BOARD.sprint!,
      tasks: [
        {
          id: '019a0000-0000-7000-8000-00000000f201',
          title: '管理画面にポイント履歴の一覧を出す',
          story: null,
          points: 5,
          assignee: null,
          completed_at: null,
        },
        {
          id: '019a0000-0000-7000-8000-00000000f203',
          title: 'ポイント付与のバッチを作る',
          story: null,
          points: 3,
          assignee: null,
          completed_at: null,
        },
        {
          id: '019a0000-0000-7000-8000-00000000f204',
          title: '付与の履歴を返す API を作る',
          story: null,
          points: 2,
          assignee: null,
          completed_at: '2026-10-19T08:00:00.000Z',
        },
      ],
      stories: [],
    },
    { ...NEXT_SPRINT, tasks: [], stories: [] },
  ],
  defaults: { start_on: '2026-11-10', length: 14, sprint_name_template: null, sprint_number_next: 1 },
  today: OVERDUE_TODAY,
};
