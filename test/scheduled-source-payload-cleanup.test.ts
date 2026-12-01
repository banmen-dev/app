import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import { commonDb, orgDb } from '../src/server/db/index.ts';
import { envWithD1Hooks } from '../src/server/db/testing.ts';
import worker from '../src/server/index.ts';
import {
  createConnection,
  createOrganization,
  createTask,
  createTaskSource,
  createTaskSourcePayload,
  createUser,
  createWorkspace,
} from './factories.ts';

const DISABLED_AT = '2029-11-02T00:00:00.000Z';
const REENABLED_AT = '2029-11-02T00:00:30.000Z';
const FIRST_CRON = Date.parse('2029-11-02T00:01:00.000Z');
const NEXT_CRON = FIRST_CRON + 60_000;

function runScheduled(target: Env = env, scheduledTime = FIRST_CRON) {
  return worker.scheduled(createScheduledController({ scheduledTime, cron: '* * * * *' }), target);
}

async function setStorage(organizationId: string, value: 0 | 1, at: string) {
  const db = commonDb(env);
  await db.batch([
    db.statement((q) =>
      q
        .updateTable('organizations')
        .set({ stores_source_payload: value, updated_at: at })
        .where('id', '=', organizationId),
    ),
  ]);
}

async function setupOrganization() {
  const organization = await createOrganization({ stores_source_payload: 1 });
  const user = await createUser(organization);
  const workspace = await createWorkspace(organization, user.id);

  async function addTask() {
    return createTask(organization, workspace.id, user.id, { is_imported: 1, tray: 'inbox', created_by: null });
  }

  const task = await addTask();
  const payload = await createTaskSourcePayload(organization, task.id);
  const db = orgDb(env, organization.verified);
  return { organization, user, workspace, task, payload, db, addTask };
}

async function readPayload(fixture: Awaited<ReturnType<typeof setupOrganization>>, taskId = fixture.task.id) {
  const { db } = fixture;
  return db.first(
    db.statement((q) => q.selectFrom('task_source_payloads').select('payload_json').where('task_id', '=', taskId)),
  );
}

describe('取り込み元の応答の定期消去', () => {
  test('次の毎分処理で対象組織だけ消去し、接続の無い組織も対象にする', async () => {
    const withoutConnection = await setupOrganization();
    const withDeletedConnection = await setupOrganization();
    const untouched = await setupOrganization();
    const { organization, user, workspace, task, db } = withDeletedConnection;
    const connection = await createConnection(organization, workspace.id, user.id, { deleted_at: DISABLED_AT });
    const source = await createTaskSource(organization, workspace.id, task.id, connection.id);

    await setStorage(withoutConnection.organization.id, 0, DISABLED_AT);
    await setStorage(organization.id, 0, DISABLED_AT);
    expect(await readPayload(withoutConnection)).toEqual({ payload_json: withoutConnection.payload.payload_json });
    expect(await readPayload(withDeletedConnection)).toEqual({
      payload_json: withDeletedConnection.payload.payload_json,
    });

    await runScheduled();

    expect(await readPayload(withoutConnection)).toBeUndefined();
    expect(await readPayload(withDeletedConnection)).toBeUndefined();
    expect(await readPayload(untouched)).toEqual({ payload_json: untouched.payload.payload_json });
    expect(await db.first(db.statement((q) => q.selectFrom('tasks').selectAll().where('id', '=', task.id)))).toEqual(
      task,
    );
    expect(
      await db.first(db.statement((q) => q.selectFrom('task_sources').selectAll().where('task_id', '=', task.id))),
    ).toEqual(source);

    await runScheduled(env, NEXT_CRON);
    expect(await readPayload(withoutConnection)).toBeUndefined();
    expect(await readPayload(withDeletedConnection)).toBeUndefined();
    expect(await readPayload(untouched)).toEqual({ payload_json: untouched.payload.payload_json });
  });

  test('消去が失敗した応答は次の毎分処理で再試行する', async () => {
    const fixture = await setupOrganization();
    await setStorage(fixture.organization.id, 0, DISABLED_AT);
    let attempted = false;
    const failing = envWithD1Hooks(env, {
      beforeBatch: (sqls) => {
        if (sqls.some((sql) => /\bdelete\s+from\s+"?task_source_payloads\b/i.test(sql))) {
          attempted = true;
          throw new Error('テスト用の消去失敗');
        }
      },
    });

    await expect(runScheduled(failing)).rejects.toThrow();
    expect(attempted).toBe(true);
    expect(await readPayload(fixture)).toEqual({ payload_json: fixture.payload.payload_json });

    await runScheduled(env, NEXT_CRON);

    expect(await readPayload(fixture)).toBeUndefined();
  });

  test('消去前に再有効化した組織では、新しい世代の応答が残る', async () => {
    const fixture = await setupOrganization();
    await setStorage(fixture.organization.id, 0, DISABLED_AT);
    await setStorage(fixture.organization.id, 1, REENABLED_AT);

    const common = commonDb(env);
    const generation = (
      await common.first(
        common.statement((q) =>
          q.selectFrom('organizations').select('source_payload_generation').where('id', '=', fixture.organization.id),
        ),
      )
    )?.source_payload_generation;
    expect(generation).toBeGreaterThan(0);
    if (generation === undefined) throw new Error('組織の保存世代が無い');
    const newTask = await fixture.addTask();
    const newPayload = await createTaskSourcePayload(fixture.organization, newTask.id, {
      payload_json: '{"title":"新しい取り込み"}',
      storage_generation: generation,
      updated_at: REENABLED_AT,
    });

    await runScheduled();

    expect(await readPayload(fixture)).toBeUndefined();
    expect(await readPayload(fixture, newTask.id)).toEqual({ payload_json: newPayload.payload_json });
  });
});
