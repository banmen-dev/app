import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, test, vi } from 'vitest';
import {
  commonDb,
  orgDb,
  readSourcePayloadGeneration,
  sourcePayloadGenerationAllowed,
} from '../src/server/db/index.ts';
import { envWithD1Hooks } from '../src/server/db/testing.ts';
import worker from '../src/server/index.ts';
import { cleanupSourcePayloads } from '../src/server/scheduled/cleanup-source-payloads.ts';
import { AT, createOrganization, createTask, createUser, createWorkspace, uuidv7 } from './factories.ts';

const MINUTE = 60_000;
const PRIVATE_MARKER = 'テスト用の非公開情報';
const nextCron = () => Date.now() + MINUTE;

function runScheduled(target: Env = env, scheduledTime = nextCron()) {
  return worker.scheduled(createScheduledController({ scheduledTime, cron: '* * * * *' }), target);
}

async function expectCleanupFailure(run: () => Promise<void>, stage: string, cause: string) {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    await expect(run()).rejects.toThrow('取り込み元の応答の定期消去に失敗した');
    expect(log).toHaveBeenCalledWith(JSON.stringify({ level: 'error', job: 'cleanup-source-payloads', stage, cause }));
    expect(log.mock.calls.flat().join(' ')).not.toContain(PRIVATE_MARKER);
  } finally {
    log.mockRestore();
  }
}

async function fixture() {
  const organization = await createOrganization({ stores_source_payload: 1 });
  const user = await createUser(organization);
  const workspace = await createWorkspace(organization, user.id);
  const db = orgDb(env, organization.verified);
  const common = commonDb(env);
  const addTask = () => createTask(organization, workspace.id, user.id, { is_imported: 1 });
  const generation = () => readSourcePayloadGeneration(env, organization.id);
  async function setStorage(value: 0 | 1) {
    await common.batch([
      common.statement((q) =>
        q
          .updateTable('organizations')
          .set({ stores_source_payload: value, updated_at: new Date().toISOString() })
          .where('id', '=', organization.id),
      ),
    ]);
  }

  async function writePayload(taskId: string, capturedGeneration: number, body: string) {
    const payload = JSON.stringify({ body });
    const [written] = await db.batch([
      db.statement((q) =>
        q
          .insertInto('task_source_payloads')
          .columns(['task_id', 'payload_json', 'updated_at', 'storage_generation'])
          .expression((eb) =>
            eb
              .selectFrom('tasks')
              .select(['id', eb.val(payload).as('payload_json'), eb.val(AT).as('updated_at')])
              .select(eb.val(capturedGeneration).as('storage_generation'))
              .where('id', '=', taskId)
              .where('workspace_id', '=', workspace.id)
              .where(sourcePayloadGenerationAllowed(db, capturedGeneration)),
          )
          .onConflict((oc) =>
            oc
              .column('task_id')
              .doUpdateSet({
                payload_json: payload,
                storage_generation: capturedGeneration,
                updated_at: AT,
              })
              .where('task_source_payloads.storage_generation', '<=', capturedGeneration),
          ),
      ),
    ]);
    return written.changes;
  }

  async function payloadOf(taskId: string) {
    return db.first(
      db.statement((q) =>
        q
          .selectFrom('task_source_payloads')
          .select(['payload_json', 'storage_generation'])
          .where('task_id', '=', taskId),
      ),
    );
  }

  async function seedOldPayloads(count: number) {
    const template = await addTask();
    for (let remaining = count - 1; remaining > 0; remaining -= 32) {
      await db.batch(
        Array.from({ length: Math.min(remaining, 32) }, () =>
          db.statement((q) => q.insertInto('tasks').values({ ...template, id: uuidv7() })),
        ),
      );
    }
    await db.batch([
      db.statement((q) =>
        q
          .insertInto('task_source_payloads')
          .columns(['task_id', 'payload_json', 'updated_at'])
          .expression((eb) =>
            eb
              .selectFrom('tasks')
              .select(['id', eb.val('{}').as('payload_json'), eb.val(AT).as('updated_at')])
              .where('workspace_id', '=', workspace.id),
          ),
      ),
    ]);
  }

  async function payloadCount() {
    const row = await db.first(
      db.statement((q) =>
        q
          .selectFrom('task_source_payloads')
          .innerJoin('tasks', 'tasks.id', 'task_source_payloads.task_id')
          .select((eb) => eb.fn.countAll<number>().as('count'))
          .where('tasks.workspace_id', '=', workspace.id),
      ),
    );
    return row?.count;
  }

  async function cleanupDueAt() {
    const row = await common.first(
      common.statement((q) =>
        q.selectFrom('organizations').select('source_payload_cleanup_due_at').where('id', '=', organization.id),
      ),
    );
    return row?.source_payload_cleanup_due_at;
  }

  async function suspend() {
    await common.batch([
      common.statement((q) =>
        q.updateTable('organizations').set({ suspended_at: AT }).where('id', '=', organization.id),
      ),
    ]);
  }

  return {
    addTask,
    generation,
    setStorage,
    writePayload,
    payloadOf,
    seedOldPayloads,
    payloadCount,
    cleanupDueAt,
    suspend,
  };
}

