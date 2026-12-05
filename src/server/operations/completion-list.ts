import { monthIn, startOfDayIn } from '../../shared/clock.ts';
import { addDays } from '../../shared/due.ts';
import { COMPLETION_PAGE_SIZE, completionList } from '../../shared/operations/task/completion-list.ts';
import type { OrganizationTables, QueryCreator } from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { implement } from './implement.ts';

export const completionListOperation = implement(completionList, async ({ db, workspace, input }) => {
  const workspaceId = workspace.workspaceId;
  const settings = await db.first(
    db.statement((q) =>
      q
        .selectFrom('workspaces')
        .select('timezone')
        .where('id', '=', workspaceId)
        .where('organization_id', '=', db.organizationId),
    ),
  );
  if (settings === undefined) throw new ApiError(404, 'not_found');
  const { timezone } = settings;
  const month = input.month ?? monthIn(timezone);

  const categoryOptions = db.statement((q) =>
    q
      .selectFrom('categories as cat')
      .select(['cat.id', 'cat.name', 'cat.deleted_at'])
      .where('cat.workspace_id', '=', workspaceId)
      .where((eb) =>
        eb.or([
          eb('cat.deleted_at', 'is', null),
          eb.exists(
            eb
              .selectFrom('completions as history')
              .select('history.id')
              .whereRef('history.category_id', '=', 'cat.id')
              .where('history.workspace_id', '=', workspaceId),
          ),
        ]),
      )
      .orderBy('cat.position')
      .orderBy('cat.id'),
  );
  const categoryId = input.category_id;
  function matchingRecords(q: QueryCreator<OrganizationTables>) {
    let matching = q
      .selectFrom('completions as c')
      .innerJoin('workspaces as w', 'w.id', 'c.workspace_id')
      // 記録はタスクかストーリーのどちらか一方を指す（#1933）。題はどちらかから取る
      .leftJoin('tasks as task', (join) =>
        join.onRef('task.id', '=', 'c.task_id').onRef('task.workspace_id', '=', 'c.workspace_id'),
      )
      .leftJoin('stories as story', (join) =>
        join.onRef('story.id', '=', 'c.story_id').onRef('story.workspace_id', '=', 'c.workspace_id'),
      )
      .where((eb) => eb.or([eb('task.id', 'is not', null), eb('story.id', 'is not', null)]))
      .leftJoin('categories as cat', (join) =>
        join.onRef('cat.id', '=', 'c.category_id').onRef('cat.workspace_id', '=', 'c.workspace_id'),
      )
      .where('c.workspace_id', '=', workspaceId)
      .where('w.organization_id', '=', db.organizationId);

    if (input.month_kind === 'billing') {
      matching = matching.where('c.billing_month', '=', month);
    } else {
      const start = startOfDayIn(timezone, `${month}-01`).toISOString();
      matching = matching.where('c.completed_at', '>=', start);
      if (month !== '9999-12') {
        const nextMonth = addDays(`${month}-28`, 4).slice(0, 7);
        matching = matching.where('c.completed_at', '<', startOfDayIn(timezone, `${nextMonth}-01`).toISOString());
      }
    }
    if (categoryId === null) matching = matching.where('cat.id', 'is', null);
    else if (categoryId !== undefined) {
      // 区分の全履歴を走査せず、月の索引で絞った行の区分を比べる。
      matching = matching.where((eb) => eb(eb('c.category_id', '||', eb.val('')), '=', categoryId));
    }
    return matching;
  }

  const rows = db.statement((q) =>
    matchingRecords(q)
      .leftJoin('users as actor', (join) =>
        join.onRef('actor.id', '=', 'c.completed_by').onRef('actor.organization_id', '=', 'w.organization_id'),
      )
      .leftJoin('users as assignee', (join) =>
        join
          .onRef('assignee.id', '=', 'c.assignee_user_id')
          .onRef('assignee.organization_id', '=', 'w.organization_id'),
      )
      .leftJoin('sprints as sprint', (join) =>
        join.onRef('sprint.id', '=', 'c.sprint_id').onRef('sprint.workspace_id', '=', 'c.workspace_id'),
      )
      .select((eb) => [
        'c.id',
        eb.fn.coalesce('task.title', 'story.title').as('task_title'),
        eb.case().when('c.story_id', 'is not', null).then('story').else('task').end().as('kind'),
        'c.completed_at',
        'actor.name as completed_by_name',
        'assignee.name as assignee_name',
        'c.points',
        'sprint.name as sprint_name',
        'sprint.start_on',
        'sprint.end_on',
        'cat.id as category_id',
        'c.billing_month',
      ])
      .select((eb) => {
        function hasLeft(user: 'actor.id' | 'assignee.id') {
          const memberships = eb
            .selectFrom('memberships as m')
            .select('m.id')
            .whereRef('m.user_id', '=', user)
            .where('m.workspace_id', '=', workspaceId);
          return eb.and([
            eb.exists(memberships.where('m.left_at', 'is not', null)),
            eb.not(eb.exists(memberships.where('m.left_at', 'is', null))),
          ]);
        }
        return [hasLeft('actor.id').as('completed_by_left'), hasLeft('assignee.id').as('assignee_left')];
      })
      // 計上月では完了日時の索引を整列に使わせず、計上月の索引で対象の月だけを引く。
      .orderBy(
        (eb) => (input.month_kind === 'billing' ? eb('c.completed_at', '||', eb.val('')) : eb.ref('c.completed_at')),
        'desc',
      )
      .orderBy('c.id', 'desc')
      .limit(COMPLETION_PAGE_SIZE)
      .offset((input.page - 1) * COMPLETION_PAGE_SIZE),
  );
  // 集計も明細と同じ条件・同じスナップショットを使う。ポイントが未設定の行も件数に入る。
  const groups = db.statement((q) =>
    matchingRecords(q)
      .select(({ fn }) => [
        'cat.id as category_id',
        fn.countAll<number>().as('count'),
        fn.sum<number | null>('c.points').as('points'),
      ])
      .groupBy('cat.id')
      .orderBy('cat.position')
      .orderBy('cat.id'),
  );
  const [categoriesResult, rowsResult, groupsResult] = await db.batch([categoryOptions, rows, groups]);
  const categories = categoriesResult.rows;
  if (categoryId != null && !categories.some(({ id }) => id === categoryId)) throw new ApiError(404, 'not_found');

  const records = rowsResult.rows.map(({ sprint_name, start_on, end_on, ...record }) => ({
    ...record,
    task_title: record.task_title ?? '',
    kind: record.kind === 'story' ? ('story' as const) : ('task' as const),
    completed_by_left: Boolean(record.completed_by_left),
    assignee_left: Boolean(record.assignee_left),
    sprint: start_on === null || end_on === null ? null : { name: sprint_name, start_on, end_on },
  }));

  const byCategory = groupsResult.rows.map((group) => ({ ...group, points: group.points ?? 0 }));
  const totals = { count: 0, points: 0 };
  for (const group of byCategory) {
    totals.count += group.count;
    totals.points += group.points;
  }
  return { month, categories, records, totals, by_category: byCategory };
});
