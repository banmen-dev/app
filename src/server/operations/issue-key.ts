import { issueTypeSchema } from '../../shared/story.ts';
import { parseIssueKey, type OrganizationDb } from '../db/index.ts';

type IssueKind = 'epic' | 'story' | 'task';

export function issueKeyOf(prefix: string | null, number: number | null): string | null {
  return prefix === null || number === null ? null : `${prefix}-${number}`;
}

// 既存の一覧では、接頭辞を設定していない課題には欄を付けない。
export function issueKeyFields(prefix: string | null, number: number | null): { issue_key?: string } {
  const issue_key = issueKeyOf(prefix, number);
  return issue_key === null ? {} : { issue_key };
}

export function issueKeyStatement(
  db: OrganizationDb,
  workspaceId: string,
  table: 'epics' | 'stories' | 'tasks',
  id: string,
) {
  return db.statement((q) =>
    q
      .selectFrom(table)
      .innerJoin('workspaces', 'workspaces.id', `${table}.workspace_id`)
      .select(['workspaces.issue_prefix', `${table}.issue_number`])
      .where(`${table}.id`, '=', id)
      .where(`${table}.workspace_id`, '=', workspaceId)
      .where('workspaces.organization_id', '=', db.organizationId),
  );
}

// バックログから外れた課題にも、完全な課題 ID から行けるようにする。
// 探すのは確かめたワークスペースにある削除していない課題だけ。
export async function findIssueByKey(db: OrganizationDb, workspaceId: string, query: string) {
  const key = parseIssueKey(query);
  if (key === null) return null;

  const row = await db.first(
    db.statement((q) => {
      const issue = q
        .selectFrom('epics')
        .select((eb) => [
          'epics.id',
          'epics.title',
          'epics.workspace_id',
          eb.val<IssueKind>('epic').as('kind'),
          eb.val<string | null>(null).as('issue_type'),
          eb.val<string | null>(null).as('source_key'),
        ])
        .where('epics.workspace_id', '=', workspaceId)
        .where('epics.issue_number', '=', key.number)
        .where('epics.deleted_at', 'is', null)
        .unionAll(
          q
            .selectFrom('stories')
            .select((eb) => [
              'stories.id',
              'stories.title',
              'stories.workspace_id',
              eb.val('story' as const).as('kind'),
              'stories.issue_type',
              eb.val(null).as('source_key'),
            ])
            .where('stories.workspace_id', '=', workspaceId)
            .where('stories.issue_number', '=', key.number)
            .where('stories.deleted_at', 'is', null),
        )
        .unionAll(
          q
            .selectFrom('tasks')
            .leftJoin('task_sources', (join) =>
              join
                .onRef('task_sources.task_id', '=', 'tasks.id')
                .onRef('task_sources.workspace_id', '=', 'tasks.workspace_id'),
            )
            .select((eb) => [
              'tasks.id',
              'tasks.title',
              'tasks.workspace_id',
              eb.val('task' as const).as('kind'),
              eb.val(null).as('issue_type'),
              'task_sources.source_key',
            ])
            .where('tasks.workspace_id', '=', workspaceId)
            .where('tasks.issue_number', '=', key.number)
            .where('tasks.deleted_at', 'is', null),
        )
        .as('issue');
      return q
        .selectFrom(issue)
        .innerJoin('workspaces', 'workspaces.id', 'issue.workspace_id')
        .select(['issue.id', 'issue.title', 'issue.kind', 'issue.issue_type', 'issue.source_key'])
        .where('workspaces.id', '=', workspaceId)
        .where('workspaces.organization_id', '=', db.organizationId)
        .where('workspaces.issue_prefix', '=', key.prefix);
    }),
  );

  if (row === undefined) return null;
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    issue_key: `${key.prefix}-${key.number}`,
    source_key: row.source_key,
    ...(row.issue_type === null ? {} : { issue_type: issueTypeSchema.parse(row.issue_type) }),
  };
}