describe('定期消去と保存世代の競合', () => {
  test('旧同期は消去済みの行を復活できず、再開後の応答も上書きできない', async () => {
    const organization = await fixture();
    const other = await fixture();
    const oldGeneration = await organization.generation();
    expect(oldGeneration).toBe(0);
    const removed = await organization.addTask();
    const replaced = await organization.addTask();
    const unaffected = await other.addTask();
    expect(await organization.writePayload(removed.id, oldGeneration!, '古い応答')).toBe(1);
    expect(await organization.writePayload(replaced.id, oldGeneration!, '切り替え前の応答')).toBe(1);

    await organization.setStorage(0);
    expect(await organization.generation()).toBeUndefined();
    await organization.setStorage(1);
    const newGeneration = await organization.generation();
    expect(newGeneration).toBe(1);
    expect(await organization.writePayload(replaced.id, newGeneration!, '再開後の応答')).toBe(1);
    expect(await organization.writePayload(replaced.id, oldGeneration!, '遅れた応答')).toBe(0);
    await runScheduled();

    expect(await organization.payloadOf(removed.id)).toBeUndefined();
    expect(await organization.writePayload(removed.id, oldGeneration!, '遅れた応答')).toBe(0);
    expect(await organization.writePayload(replaced.id, oldGeneration!, '遅れた応答')).toBe(0);
    expect(await organization.payloadOf(replaced.id)).toEqual({
      payload_json: JSON.stringify({ body: '再開後の応答' }),
      storage_generation: 1,
    });
    expect(await other.writePayload(unaffected.id, 0, '別組織の応答')).toBe(1);
  });

  test('処理対象を読んだ後の無効化を古い処理の完了で消さず、次回処理する', async () => {
    const organization = await fixture();
    const first = await organization.addTask();
    const second = await organization.addTask();
    expect(await organization.writePayload(first.id, 0, '最初の応答')).toBe(1);
    await organization.setStorage(0);
    await organization.setStorage(1);
    expect(await organization.writePayload(second.id, 1, '再開後の応答')).toBe(1);
    const firstCron = nextCron();
    let disabledWhileCleaning = false;
    const concurrent = envWithD1Hooks(env, {
      afterQuery: async (sql) => {
        if (!disabledWhileCleaning && sql.includes('source_payload_cleanup_due_at')) {
          disabledWhileCleaning = true;
          await organization.setStorage(0);
        }
      },
    });

    await runScheduled(concurrent, firstCron);

    expect(disabledWhileCleaning).toBe(true);
    expect(await organization.payloadOf(first.id)).toBeUndefined();
    expect(await organization.payloadOf(second.id)).toBeDefined();
    await runScheduled(env, firstCron + MINUTE);

    expect(await organization.payloadOf(second.id)).toBeUndefined();
    expect(await organization.writePayload(second.id, 1, '遅れた応答')).toBe(0);
  });

  test('新しい処理が先に終わっても、遅れて実行した処理は最低世代を戻さない', async () => {
    const organization = await fixture();
    const task = await organization.addTask();
    await organization.setStorage(0);
    await organization.setStorage(1);
    expect(await organization.writePayload(task.id, 1, '再開後の応答')).toBe(1);
    const firstCron = nextCron();
    let newerFinished = false;
    const earlier = envWithD1Hooks(env, {
      afterQuery: async (sql) => {
        if (!newerFinished && sql.includes('source_payload_cleanup_due_at')) {
          await organization.setStorage(0);
          await runScheduled(env, firstCron + MINUTE);
          newerFinished = true;
        }
      },
    });

    await runScheduled(earlier, firstCron);

    expect(newerFinished).toBe(true);
    expect(await organization.payloadOf(task.id)).toBeUndefined();
    expect(await organization.writePayload(task.id, 1, '遅れた応答')).toBe(0);
  });

  test('消去の上限に達した組織は次の毎分処理で残りを消す', async () => {
    const organization = await fixture();
    await organization.seedOldPayloads(129);
    expect(await organization.payloadCount()).toBe(129);
    await organization.setStorage(0);

    const firstCron = nextCron();
    await runScheduled(env, firstCron);
    expect(await organization.payloadCount()).toBe(1);

    await runScheduled(env, firstCron + MINUTE);
    expect(await organization.payloadCount()).toBe(0);
  });
});

