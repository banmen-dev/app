import { searchWordsOf } from '../../shared/backlog-filter.ts';
import { now } from '../../shared/clock.ts';
import {
  TASK_DEPENDENCY_CANDIDATE_PAGE_SIZE,
  TASK_DEPENDENCY_LIMIT,
  taskDependencyAdd,
  taskDependencyCandidates,
  taskDependencyRemove,
  type TaskDependencies,
} from '../../shared/operations/task/task-dependency.ts';
import {
  backlogTasksInWorkspace,
  titleContainsAll,
  type OrganizationDb,
  type OrganizationTables,
  type QueryCreator,
} from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { changeLogStatement } from './change-log-merge.ts';
import { implement } from './implement.ts';
import { actorUserIdOf, openWorkspace, throwIfClosed } from './write-guards.ts';

type Queries = QueryCreator<OrganizationTables>;

function taskInWorkspace(q: Queries, workspaceId: string, taskId: string, backlogOnly: boolean) {
  return q
    .selectFrom('tasks')
    .select(['id', 'title'])
    .where('workspace_id', '=', workspaceId)
    .where('id', '=', taskId)
    .where('deleted_at', 'is', null)
    .$if(backlogOnly, (qb) => qb.where('tray', '=', 'backlog'));
}

export function dependenciesOf(q: Queries, workspaceId: string, taskId: string) {
  const edges = q.selectFrom('task_dependencies').where('workspace_id', '=', workspaceId).select('task_id');
  return edges.where('task_id', '=', taskId).unionAll(edges.where('prerequisite_task_id', '=', taskId));
}

export async function readTaskDependencies(
  db: OrganizationDb,
  workspaceId: string,
  taskId: string,
  includeHidden: boolean,
): Promise<TaskDependencies> {
  const rows = await db.rows(
    db.statement((q) => {
      const edges = q
        .selectFrom('task_dependencies')
        .innerJoin('tasks as current', (join) =>
          join.onRef('current.workspace_id', '=', 'task_dependencies.workspace_id').on('current.id', '=', taskId),
        )
        .where('task_dependencies.workspace_id', '=', workspaceId)
        .where('current.deleted_at', 'is', null)
        .$if(!includeHidden, (qb) => qb.where('current.tray', '=', 'backlog'));
      const related = (from: 'task_id' | 'prerequisite_task_id', to: 'task_id' | 'prerequisite_task_id') =>
        edges
          .innerJoin('tasks', (join) =>
            join.onRef('tasks.id', '=', `task_dependencies.${to}`).on('tasks.workspace_id', '=', workspaceId),
          )
          .where(`task_dependencies.${from}`, '=', taskId)
          .where('tasks.deleted_at', 'is', null)
          .$if(!includeHidden, (qb) => qb.where('tasks.tray', '=', 'backlog'))
          .select(['tasks.id as id', 'tasks.title as title', 'tasks.completed_at as completed_at'])
          .select((eb) => eb.val(from === 'task_id' ? 1 : 0).as('prerequisite'));
      return related('task_id', 'prerequisite_task_id')
        .unionAll(related('prerequisite_task_id', 'task_id'))
        .orderBy('title')
        .orderBy('id');
    }),
  );
  const dependencies: TaskDependencies = { prerequisites: [], dependents: [] };
  for (const { prerequisite, ...task } of rows) {
    (prerequisite ? dependencies.prerequisites : dependencies.dependents).push(task);
  }
  return dependencies;
}

export const taskDependencyCandidatesOperation = implement(
  taskDependencyCandidates,
  async ({ db, workspace, input }) => {
    const workspaceId = workspace.workspaceId;
    const taskId = input.task_id;
    const words = searchWordsOf(input.query);
    const limit = TASK_DEPENDENCY_CANDIDATE_PAGE_SIZE;
    const before = input.before;
    const source = await db.first(db.statement((q) => taskInWorkspace(q, workspaceId, taskId, true)));
    if (source === undefined) throw new ApiError(404, 'not_found');

    const tasks = await db.rows(
      db.statement((q) => {
        const candidates = backlogTasksInWorkspace(q, workspaceId)
          .select(['id', 'title', 'completed_at'])
          .where('id', '!=', taskId)
          .where((eb) =>
            eb.not(
              eb.exists(
                eb
                  .selectFrom('task_dependencies')
                  .select('prerequisite_task_id')
                  .where('workspace_id', '=', workspaceId)
                  .where('task_id', '=', taskId)
                  .whereRef('prerequisite_task_id', '=', 'tasks.id'),
              ),
            ),
          )
          .$if(words.length > 0, (qb) => qb.where(titleContainsAll('tasks.title', words)));
        const page = before === undefined ? candidates : candidates.where('id', '<', before);
        return page.orderBy('id', 'desc').limit(limit + 1);
      }),
    );
    return { tasks: tasks.slice(0, limit), next: tasks.length > limit ? tasks[limit - 1]!.id : null };
  },
);

// 待つ側から矢印をたどって先のタスクに届けば、逆向きの矢印を足すと輪になる。
// UNION で同じ節を一度だけたどる。アーカイブから戻したときにも輪を作らないよう、保存された辺をすべて見る。
function cycleFrom(q: Queries, workspaceId: string, taskId: string, prerequisiteId: string) {
  return q
    .withRecursive('reachable(id)', (cte) =>
      cte
        .selectNoFrom((eb) => eb.val(taskId).as('id'))
        .union((eb) =>
          eb
            .selectFrom('task_dependencies')
            .innerJoin('reachable', 'reachable.id', 'task_dependencies.prerequisite_task_id')
            .select('task_dependencies.task_id as id')
            .where('task_dependencies.workspace_id', '=', workspaceId),
        ),
    )
    .selectFrom('reachable')
    .select('id')
    .where('id', '=', prerequisiteId);
}

