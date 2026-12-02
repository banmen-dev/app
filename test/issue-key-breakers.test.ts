import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { uuidv7 } from '../src/server/uuid.ts';
import type { AnyOperationDefinition } from '../src/shared/operations/define.ts';
import { epicGet } from '../src/shared/operations/epic/index.ts';
import { storyConvert, storyGet } from '../src/shared/operations/story/index.ts';
import { taskConvert } from '../src/shared/operations/task/index.ts';
import { workspaceIssuePrefixSet } from '../src/shared/operations/workspace/index.ts';
import { afterFirstQuery } from './auth/helpers.ts';
import { createEpic, createStory, createTask } from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, testEnv, type Person, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);
const createdAt = '2026-11-01T00:00:00.000Z';

function call(
  target: Target,
  operation: AnyOperationDefinition,
  fields: Record<string, unknown>,
  person: Person = target.member,
  requestEnv: Env = testEnv,
) {
  return post(app, operation, {
    slug: target.slug,
    token: person.token,
    body: { workspace_id: target.workspace.id, ...fields },
    env: requestEnv,
  });
}

async function success<T>(responsePromise: Promise<Response>): Promise<T> {
  const response = await responsePromise;
  const body = await response.text();
  expect(response.status, body).toBe(200);
  return JSON.parse(body) as T;
}

function setPrefix(target: Target, prefix: string, workspaceId = target.workspace.id) {
  return success(
    call(target, workspaceIssuePrefixSet, { issue_prefix: prefix, workspace_id: workspaceId }, target.admin),
  );
}

function dbOf(target: Target) {
  return orgDb(env, target.organization.verified);
}

describe('課題 ID の競合と引き継ぎ', () => {
  test('設定より前に表を2回移った課題に、最初の作成日時で1つだけ番号を振る', async () => {
    const target = await createTarget();
    const workspaceId = target.workspace.id;
    const creator = target.member.userId!;
    const oldest = await createTask(target.organization, workspaceId, creator, {
      title: '最初に作った課題',
      created_at: createdAt,
    });
    const later = await createEpic(target.organization, workspaceId, creator, {
      title: '次に作った課題',
      created_at: '2026-11-02T00:00:00.000Z',
    });

    const bug = await success<{ id: string }>(call(target, taskConvert, { task_id: oldest.id, kind: 'bug' }));
    const epic = await success<{ id: string }>(
      call(target, storyConvert, { story_id: bug.id, kind: 'epic', expected_issue_type: 'bug' }),
    );
    await setPrefix(target, 'SCRUM');

    await expect(success(call(target, epicGet, { epic_id: epic.id }))).resolves.toMatchObject({
      epic: { issue_key: 'SCRUM-1' },
    });
    await expect(success(call(target, epicGet, { epic_id: later.id }))).resolves.toMatchObject({
      epic: { issue_key: 'SCRUM-2' },
    });
    const next = await createStory(target.organization, workspaceId, creator);
    await expect(success(call(target, storyGet, { story_id: next.id }))).resolves.toMatchObject({
      story: { issue_key: 'SCRUM-3' },
    });
  });

  test('種類変更が元の課題を読んだ後に接頭辞を設定しても、元の課題に付いた番号を引き継ぐ', async () => {
    const target = await createTarget();
    const workspaceId = target.workspace.id;
    const creator = target.member.userId!;
    const source = await createStory(target.organization, workspaceId, creator, { created_at: createdAt });
    const following = await createEpic(target.organization, workspaceId, creator, {
      created_at: '2026-11-02T00:00:00.000Z',
    });
    let prefixWasSet = false;
    const racing = afterFirstQuery(
      testEnv,
      (sql) => sql.includes('from "stories"') && sql.includes('as "has_children"'),
      async () => {
        await setPrefix(target, 'SCRUM');
        prefixWasSet = true;
      },
    );

    const destination = await success<{ id: string }>(
      call(target, storyConvert, { story_id: source.id, kind: 'epic' }, target.member, racing),
    );
    expect(prefixWasSet).toBe(true);
    await expect(success(call(target, epicGet, { epic_id: destination.id }))).resolves.toMatchObject({
      epic: { issue_key: 'SCRUM-1' },
    });
    await expect(success(call(target, epicGet, { epic_id: following.id }))).resolves.toMatchObject({
      epic: { issue_key: 'SCRUM-2' },
    });
    const next = await createStory(target.organization, workspaceId, creator);
    await expect(success(call(target, storyGet, { story_id: next.id }))).resolves.toMatchObject({
      story: { issue_key: 'SCRUM-3' },
    });
  });

  test('採番後に同じ D1 バッチの次の文が失敗すると、課題の行と次の番号が元に戻る', async () => {
    const target = await createTarget();
    const workspaceId = target.workspace.id;
    const creator = target.member.userId!;
    const fixture = await createTask(target.organization, workspaceId, creator);
    await setPrefix(target, 'SCRUM');

    const db = dbOf(target);
    const id = uuidv7();
    const insert = db.statement((q) => q.insertInto('tasks').values({ ...fixture, id }));
    await expect(db.batch([insert, insert])).rejects.toThrow(/UNIQUE constraint failed/);
    const rolledBack = await db.first(
      db.statement((q) =>
        q.selectFrom('tasks').select('id').where('workspace_id', '=', workspaceId).where('id', '=', id),
      ),
    );
    expect(rolledBack).toBeUndefined();

    const next = await createStory(target.organization, workspaceId, creator);
    await expect(success(call(target, storyGet, { story_id: next.id }))).resolves.toMatchObject({
      story: { issue_key: 'SCRUM-2' },
    });
  });

  test('番号の列を知らない旧版の種類変更でも、同じ課題 ID を保つ', async () => {
    const target = await createTarget();
    const workspaceId = target.workspace.id;
    const creator = target.member.userId!;
    const source = await createTask(target.organization, workspaceId, creator, { created_at: createdAt });
    await setPrefix(target, 'SCRUM');

    const db = dbOf(target);
    const destinationId = uuidv7();
    const convertedAt = '2026-11-02T00:00:00.000Z';
    // 旧版の順序: 元を論理削除し、番号を指定せず先の課題を挿入し、最後に対応表を書く。
    await db.batch([
      db.statement((q) =>
        q
          .updateTable('tasks')
          .set({ deleted_at: convertedAt })
          .where('workspace_id', '=', workspaceId)
          .where('id', '=', source.id),
      ),
      db.statement((q) =>
        q.insertInto('stories').values({
          id: destinationId,
          workspace_id: workspaceId,
          title: source.title,
          created_by: creator,
          position: 'a0',
          created_at: convertedAt,
          updated_at: convertedAt,
        }),
      ),
      db.statement((q) =>
        q.insertInto('kind_conversions').values({
          id: uuidv7(),
          workspace_id: workspaceId,
          from_kind: 'task',
          from_id: source.id,
          to_kind: 'story',
          to_id: destinationId,
          converted_by: creator,
          converted_at: convertedAt,
        }),
      ),
    ]);
    await expect(success(call(target, storyGet, { story_id: destinationId }))).resolves.toMatchObject({
      story: { issue_key: 'SCRUM-1' },
    });

    // 旧版の挿入で進んだ番号は、取り消して次の課題へまわさない。
    const next = await createStory(target.organization, workspaceId, creator);
    await expect(success(call(target, storyGet, { story_id: next.id }))).resolves.toMatchObject({
      story: { issue_key: 'SCRUM-3' },
    });
  });
});
