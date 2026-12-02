import { issueTypeSchema } from '../../shared/story.ts';
import { todayIn } from '../../shared/clock.ts';
import { ganttBoundsOf, ganttDescendantDates, ganttOverlaps, ganttPeriodOf } from '../../shared/gantt.ts';
import {
  GANTT_UNDATED_LIMIT,
  ganttView,
  type GanttDependency,
  type GanttView,
} from '../../shared/operations/task/gantt-view.ts';
import { jsonList } from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { implement } from './implement.ts';
import { mayDeleteOwned } from './write-guards.ts';

export const ganttViewOperation = implement(ganttView, async ({ actor, db, workspace, input }) => {
  const { from, to, include_undated } = input;
  const visible = (period: ReturnType<typeof ganttPeriodOf>) =>
    period === null ? include_undated === true : ganttOverlaps(ganttBoundsOf(period), from, to);
  const workspaceId = workspace.workspaceId;
  const includeEditing = include_undated === true && !workspace.closed;
  function editingFields(creator: string | null, previousId: string | null, deletable = true) {
    return includeEditing
      ? { previous_id: previousId, can_delete: deletable && mayDeleteOwned(creator, actor, workspace) }
      : {};
  }
  const results = await db.batch([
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
        .select(['id', 'title', 'start_on', 'due_on', 'completed_at', 'created_by', 'created_at', 'category_id'])
        .where('workspace_id', '=', workspaceId)
        .where('deleted_at', 'is', null)
        .orderBy('position')
        .orderBy('id'),
    ),
    db.statement((q) =>
      q
        .selectFrom('stories')
        .select([
          'id',
          'epic_id',
          'issue_type',
          'title',
          'start_on',
          'due_on',
          'completed_at',
          'created_by',
          'created_at',
          'category_id',
        ])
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
          'tasks.category_id',
          'tasks.title',
          'tasks.start_on',
          'tasks.due_on as own_due_on',
          'tasks.completed_at',
          'tasks.created_by',
          'tasks.created_at',
          'tasks.is_imported',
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
    db.statement((q) =>
      q
        .selectFrom('categories')
        .select(['id', 'name'])
        .where('workspace_id', '=', workspaceId)
        .where('deleted_at', 'is', null),
    ),
    db.statement((q) =>
      q.selectFrom('task_dependencies').select('workspace_id').where('workspace_id', '=', workspaceId).limit(1),
    ),
  ] as const);
  const [
    settingsResult,
    epicsResult,
    storiesResult,
    tasksResult,
    sprintsResult,
    holidaysResult,
    categoriesResult,
    dependencyExists,
  ] = results;

  const settings = settingsResult.rows[0];
  if (settings === undefined) throw new ApiError(404, 'not_found');

  const categories = new Map(categoriesResult.rows.map((row) => [row.id, row]));
  const categoryOf = (id: string | null) => (id === null ? undefined : categories.get(id));
  type Category = ReturnType<typeof categoryOf>;
  const categoryField = (category: Category) => (category === undefined ? {} : { category });
  const sprints = sprintsResult.rows;
  const sprintsById = new Map(sprints.map((sprint) => [sprint.id, sprint]));
  const tasksByStory = Map.groupBy(tasksResult.rows, (task) => task.story_id);
  const storiesByEpic = Map.groupBy(storiesResult.rows, (story) => story.epic_id);
  let undatedCount = 0;
  const undated: { id: string; created_at: string }[] = [];
  function countUndated(period: ReturnType<typeof ganttPeriodOf>, row: { id: string; created_at: string }) {
    if (period !== null) return;
    undatedCount++;
    if (include_undated) undated.push({ id: row.id, created_at: row.created_at });
  }

  // 表示期間の外の子も、親の日付を補うために集約する。
  function tasksOf(storyId: string | null, inheritedCategory?: Category) {
    const rows: GanttView['tasks'] = [];
    const periods = [];
    let previousId: string | null = null;
    for (const task of tasksByStory.get(storyId) ?? []) {
      const { id, title, completed_at, due_on, sprint_id, assignee_id, assignee_name } = task;
      const sprint = sprint_id === null ? null : (sprintsById.get(sprint_id) ?? null);
      const period = ganttPeriodOf(task, sprint, 'sprint');
      countUndated(period, task);
      periods.push(period);
      if (visible(period)) {
        rows.push({
          id,
          title,
          completed_at,
          ...editingFields(task.created_by, previousId, completed_at === null && task.is_imported === 0),
          due_on,
          ...(task.own_due_on === due_on ? {} : { own_due_on: task.own_due_on }),
          period,
          ...categoryField(storyId === null ? categoryOf(task.category_id) : inheritedCategory),
          sprint_id: sprint?.id ?? null,
          assignee: assignee_id === null || assignee_name === null ? null : { id: assignee_id, name: assignee_name },
        });
      }
      previousId = id;
    }
    return { rows, periods };
  }

  function storiesOf(epicId: string | null, inheritedCategory?: Category) {
    const rows: GanttView['stories'] = [];
    const periods = [];
    let previousId: string | null = null;
    for (const story of storiesByEpic.get(epicId) ?? []) {
      const { id, title, completed_at, due_on } = story;
      const category = inheritedCategory ?? categoryOf(story.category_id);
      const tasks = tasksOf(id, category);
      const taskDates = ganttDescendantDates(tasks.periods);
      const period = ganttPeriodOf(story, taskDates, 'descendants');
      countUndated(period, story);
      // ストーリー自身の期間に隠れる配下の日付も、エピックを補うときは使う。
      periods.push(period, ganttPeriodOf({ start_on: null, due_on: null }, taskDates, 'descendants'));
      if (tasks.rows.length > 0 || visible(period)) {
        rows.push({
          id,
          title,
          completed_at,
          issue_type: issueTypeSchema.parse(story.issue_type),
          ...editingFields(story.created_by, previousId),
          due_on,
          period,
          ...categoryField(category),
          tasks: tasks.rows,
        });
      }
      previousId = id;
    }
    return { rows, periods };
  }

  const epics: GanttView['epics'] = [];
  let previousEpicId: string | null = null;
  for (const epic of epicsResult.rows) {
    const { id, title, completed_at, due_on } = epic;
    const category = categoryOf(epic.category_id);
    const stories = storiesOf(id, category);
    const period = ganttPeriodOf(epic, ganttDescendantDates(stories.periods), 'descendants');
    countUndated(period, epic);
    if (stories.rows.length > 0 || visible(period)) {
      epics.push({
        id,
        title,
        completed_at,
        ...editingFields(epic.created_by, previousEpicId),
        due_on,
        period,
        ...categoryField(category),
        stories: stories.rows,
      });
    }
    previousEpicId = id;
  }
  const stories = storiesOf(null).rows;
  const tasks = tasksOf(null).rows;

  function tree() {
    if (undated.length <= GANTT_UNDATED_LIMIT) return { epics, stories, tasks };
    // 新しく作った行を、木の並びや表示期間によらず残す。
    const recent = new Set(
      undated
        .sort((a, b) => {
          if (a.created_at !== b.created_at) return a.created_at > b.created_at ? -1 : 1;
          if (a.id === b.id) return 0;
          return a.id > b.id ? -1 : 1;
        })
        .slice(0, GANTT_UNDATED_LIMIT)
        .map(({ id }) => id),
    );
    const keep = (row: { id: string; period: ReturnType<typeof ganttPeriodOf> }) =>
      row.period === null ? recent.has(row.id) : visible(row.period);
    const keptStories = (rows: GanttView['stories']) =>
      rows.map((row) => ({ ...row, tasks: row.tasks.filter(keep) })).filter((row) => row.tasks.length > 0 || keep(row));
    return {
      epics: epics
        .map((row) => ({ ...row, stories: keptStories(row.stories) }))
        .filter((row) => row.stories.length > 0 || keep(row)),
      stories: keptStories(stories),
      tasks: tasks.filter(keep),
    };
  }

  function choice(row: { id: string; title: string; completed_at: string | null }) {
    return { id: row.id, title: row.title, completed: row.completed_at !== null };
  }
  function storyChoices(epicId: string | null) {
    return (storiesByEpic.get(epicId) ?? []).map((row) => ({
      ...choice(row),
      epic_id: epicId,
      ...(row.issue_type === 'story' ? {} : { issue_type: issueTypeSchema.parse(row.issue_type) }),
    }));
  }
  const parentChoices = includeEditing
    ? {
        epics: epicsResult.rows.map(choice),
        stories: [...epicsResult.rows.flatMap(({ id }) => storyChoices(id)), ...storyChoices(null)],
      }
    : undefined;

  const returnedTree = tree();
  const dependencies: GanttDependency[] = [];
  if (dependencyExists.rows.length > 0) {
    const taskIds = returnedTree.tasks.map(({ id }) => id);
    const allStories = [returnedTree.stories, ...returnedTree.epics.map(({ stories }) => stories)].flat();
    for (const story of allStories) {
      for (const { id } of story.tasks) taskIds.push(id);
    }
    if (taskIds.length > 1) {
      // 先行側は索引で絞り、待つ側は集合で照合する。各文にすべての ID を渡さず、JSON の総量を抑える。
      const selected = new Set(taskIds);
      const chunkSize = 10_000;
      const statements = [];
      for (let offset = 0; offset < taskIds.length; offset += chunkSize) {
        const ids = jsonList(taskIds.slice(offset, offset + chunkSize));
        statements.push(
          db.statement((q) =>
            q
              .selectFrom('task_dependencies')
              .select(['prerequisite_task_id', 'task_id'])
              .where('workspace_id', '=', workspaceId)
              .where('prerequisite_task_id', 'in', ids)
              .orderBy(['prerequisite_task_id', 'task_id']),
          ),
        );
      }
      for (const { rows } of await db.batch(statements)) {
        for (const edge of rows) {
          if (selected.has(edge.task_id)) dependencies.push(edge);
        }
      }
    }
  }

  return {
    today: todayIn(settings.timezone),
    week_start: settings.week_start,
    undated_count: undatedCount,
    ...returnedTree,
    dependencies,
    parent_choices: parentChoices,
    holidays: holidaysResult.rows,
    sprints: sprints
      .filter((sprint) => ganttOverlaps(sprint, from, to))
      .map((sprint) => ({ ...sprint, status: sprint.status as GanttView['sprints'][number]['status'] })),
  };
});
