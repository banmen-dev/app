import { sql, type Expression, type QueryCreator } from 'kysely';
import type { OrganizationDb } from './entries.ts';
import type { OrganizationTables } from './tables.ts';
import type { SourcePayload } from '../import/source-payload.ts';
import { sourcePayloadGenerationAllowed } from './source-payload-cleanup.ts';

// 応答の保存は取り込みの書き込みと同じ batch に置き、無効化が進めた世代をその場で確かめる。
export function sourcePayloadStatement(
  db: OrganizationDb,
  workspaceId: string,
  taskId: string | ((q: QueryCreator<OrganizationTables>) => Expression<{ task_id: string }>),
  payload: SourcePayload,
  at: string,
  eligible?: Expression<boolean>,
) {
  return db.statement((q) =>
    q
      .insertInto('task_source_payloads')
      .columns(['task_id', 'payload_json', 'is_truncated', 'updated_at', 'storage_generation'])
      .expression(
        q
          .selectFrom('tasks')
          .innerJoin('workspaces', 'workspaces.id', 'tasks.workspace_id')
          .select('tasks.id as task_id')
          .select((eb) => [
            eb.val(payload.json).as('payload_json'),
            eb.val(payload.isTruncated).as('is_truncated'),
            eb.val(at).as('updated_at'),
            eb.val(payload.generation).as('storage_generation'),
          ])
          .where('tasks.workspace_id', '=', workspaceId)
          .where('workspaces.organization_id', '=', db.organizationId)
          .where('tasks.id', '=', typeof taskId === 'string' ? taskId : sql<string>`${taskId(q)}`)
          .$if(eligible !== undefined, (qb) => qb.where(eligible!))
          .where(sourcePayloadGenerationAllowed(db, payload.generation)),
      )
      .onConflict((oc) =>
        oc
          .column('task_id')
          .doUpdateSet((eb) => ({
            payload_json: eb.ref('excluded.payload_json'),
            is_truncated: eb.ref('excluded.is_truncated'),
            updated_at: eb.ref('excluded.updated_at'),
            storage_generation: eb.ref('excluded.storage_generation'),
          }))
          .where('task_source_payloads.storage_generation', '<=', payload.generation),
      ),
  );
}
