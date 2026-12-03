import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { insertNotifications, orgDb, previousStatementChanged } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import {
  notificationList,
  notificationRead,
  notificationReadAll,
  notificationUnreadCount,
} from '../src/shared/operations/notification.ts';
import { storyConvert } from '../src/shared/operations/story/index.ts';
import { taskConvert } from '../src/shared/operations/task/index.ts';
import { afterFirstQuery } from './auth/helpers.ts';
import { AT, createTask, createUser, uuidv7 } from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);

async function add(target: Target, userId = target.admin.userId!, readAt: string | null = null) {
  const id = uuidv7();
  const db = orgDb(env, target.organization.verified);
  await db.batch([
    db.statement((q) =>
      q.insertInto('notifications').values({
        id,
        user_id: userId,
        kind: 'attachment_quota_warning',
        payload_json: JSON.stringify({ used_bytes: 900, quota_bytes: 1000 }),
        read_at: readAt,
        created_at: AT,
      }),
    ),
  ]);
  return id;
}

async function list(target: Target, input = {}) {
  const response = await post(app, notificationList, { slug: target.slug, token: target.admin.token, body: input });
  expect(response.status).toBe(200);
  return notificationList.output.parse(await response.json());
}

describe('本人の通知', () => {
  test('組織に入った直後に本人が無効化されたら、一括既読を保存しない', async () => {
    const target = await createTarget();
    const id = await add(target);
    const db = orgDb(env, target.organization.verified);
    const racing = afterFirstQuery(
      env,
      (sql) => sql.startsWith('select "id", "is_admin", "disabled_at", "credentials_not_before" from "users"'),
      async () => {
        await db.batch([
          db.statement((q) =>
            q
              .updateTable('users')
              .set({ disabled_at: AT })
              .where('id', '=', target.admin.userId!)
              .where('organization_id', '=', target.organization.id),
          ),
        ]);
      },
    );
    const response = await post(app, notificationReadAll, {
      slug: target.slug,
      token: target.admin.token,
      body: {},
      env: racing,
    });
    expect(response.status).toBe(404);
    const saved = await db.rows(
      db.statement((q) =>
        q
          .selectFrom('notifications')
          .select('read_at')
          .where('id', '=', id)
          .where('user_id', '=', target.admin.userId!),
      ),
    );
    expect(saved).toEqual([{ read_at: null }]);
  });

  test('同じ組織の本人宛てだけを、一覧のページをまたいですべて既読にできる', async () => {
    const target = await createTarget();
    const other = await createTarget();
    const elsewhere = await createUser(other.organization, {
      account_id: target.member.accountId,
      login_provider: target.member.login.provider,
      login_subject: target.member.login.subject,
      is_admin: 1,
    });
    const userId = target.member.userId!;
    const db = orgDb(env, target.organization.verified);
    await db.batch(
      Array.from({ length: 51 }, () =>
        db.statement((q) =>
          q.insertInto('notifications').values({ id: uuidv7(), user_id: userId, kind: 'assigned', created_at: AT }),
        ),
      ),
    );
    const alreadyRead = await add(target, userId, AT);
    await add(target);
    await add(other, elsewhere.id);

    const memberList = async (slug: string, body = {}) => {
      const response = await post(app, notificationList, { slug, token: target.member.token, body });
      expect(response.status).toBe(200);
      return notificationList.output.parse(await response.json());
    };
    const unread = await memberList(target.slug, { unread_only: true });
    expect(unread.unread_count).toBe(51);
    expect(unread.next).not.toBeNull();
    expect(unread.notifications).toHaveLength(50);

    const readAll = async () => {
      const response = await post(app, notificationReadAll, {
        slug: target.slug,
        token: target.member.token,
        body: {},
      });
      expect(response.status).toBe(200);
      return notificationReadAll.output.parse(await response.json());
    };
    const saved = await readAll();
    expect(saved.unread_count).toBe(0);
    expect(await memberList(target.slug, { unread_only: true })).toEqual({
      notifications: [],
      next: null,
      unread_count: 0,
    });
    expect((await readAll()).unread_count).toBe(0);

    const first = await memberList(target.slug);
    const second = await memberList(target.slug, { before: first.next });
    const all = [...first.notifications, ...second.notifications];
    expect(all).toHaveLength(52);
    for (const row of all) expect(row.read_at).toBe(row.id === alreadyRead ? AT : saved.read_at);
    expect((await list(target)).unread_count).toBe(1);
    expect((await memberList(other.slug)).unread_count).toBe(1);
  });

  test('件数だけを取得すると未読の本人宛てだけを数える', async () => {
    const target = await createTarget();
    const other = await createTarget();
    const count = async () => {
      const response = await post(app, notificationUnreadCount, {
        slug: target.slug,
        token: target.admin.token,
        body: {},
      });
      expect(response.status).toBe(200);
      return response.json();
    };
    await expect(count()).resolves.toEqual({ unread_count: 0 });
    await add(target);
    await add(target, target.admin.userId!, AT);
    await add(target, target.member.userId!);
    await add(other);
    await expect(count()).resolves.toEqual({ unread_count: 1 });
  });

  test('自分宛てだけを返し、未読の総数はページと絞り込みに依存しない', async () => {
    const target = await createTarget();
    const other = await createTarget();
    const unread = await add(target);
    const read = await add(target, target.admin.userId!, AT);
    await add(target, target.member.userId!);
    await add(other);
    const all = await list(target);
    expect(all.notifications.map((row) => row.id).sort()).toEqual([unread, read].sort());
    expect(all.unread_count).toBe(1);
    expect(all.notifications[0].payload).toEqual({ used_bytes: 900, quota_bytes: 1000 });
    const filtered = await list(target, { unread_only: true });
    expect(filtered.notifications.map((row) => row.id)).toEqual([unread]);
    expect(filtered.next).toBeNull();
  });

  test('同じ時刻の51件を重複や取りこぼしなく読む', async () => {
    const target = await createTarget();
    const ids: string[] = [];
    for (let i = 0; i < 51; i++) ids.push(await add(target));
    const first = await list(target);
    expect(first.notifications).toHaveLength(50);
    expect(first.unread_count).toBe(51);
    expect(first.next).not.toBeNull();
    const second = await list(target, { before: first.next });
    expect(second.notifications).toHaveLength(1);
    expect(second.next).toBeNull();
    expect([...first.notifications, ...second.notifications].map((row) => row.id).sort()).toEqual(ids.sort());
  });

  test('出来事と同じ batch で通知を書き、種類ごとの payload を本人だけに返す', async () => {
    const target = await createTarget();
    const other = await createTarget();
    const db = orgDb(env, target.organization.verified);
    const task = await createTask(target.organization, target.workspace.id, target.member.userId!);
    const assignedId = uuidv7();
    const credentialId = uuidv7();
    const foreignId = uuidv7();
    const updateTask = db.statement((q) =>
      q
        .updateTable('tasks')
        .set({ assignee_user_id: target.admin.userId! })
        .where('workspace_id', '=', target.workspace.id)
        .where('id', '=', task.id),
    );
    const assigned = insertNotifications(
      db,
      [[target.admin.userId!, assignedId]],
      {
        kind: 'assigned',
        payload: {},
        workspace_id: target.workspace.id,
        task_id: task.id,
        created_at: AT,
      },
      () => previousStatementChanged,
    );
    const [updated, sent] = await db.batch([
      updateTask,
      assigned,
      insertNotifications(
        db,
        [
          [target.admin.userId!, credentialId],
          [other.admin.userId!, foreignId],
        ],
        {
          kind: 'credential_expiring',
          payload: { expires_on: '2026-12-31' },
          created_at: AT,
        },
      ),
    ]);
    expect(updated.changes).toBe(1);
    expect(sent.changes).toBe(1);
    expect((await db.batch([updateTask, assigned]))[1].changes).toBe(0);
    const rows = (await list(target)).notifications;
    expect(rows).toHaveLength(2);
    const assignedRow = rows.find((row) => row.id === assignedId);
    expect(assignedRow?.payload).toEqual({});
    expect(assignedRow).toMatchObject({
      kind: 'assigned',
      issue: { id: task.id, kind: 'task', workspace_id: target.workspace.id },
    });
    expect(rows.find((row) => row.id === credentialId)).toMatchObject({
      kind: 'credential_expiring',
      payload: { expires_on: '2026-12-31' },
    });
    expect((await list(other)).notifications).toEqual([]);
    const foreignRead = await post(app, notificationRead, {
      slug: other.slug,
      token: other.admin.token,
      body: { id: assignedId },
    });
    expect(foreignRead.status).toBe(404);
  });

  test('出来事の更新が0件なら同じ batch の通知も書かない', async () => {
    const target = await createTarget();
    const db = orgDb(env, target.organization.verified);
    const [event, notification] = await db.batch([
      db.statement((q) =>
        q
          .updateTable('tasks')
          .set({ assignee_user_id: target.admin.userId! })
          .where('workspace_id', '=', target.workspace.id)
          .where('id', '=', uuidv7()),
      ),
      insertNotifications(
        db,
        [[target.admin.userId!, uuidv7()]],
        {
          kind: 'assigned',
          payload: {},
          workspace_id: target.workspace.id,
          created_at: AT,
        },
        () => previousStatementChanged,
      ),
    ]);
    expect(event.changes).toBe(0);
    expect(notification.changes).toBe(0);
    expect((await list(target)).notifications).toEqual([]);
  });

  test('課題が付いた通知は、所属中か管理できる同じ組織の課題だけを表示する', async () => {
    const target = await createTarget();
    const other = await createTarget();
    const task = await createTask(target.organization, target.workspace.id, target.member.userId!, { title: '課題' });
    const hidden = await createTask(target.organization, target.otherWorkspace.id, target.bystander.userId!);
    const foreign = await createTask(other.organization, other.workspace.id, other.member.userId!);
    const db = orgDb(env, target.organization.verified);
    await db.batch([
      db.statement((q) =>
        q
          .updateTable('workspaces')
          .set({ issue_prefix: 'SCRUM' })
          .where('id', '=', target.workspace.id)
          .where('organization_id', '=', target.organization.id),
      ),
    ]);

    const visible = uuidv7();
    const inaccessible = uuidv7();
    const outside = uuidv7();
    const mismatched = uuidv7();
    const admin = uuidv7();
    await db.batch([
      db.statement((q) =>
        q.insertInto('notifications').values([
          {
            id: visible,
            user_id: target.member.userId!,
            workspace_id: target.workspace.id,
            task_id: task.id,
            kind: 'assigned',
            created_at: AT,
          },
          {
            id: inaccessible,
            user_id: target.member.userId!,
            workspace_id: target.otherWorkspace.id,
            task_id: hidden.id,
            kind: 'assigned',
            created_at: AT,
          },
          {
            id: outside,
            user_id: target.member.userId!,
            workspace_id: other.workspace.id,
            task_id: foreign.id,
            kind: 'assigned',
            created_at: AT,
          },
          {
            id: mismatched,
            user_id: target.member.userId!,
            workspace_id: target.workspace.id,
            task_id: hidden.id,
            kind: 'assigned',
            created_at: AT,
          },
          {
            id: admin,
            user_id: target.admin.userId!,
            workspace_id: target.workspace.id,
            task_id: task.id,
            kind: 'assigned',
            created_at: AT,
          },
        ]),
      ),
    ]);

    const response = await post(app, notificationList, { slug: target.slug, token: target.member.token, body: {} });
    expect(response.status).toBe(200);
    const rows = new Map(
      notificationList.output.parse(await response.json()).notifications.map((row) => [row.id, row]),
    );
    const issue = {
      id: task.id,
      kind: 'task',
      workspace_id: target.workspace.id,
      title: '課題',
      issue_key: 'SCRUM-1',
    };
    expect(rows.get(visible)?.issue).toEqual(issue);
    for (const id of [inaccessible, outside, mismatched]) {
      expect(rows.get(id)).toBeDefined();
      expect(rows.get(id)?.issue).toBeUndefined();
    }
    expect((await list(target)).notifications.find((row) => row.id === admin)?.issue).toEqual(issue);
    const convert = await post(app, taskConvert, {
      slug: target.slug,
      token: target.admin.token,
      body: { workspace_id: target.workspace.id, task_id: task.id, kind: 'bug' },
    });
    expect(convert.status).toBe(200);
    const bug = taskConvert.output.parse(await convert.json());
    expect((await list(target)).notifications.find((row) => row.id === admin)?.issue).toEqual({
      ...issue,
      id: bug.id,
      kind: 'story',
      issue_type: 'bug',
    });
    const convertAgain = await post(app, storyConvert, {
      slug: target.slug,
      token: target.admin.token,
      body: { workspace_id: target.workspace.id, story_id: bug.id, kind: 'epic' },
    });
    expect(convertAgain.status).toBe(200);
    const epic = storyConvert.output.parse(await convertAgain.json());
    expect((await list(target)).notifications.find((row) => row.id === admin)?.issue).toEqual({
      ...issue,
      id: epic.id,
      kind: 'epic',
    });
  });

  test('自分の通知だけ既読にでき、再実行で日時を変えない', async () => {
    const target = await createTarget();
    const other = await createTarget();
    const id = await add(target);
    const remaining = await add(target);
    const read = (value: string) =>
      post(app, notificationRead, {
        slug: target.slug,
        token: target.admin.token,
        body: { id: value },
      });
    const first = await read(id);
    expect(first.status).toBe(200);
    const result = notificationRead.output.parse(await first.json());
    expect(result.unread_count).toBe(1);
    const again = await read(id);
    expect(await again.json()).toEqual(result);
    expect((await list(target, { unread_only: true })).notifications.map((row) => row.id)).toEqual([remaining]);
    for (const inaccessible of [await add(target, target.member.userId!), await add(other), uuidv7()]) {
      expect((await read(inaccessible)).status).toBe(404);
    }
  });
});
