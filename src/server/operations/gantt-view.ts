import { todayIn } from '../../shared/clock.ts';
import { ganttBoundsOf, ganttDescendantDates, ganttOverlaps, ganttPeriodOf } from '../../shared/gantt.ts';
import { ganttView, type GanttView } from '../../shared/operations/task/gantt-view.ts';
import { ApiError } from '../errors.ts';
import { implement } from './implement.ts';

export const ganttViewOperation = implement(ganttView, async ({ db, workspace, input }) => {
  const { from, to } = input;
  const workspaceId = workspace.workspaceId;
  const [settingsResult, epicsResult, storiesResult, tasksResult, sprintsResult, holidaysResult] = await db.batch([
    db.statement((q) =>
      q
        .selectFrom('workspaces')
        .select(['timezone', 'week_start'])
        .where('id', '=', workspaceId)
        .where('organization_id', '=', db.organizationId),
    ),
    db.statement((q) =>
      q
        .selectFrom('epics')
        .select(['id', 'title', 'start_on', 'due_on', 'completed_at'])
        .where('workspace_id', '=', workspaceId)
        .where('deleted_at', 'is', null)
        .orderBy('position')
        .orderBy('id'),
    ),
    db.statement((q) =>
      q
        .selectFrom('stories')
        .select(['id', 'epic_id', 'title', 'start_on', 'due_on', 'completed_at'])
        .where('workspace_id', '=', workspaceId)
        .where('deleted_at', 'is', null)
        .orderBy('epic_id')
        .orderBy('position')
        .orderBy('id'),
    ),
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .leftJoin('task_sources as source', (join) =>
          join
            .onRef('source.task_id', '=', 'tasks.id')
            .on('source.workspace_id', '=', workspaceId)
            .on('tasks.due_on', 'is', null),
        )
        .leftJoin('users as assignee', (join) =>
          join
            .onRef('assignee.id', '=', 'tasks.assignee_user_id')
            .on('assignee.organization_id', '=', db.organizationId),
        )
        .select((eb) => [
          'tasks.id',
          'tasks.story_id',
          'tasks.title',
          'tasks.start_on',
          'tasks.due_on as own_due_on',
          'tasks.completed_at',
          'tasks.sprint_id',
          eb.fn.coalesce('tasks.due_on', 'source.source_due_on').as('due_on'),
          'assignee.id as assignee_id',
          'assignee.name as assignee_name',
        ])
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.tray', '=', 'backlog')
        .where('tasks.deleted_at', 'is', null)
        .orderBy('tasks.position')
        .orderBy('tasks.id'),
    ),
    db.statement((q) =>
      q
        .selectFrom('sprints')
        .select(['id', 'name', 'start_on', 'end_on', 'status'])
        .where('workspace_id', '=', workspaceId)
        .where('deleted_at', 'is', null)
        .orderBy('start_on')
        .orderBy('id'),
    ),
    db.statement((q) =>
      q
        .selectFrom('organization_holidays')
        .select(['holiday_on', 'name'])
        .where('organization_id', '=', db.organizationId)
        .where('holiday_on', '>=', from)
        .where('holiday_on', '<=', to)
        .orderBy('holiday_on'),
    ),
  ] as const);

  const settings = settingsResult.rows[0];
  if (settings === undefined) throw new ApiError(404, 'not_found');

  const sprints = sprintsResult.rows;
  const sprintsById = new Map(sprints.map((sprint) => [sprint.id, sprint]));
  const tasksByStory = Map.groupBy(tasksResult.rows, (task) => task.story_id);
  const storiesByEpic = Map.groupBy(storiesResult.rows, (story) => story.epic_id);
  let undatedCount = 0;

  // 表示期間の外の子も、親の日付を補うために集約する。
  function tasksOf(storyId: string | null) {
    const rows = [];
    const periods = [];
    for (const task of tasksByStory.get(storyId) ?? []) {
      const { id, title, completed_at, due_on, sprint_id, assignee_id, assignee_name } = task;
      const sprint = sprint_id === null ? null : (sprintsById.get(sprint_id) ?? null);
      const period = ganttPeriodOf(task, sprint, 'sprint');
      if (period === null) undatedCount++;
      periods.push(period);
      if (ganttOverlaps(ganttBoundsOf(period), from, to)) {
        rows.push({
          id,
          title,
          completed_at,
          due_on,
          ...(task.own_due_on === due_on ? {} : { own_due_on: task.own_due_on }),
          period,
          sprint_id: sprint?.id ?? null,
          assignee: assignee_id === null || assignee_name === null ? null : { id: assignee_id, name: assignee_name },
        });
      }
    }
    return { rows, periods };
  }

  function storiesOf(epicId: string | null) {
    const rows = [];
    const periods = [];
    for (const story of storiesByEpic.get(epicId) ?? []) {
      const { id, title, completed_at, due_on } = story;
      const tasks = tasksOf(id);
      const taskDates = ganttDescendantDates(tasks.periods);
      const period = ganttPeriodOf(story, taskDates, 'descendants');
      if (period === null) undatedCount++;
      // ストーリー自身の期間に隠れる配下の日付も、エピックを補うときは使う。
      periods.push(period, ganttPeriodOf({ start_on: null, due_on: null }, taskDates, 'descendants'));
      if (tasks.rows.length > 0 || ganttOverlaps(ganttBoundsOf(period), from, to)) {
        rows.push({ id, title, completed_at, due_on, period, tasks: tasks.rows });
      }
    }
    return { rows, periods };
  }

  const epics = [];
  for (const epic of epicsResult.rows) {
    const { id, title, completed_at, due_on } = epic;
    const stories = storiesOf(id);
    const period = ganttPeriodOf(epic, ganttDescendantDates(stories.periods), 'descendants');
    if (period === null) undatedCount++;
    if (stories.rows.length > 0 || ganttOverlaps(ganttBoundsOf(period), from, to)) {
      epics.push({ id, title, completed_at, due_on, period, stories: stories.rows });
    }
  }
  const stories = storiesOf(null).rows;
  const tasks = tasksOf(null).rows;

  return {
    today: todayIn(settings.timezone),
    week_start: settings.week_start,
    undated_count: undatedCount,
    epics,
    stories,
    tasks,
    holidays: holidaysResult.rows,
    sprints: sprints
      .filter((sprint) => ganttOverlaps(sprint, from, to))
      .map((sprint) => ({ ...sprint, status: sprint.status as GanttView['sprints'][number]['status'] })),
  };
});