describe('応答の定期消去の継続', () => {
  test('定期処理の時刻より後の予定は残し、予定の時刻ちょうどで消す', async () => {
    const organization = await fixture();
    await organization.seedOldPayloads(1);
    await organization.setStorage(0);
    const dueAt = await organization.cleanupDueAt();
    expect(dueAt).toEqual(expect.any(String));
    const due = Date.parse(dueAt!);

    await runScheduled(env, due - 1);
    expect(await organization.payloadCount()).toBe(1);
    expect(await organization.cleanupDueAt()).toBe(dueAt);

    await runScheduled(env, due);
    expect(await organization.payloadCount()).toBe(0);
    expect(await organization.cleanupDueAt()).toBeNull();
  });

  test('消去を予約した組織が停止していても応答を消す', async () => {
    const organization = await fixture();
    await organization.seedOldPayloads(1);
    await organization.setStorage(0);
    await organization.suspend();

    await runScheduled();

    expect(await organization.payloadCount()).toBe(0);
    expect(await organization.cleanupDueAt()).toBeNull();
  });

  test('先頭の組織で消去が失敗しても別組織は処理し、失敗した分は次回に消す', async () => {
    const first = await fixture();
    const second = await fixture();
    await first.seedOldPayloads(1);
    await second.seedOldPayloads(1);
    await first.setStorage(0);
    await second.setStorage(0);
    let attempted = 0;
    const failing = envWithD1Hooks(env, {
      beforeBatch: (sqls) => {
        if (!sqls.some((sql) => sql.startsWith('delete from "task_source_payloads"'))) return;
        attempted++;
        if (attempted === 1) throw new Error(`database is locked: ${PRIVATE_MARKER}`);
      },
    });

    const firstCron = nextCron();
    await expectCleanupFailure(() => runScheduled(failing, firstCron), 'delete', 'busy');

    expect(attempted).toBe(2);
    const counts = [await first.payloadCount(), await second.payloadCount()];
    expect(counts).toContain(0);
    expect(counts).toContain(1);
    await runScheduled(env, firstCron + MINUTE);
    expect(await first.payloadCount()).toBe(0);
    expect(await second.payloadCount()).toBe(0);
  });

  test('共通 DB の完了記録が失敗しても削除済みの応答は復活せず、次回は完了を記録する', async () => {
    const organization = await fixture();
    const task = await organization.addTask();
    expect(await organization.writePayload(task.id, 0, '保存済み応答')).toBe(1);
    await organization.setStorage(0);
    const dueAt = await organization.cleanupDueAt();
    expect(dueAt).toEqual(expect.any(String));
    const failing = envWithD1Hooks(env, {
      beforeBatch: (sqls) => {
        if (sqls.some((sql) => sql.startsWith('update "organizations" set "source_payload_cleanup_due_at"'))) {
          throw new Error(`connection reset: ${PRIVATE_MARKER}`);
        }
      },
    });

    const firstCron = nextCron();
    await expectCleanupFailure(() => runScheduled(failing, firstCron), 'settle', 'network');

    expect(await organization.payloadOf(task.id)).toBeUndefined();
    expect(await organization.cleanupDueAt()).toBe(dueAt);
    expect(await organization.writePayload(task.id, 0, '遅れた応答')).toBe(0);
    await runScheduled(env, firstCron + MINUTE);
    expect(await organization.cleanupDueAt()).toBeNull();
  });

  test('1回に8組織まで処理し、残った組織を次の毎分処理で消す', async () => {
    const organizations = await Promise.all(
      Array.from({ length: 9 }, async () => {
        const organization = await fixture();
        await organization.seedOldPayloads(1);
        await organization.setStorage(0);
        return organization;
      }),
    );

    const firstCron = nextCron();
    await runScheduled(env, firstCron);
    const counts = await Promise.all(organizations.map((organization) => organization.payloadCount()));
    expect(counts.filter((count) => count === 0)).toHaveLength(8);
    expect(counts.filter((count) => count === 1)).toHaveLength(1);

    await runScheduled(env, firstCron + MINUTE);
    expect(await Promise.all(organizations.map((organization) => organization.payloadCount()))).toEqual(
      Array(9).fill(0),
    );
  });

  test('時間予算に達したら削除を始めず、消去予定を次回へ残す', async () => {
    const organization = await fixture();
    await organization.seedOldPayloads(1);
    await organization.setStorage(0);
    const dueAt = await organization.cleanupDueAt();
    expect(dueAt).toEqual(expect.any(String));
    const firstCron = nextCron();
    const started = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(started);
    const delayed = envWithD1Hooks(env, {
      afterQuery: async (sql) => {
        if (sql.includes('source_payload_cleanup_due_at')) clock.mockReturnValue(started + 10_000);
      },
    });
    try {
      await cleanupSourcePayloads(delayed, new Date(firstCron));
    } finally {
      clock.mockRestore();
    }

    expect(await organization.payloadCount()).toBe(1);
    expect(await organization.cleanupDueAt()).toBe(dueAt);
    await runScheduled(env, firstCron + MINUTE);
    expect(await organization.payloadCount()).toBe(0);
  });

  test('1文を実行して時間予算に達したら2文目を始めず、残りを次回に消す', async () => {
    const organization = await fixture();
    await organization.seedOldPayloads(33);
    await organization.setStorage(0);
    const firstCron = nextCron();
    const started = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(started);
    let batches = 0;
    const delayed = envWithD1Hooks(env, {
      afterBatch: (sqls) => {
        if (!sqls.some((sql) => sql.startsWith('delete from "task_source_payloads"'))) return;
        batches++;
        clock.mockReturnValue(started + 10_000);
      },
    });
    try {
      await cleanupSourcePayloads(delayed, new Date(firstCron));
    } finally {
      clock.mockRestore();
    }

    expect(batches).toBe(1);
    expect(await organization.payloadCount()).toBe(1);
    const dueAt = await organization.cleanupDueAt();
    expect(dueAt).toEqual(expect.any(String));
    expect(Date.parse(dueAt!)).toBeGreaterThan(firstCron);
    await runScheduled(env, firstCron + MINUTE);
    expect(await organization.payloadCount()).toBe(0);
  });
});
