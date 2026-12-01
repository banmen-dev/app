import { sql } from 'kysely';
import { commonDb, orgDb, type OrganizationDb } from './entries.ts';
import { issueVerifiedOrganization } from './verify-organization.ts';

export const SOURCE_PAYLOAD_CLEANUP_ROW_LIMIT = 32;

type Cleanup = {
  organizationId: string;
  generation: number;
  dueAt: string;
};

export async function readSourcePayloadGeneration(env: Env, organizationId: string): Promise<number | undefined> {
  const db = commonDb(env);
  const row = await db.first(
    db.statement((q) =>
      q
        .selectFrom('organizations')
        .select('source_payload_generation')
        .where('id', '=', organizationId)
        .where('stores_source_payload', '=', 1),
    ),
  );
  return row?.source_payload_generation;
}

// 同期中に共通 DB の設定が変わっても、消去後の書き込みは組織 DB の SQL で防ぐ。
export function sourcePayloadGenerationAllowed(db: OrganizationDb, generation: number) {
  return sql<boolean>`${generation} >= coalesce((
    SELECT minimum_generation FROM source_payload_cleanup_generations WHERE organization_id = ${db.organizationId}
  ), 0)`;
}

export async function readDueSourcePayloadCleanups(env: Env, at: string, limit: number): Promise<Cleanup[]> {
  const db = commonDb(env);
  return db.rows(
    db.statement((q) =>
      q
        .selectFrom('organizations')
        .select([
          'id as organizationId',
          'source_payload_generation as generation',
          'source_payload_cleanup_due_at as dueAt',
        ])
        .where('source_payload_cleanup_due_at', '<=', at)
        .orderBy('source_payload_cleanup_due_at')
        .orderBy('id')
        .limit(limit)
        .$narrowType<{ dueAt: string }>(),
    ),
  );
}

export async function deleteSourcePayloadChunk(env: Env, cleanup: Cleanup): Promise<number> {
  const db = orgDb(env, issueVerifiedOrganization(cleanup.organizationId));
  const { generation } = cleanup;
  // 組織の物理削除で所属ワークスペースが消えた後は、最低世代の行を作り直さない。
  const [, removed] = await db.batch([
    db.statement((q) =>
      q
        .insertInto('source_payload_cleanup_generations')
        .columns(['organization_id', 'minimum_generation'])
        .expression(
          q
            .selectNoFrom((eb) => [
              eb.val(db.organizationId).as('organization_id'),
              eb.val(generation).as('minimum_generation'),
            ])
            .where((eb) =>
              eb.exists(eb.selectFrom('workspaces').select('id').where('organization_id', '=', db.organizationId)),
            ),
        )
        .onConflict((oc) =>
          oc
            .column('organization_id')
            .doUpdateSet({ minimum_generation: generation })
            .where('source_payload_cleanup_generations.minimum_generation', '<', generation),
        ),
    ),
    db.statement((q) =>
      q
        .deleteFrom('task_source_payloads')
        .where('task_id', 'in', (eb) =>
          eb
            .selectFrom('task_source_payloads as payload')
            .innerJoin('tasks', 'tasks.id', 'payload.task_id')
            .innerJoin('workspaces', 'workspaces.id', 'tasks.workspace_id')
            .select('payload.task_id')
            .where('workspaces.organization_id', '=', db.organizationId)
            .where('payload.storage_generation', '<', generation)
            .limit(SOURCE_PAYLOAD_CLEANUP_ROW_LIMIT),
        ),
    ),
  ]);
  return removed.changes;
}

export async function settleSourcePayloadCleanup(env: Env, cleanup: Cleanup, nextDueAt: string | null): Promise<void> {
  const db = commonDb(env);
  await db.batch([
    db.statement((q) =>
      q
        .updateTable('organizations')
        .set({ source_payload_cleanup_due_at: nextDueAt })
        .where('id', '=', cleanup.organizationId)
        .where('source_payload_generation', '=', cleanup.generation)
        .where('source_payload_cleanup_due_at', '=', cleanup.dueAt),
    ),
  ]);
}
