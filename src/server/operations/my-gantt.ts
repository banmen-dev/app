import { ganttBoundsOf, ganttOverlaps, ganttPeriodOf } from '../../shared/gantt.ts';
import { myGantt, type MyGantt } from '../../shared/operations/organization/my-gantt.ts';
import type { OrganizationTables, QueryCreator } from '../db/index.ts';
import { implement } from './implement.ts';

export const myGanttOperation = implement(myGantt, async ({ db, actor, input }) => {
  const { from, to } = input;
  const { userId } = actor;
  if (userId === null) return { workspaces: [], holidays: [], undated_count: 0, has_tasks: false };

  const assignedTasks = (q: Pick<QueryCreator<OrganizationTables>, 'selectFrom'>) =>
    q
      .selectFrom('tasks as t')
      .innerJoin('workspaces as w', 'w.id', 't.workspace_id')
      .innerJoin('memberships as m', 'm.workspace_id', 'w.id')
      .where('w.organization_id', '=', db.organizationId)
      .where('w.closed_at', 'is', null)
      .where('w.deleted_at', 'is', null)
      .where('m.user_id', '=', userId)
      .where('m.left_at', 'is', null)
      .where('t.assignee_user_id', '=', userId)
      .where('t.tray', '=', 'backlog')
      .where('t.deleted_at', 'is', null);

  const [tasks, holidays, anyTask] = await db.batch([
    db.statement((q) => {
      const listing = assignedTasks(q)
        .leftJoin('sprints as s', (join) =>
          join
            .onRef('s.id', '=', 't.sprint_id')
            .onRef('s.workspace_id', '=', 't.workspace_id')
            .on('s.deleted_at', 'is', null),
        )
        .leftJoin('task_sources as source', (join) =>
          join
            .onRef('source.task_id', '=', 't.id')
            .onRef('source.workspace_id', '=', 't.workspace_id')
            .on('t.due_on', 'is', null),
        )
        .select((eb) => [
          't.id as id',
          't.title',
          't.start_on',
          't.completed_at',
          't.position as position',
          'w.id as workspace_id',
          'w.name as workspace_name',
          's.start_on as sprint_start_on',
          's.end_on as sprint_end_on',
          eb.fn.coalesce('t.due_on', 'source.source_due_on').as('due_on'),
        ]);
      // 索引の completed_at まで使えるよう、完了と未完了を別々に読む。
      const open = listing.where('t.completed_at', 'is', null);
      const completed = listing.where('t.completed_at', 'is not', null).where((eb) => {
        const start = eb.fn.coalesce('t.start_on', 's.start_on');
        const end = eb.fn.coalesce('t.due_on', 'source.source_due_on', 's.end_on');
        // 端が片方だけの場合や逆転した場合も、表示期間に重なるものを読む。
        return eb.and([
          eb.or([eb(start, '<=', to), eb(end, '<=', to)]),
          eb.or([eb(start, '>=', from), eb(end, '>=', from)]),
        ]);
      });
      return open
        .unionAll(completed)
        .orderBy('workspace_name')
        .orderBy('workspace_id')
        .orderBy('position')
        .orderBy('id');
    }),
    db.statement((q) =>
      q
        .selectFrom('organization_holidays')
        .select(['holiday_on', 'name'])
        .where('organization_id', '=', db.organizationId)
        .where('holiday_on', '>=', from)
        .where('holiday_on', '<=', to)
        .orderBy('holiday_on'),
    ),
    db.statement((q) => assignedTasks(q).select('t.id').limit(1)),
  ] as const);

  const workspaces = new Map<string, MyGantt['workspaces'][number]>();
  let undatedCount = 0;
  for (const task of tasks.rows) {
    const period = ganttPeriodOf(task, { start_on: task.sprint_start_on, end_on: task.sprint_end_on }, 'sprint');
    if (task.completed_at !== null && !ganttOverlaps(ganttBoundsOf(period), from, to)) continue;
    if (period === null) undatedCount++;

    let workspace = workspaces.get(task.workspace_id);
    if (workspace === undefined) {
      workspace = { id: task.workspace_id, name: task.workspace_name, tasks: [] };
      workspaces.set(workspace.id, workspace);
    }
    const { id, title, completed_at, due_on } = task;
    workspace.tasks.push({ id, title, completed_at, due_on, period });
  }

  return {
    workspaces: [...workspaces.values()],
    holidays: holidays.rows,
    undated_count: undatedCount,
    has_tasks: anyTask.rows.length > 0,
  };
});
