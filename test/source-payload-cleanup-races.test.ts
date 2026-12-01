import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import {
  commonDb,
  orgDb,
  readSourcePayloadGeneration,
  sourcePayloadGenerationAllowed,
} from '../src/server/db/index.ts';
import { envWithD1Hooks } from '../src/server/db/testing.ts';
import worker from '../src/server/index.ts';
import { createOrganization, createTask, createUser, createWorkspace, uuidv7 } from './factories.ts';

const FIRST_CRON = Date.parse('2029-11-03T00:01:00.000Z');
const MINUTE = 60_000;
const at = (offset: number) => new Date(FIRST_CRON + offset).toISOString();

function runScheduled(target: Env = env, scheduledTime = FIRST_CRON) {
  return worker.scheduled(createScheduledController({ scheduledTime, cron: '* * * * *' }), target);
}

async function fixture() {
  const organization = await createOrganization({ stores_source_payload: 1 });
  const user = await createUser(organization);
  const workspace = await createWorkspace(organization, user.id);
  const db = orgDb(env, organization.verified);
  const common = commonDb(env);
  const addTask = () => createTask(organization, workspace.id, user.id, { is_imported: 1 });
  const generation = () => readSourcePayloadGeneration(env, organization.id);
  async function setStorage(value: 0 | 1, offset: number) {
    await common.batch([
      common.statement((q) =>
        q
          .updateTable('organizations')
          .set({ stores_source_payload: value, updated_at: at(offset) })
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
              .select(['id', eb.val(payload).as('payload_json'), eb.val(at(0)).as('updated_at')])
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
                updated_at: at(0),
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
              .select(['id', eb.val('{}').as('payload_json'), eb.val(at(0)).as('updated_at')])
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

  return { addTask, generation, setStorage, writePayload, payloadOf, seedOldPayloads, payloadCount };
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

    await organization.setStorage(0, -MINUTE);
    expect(await organization.generation()).toBeUndefined();
    await organization.setStorage(1, -MINUTE / 2);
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
    await organization.setStorage(0, -MINUTE);
    await organization.setStorage(1, -MINUTE / 2);
    expect(await organization.writePayload(second.id, 1, '再開後の応答')).toBe(1);
    let disabledWhileCleaning = false;
    const concurrent = envWithD1Hooks(env, {
      afterQuery: async (sql) => {
        if (!disabledWhileCleaning && sql.includes('source_payload_cleanup_due_at')) {
          disabledWhileCleaning = true;
          await organization.setStorage(0, MINUTE / 2);
        }
      },
    });

    await runScheduled(concurrent);

    expect(disabledWhileCleaning).toBe(true);
    expect(await organization.payloadOf(first.id)).toBeUndefined();
    expect(await organization.payloadOf(second.id)).toBeDefined();
    await runScheduled(env, FIRST_CRON + MINUTE);

    expect(await organization.payloadOf(second.id)).toBeUndefined();
    expect(await organization.writePayload(second.id, 1, '遅れた応答')).toBe(0);
  });

  test('新しい処理が先に終わっても、遅れて実行した処理は最低世代を戻さない', async () => {
    const organization = await fixture();
    const task = await organization.addTask();
    await organization.setStorage(0, -MINUTE);
    await organization.setStorage(1, -MINUTE / 2);
    expect(await organization.writePayload(task.id, 1, '再開後の応答')).toBe(1);
    let newerFinished = false;
    const earlier = envWithD1Hooks(env, {
      afterQuery: async (sql) => {
        if (!newerFinished && sql.includes('source_payload_cleanup_due_at')) {
          await organization.setStorage(0, MINUTE / 2);
          await runScheduled(env, FIRST_CRON + MINUTE);
          newerFinished = true;
        }
      },
    });

    await runScheduled(earlier);

    expect(newerFinished).toBe(true);
    expect(await organization.payloadOf(task.id)).toBeUndefined();
    expect(await organization.writePayload(task.id, 1, '遅れた応答')).toBe(0);
  });

  test('消去の上限に達した組織は次の毎分処理で残りを消す', async () => {
    const organization = await fixture();
    await organization.seedOldPayloads(129);
    expect(await organization.payloadCount()).toBe(129);
    await organization.setStorage(0, -MINUTE);

    await runScheduled();
    expect(await organization.payloadCount()).toBe(1);

    await runScheduled(env, FIRST_CRON + MINUTE);
    expect(await organization.payloadCount()).toBe(0);
  });
});