function atLimit(q: Queries, workspaceId: string, taskId: string) {
  return dependenciesOf(q, workspaceId, taskId)
    .limit(1)
    .offset(TASK_DEPENDENCY_LIMIT - 1);
}

function pairOf(q: Queries, workspaceId: string, taskId: string, prerequisiteId: string) {
  return q
    .selectFrom('task_dependencies')
    .select('task_id')
    .where('workspace_id', '=', workspaceId)
    .where('task_id', '=', taskId)
    .where('prerequisite_task_id', '=', prerequisiteId);
}

async function changeDependency(
  db: OrganizationDb,
  workspaceId: string,
  actorUserId: string,
  taskId: string,
  prerequisiteId: string,
  add: boolean,
) {
  const organizationId = db.organizationId;
  const [task, prerequisite] = await Promise.all([
    db.first(db.statement((q) => taskInWorkspace(q, workspaceId, taskId, add))),
    db.first(db.statement((q) => taskInWorkspace(q, workspaceId, prerequisiteId, add))),
  ]);
  if (task === undefined || prerequisite === undefined) throw new ApiError(404, 'not_found');
  if (add && taskId === prerequisiteId) throw new ApiError(409, 'conflict', { reason: 'self' });

  const at = now();
  const statement = add
    ? db.statement((q) =>
        q
          .insertInto('task_dependencies')
          .columns(['workspace_id', 'prerequisite_task_id', 'task_id', 'created_by', 'created_at'])
          .expression(
            q
              .selectNoFrom((eb) => [
                eb.val(workspaceId).as('workspace_id'),
                eb.val(prerequisiteId).as('prerequisite_task_id'),
                eb.val(taskId).as('task_id'),
                eb.val(actorUserId).as('created_by'),
                eb.val(at.toISOString()).as('created_at'),
              ])
              .where((eb) =>
                eb.and([
                  eb.exists(openWorkspace(q, organizationId, workspaceId)),
                  eb.exists(taskInWorkspace(q, workspaceId, taskId, true)),
                  eb.exists(taskInWorkspace(q, workspaceId, prerequisiteId, true)),
                  eb.not(eb.exists(pairOf(q, workspaceId, taskId, prerequisiteId))),
                  eb.not(eb.exists(atLimit(q, workspaceId, taskId))),
                  eb.not(eb.exists(atLimit(q, workspaceId, prerequisiteId))),
                  eb.not(eb.exists(cycleFrom(q, workspaceId, taskId, prerequisiteId))),
                ]),
              ),
          ),
      )
    : db.statement((q) =>
        q
          .deleteFrom('task_dependencies')
          .where('workspace_id', '=', workspaceId)
          .where('task_id', '=', taskId)
          .where('prerequisite_task_id', '=', prerequisiteId)
          .where((eb) =>
            eb.and([
              eb.exists(openWorkspace(q, organizationId, workspaceId)),
              eb.exists(taskInWorkspace(q, workspaceId, taskId, false)),
              eb.exists(taskInWorkspace(q, workspaceId, prerequisiteId, false)),
            ]),
          ),
      );

  function log(entityId: string, field: string, other: { id: string; title: string }) {
    const ref = { id: other.id, name: other.title };
    return changeLogStatement(
      db,
      { workspaceId, entityId, entityType: 'task' },
      {
        at,
        actorUserId,
        mergeTarget: undefined,
        changes: { [field]: add ? [null, ref] : [ref, null] },
      },
    );
  }

  const [result] = await db.batch([
    statement,
    log(taskId, 'prerequisite_task', prerequisite),
    log(prerequisiteId, 'dependent_task', task),
  ]);
  if ((result?.changes ?? 0) > 0) return;

  await throwIfClosed(db, workspaceId);
  const current = await db.first(
    db.statement((q) =>
      q
        .selectNoFrom((eb) => [
          eb
            .and([
              eb.exists(taskInWorkspace(q, workspaceId, taskId, add)),
              eb.exists(taskInWorkspace(q, workspaceId, prerequisiteId, add)),
            ])
            .as('available'),
          eb.exists(pairOf(q, workspaceId, taskId, prerequisiteId)).as('attached'),
        ])
        .$if(add, (qb) =>
          qb.select((eb) => [
            eb.exists(cycleFrom(q, workspaceId, taskId, prerequisiteId)).as('cycle'),
            eb
              .or([eb.exists(atLimit(q, workspaceId, taskId)), eb.exists(atLimit(q, workspaceId, prerequisiteId))])
              .as('at_limit'),
          ]),
        ),
    ),
  );
  if (!current?.available) throw new ApiError(404, 'not_found');
  if (add === Boolean(current.attached)) return;
  throw new ApiError(409, 'conflict', {
    reason: add && current.cycle ? 'cycle' : add && current.at_limit ? 'limit' : 'changed',
  });
}

export const taskDependencyAddOperation = implement(taskDependencyAdd, async ({ db, actor, workspace, input }) => {
  const { task_id, prerequisite_task_id } = input;
  await changeDependency(db, workspace.workspaceId, actorUserIdOf(actor), task_id, prerequisite_task_id, true);
  return { task_id, prerequisite_task_id };
});

export const taskDependencyRemoveOperation = implement(
  taskDependencyRemove,
  async ({ db, actor, workspace, input }) => {
    const { task_id, prerequisite_task_id } = input;
    await changeDependency(db, workspace.workspaceId, actorUserIdOf(actor), task_id, prerequisite_task_id, false);
    return { task_id, prerequisite_task_id };
  },
);
