import { expect, test } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { myGantt } from '../src/shared/operations/organization/my-gantt.ts';
import {
  createBoardColumn,
  createConnection,
  createMembership,
  createOrganizationHoliday,
  createSprint,
  createTask,
  createTaskSource,
  createUser,
  createWorkspace,
  uuidv7,
} from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, testEnv } from './operations/world.ts';

const app = createApp();
const range = { from: '2026-11-09', to: '2026-11-15' };
const at = '2026-11-10T00:00:00.000Z';

async function read(slug: string, token: string) {
  const response = await post(app, myGantt, { slug, token, body: range, env: testEnv });
  expect(response.status).toBe(200);
  return myGantt.output.parse(await response.json());
}

test('本人の現所属のバックログをワークスペース名順で返す', async () => {
  const { organization, workspace, otherWorkspace, member, leader, slug } = await createTarget();
  const userId = member.userId!;
  const second = await createWorkspace(organization, userId, { name: 'AA 設計' });
  const closed = await createWorkspace(organization, userId, { closed_at: at });
  const former = await createWorkspace(organization, userId);
  await createMembership(organization, second.id, userId);
  await createMembership(organization, closed.id, userId);
  await createMembership(organization, former.id, userId, { left_at: at, left_on: '2026-11-10' });

  const sprint = await createSprint(organization, second.id, { start_on: range.from, end_on: range.to });
  const column = await createBoardColumn(organization, second.id);
  const inSprint = await createTask(organization, second.id, userId, {
    assignee_user_id: userId,
    sprint_id: sprint.id,
    column_id: column.id,
    column_position: 'a0',
  });
  const openOutside = await createTask(organization, second.id, userId, {
    assignee_user_id: userId,
    due_on: '2027-01-01',
    position: 'a1',
  });
  const undated = await createTask(organization, workspace.id, userId, { assignee_user_id: userId });
  const done = await createTask(organization, workspace.id, userId, {
    assignee_user_id: userId,
    due_on: range.to,
    completed_at: at,
    completed_by: userId,
    position: 'a1',
  });
  for (const workspaceId of [otherWorkspace.id, closed.id, former.id]) {
    await createTask(organization, workspaceId, userId, { assignee_user_id: userId, due_on: range.to });
  }
  await createTask(organization, workspace.id, userId, {
    assignee_user_id: userId,
    due_on: '2026-11-08',
    completed_at: at,
    completed_by: userId,
    position: 'a2',
  });
  await createTask(organization, workspace.id, userId, { assignee_user_id: leader.userId!, position: 'a3' });
  await createTask(organization, workspace.id, userId, { assignee_user_id: userId, deleted_at: at, position: 'a4' });

  const view = await read(slug, member.token);
  expect(view.workspaces.map(({ id, tasks }) => [id, tasks.map((task) => task.id)])).toEqual([
    [second.id, [inSprint.id, openOutside.id]],
    [workspace.id, [undated.id, done.id]],
  ]);
  expect(view.workspaces[0]?.tasks[0]?.period).toEqual({
    start: { on: range.from, source: 'sprint' },
    end: { on: range.to, source: 'sprint' },
  });
  expect(view.undated_count).toBe(1);
  expect(view.has_tasks).toBe(true);
  expect(view.workspaces[1]?.tasks[1]?.completed_at).toBe(at);
});

test('完了状態が混在する行は位置順に、位置が同じ行は ID 順に並ぶ', async () => {
  const { organization, workspace, member, slug } = await createTarget();
  const userId = member.userId!;
  const [first, second] = [uuidv7(), uuidv7()].sort();
  const { id: third } = await createTask(organization, workspace.id, userId, {
    assignee_user_id: userId,
    due_on: range.to,
    position: 'a1',
  });
  await createTask(organization, workspace.id, userId, {
    id: second!,
    assignee_user_id: userId,
    due_on: range.to,
    position: 'a0',
  });
  await createTask(organization, workspace.id, userId, {
    id: first!,
    assignee_user_id: userId,
    due_on: range.to,
    completed_at: at,
    completed_by: userId,
    position: 'a0',
  });

  const view = await read(slug, member.token);
  expect(view.workspaces[0]?.tasks.map(({ id }) => id)).toEqual([first, second, third]);
});

test('取り込み元の期限と開始日が逆転した完了タスクも、両端の間にある期間で読める', async () => {
  const { organization, workspace, member, slug } = await createTarget();
  const userId = member.userId!;
  const task = await createTask(organization, workspace.id, userId, {
    assignee_user_id: userId,
    start_on: '2026-11-16',
    completed_at: at,
    completed_by: userId,
  });
  const connection = await createConnection(organization, workspace.id, userId);
  await createTaskSource(organization, workspace.id, task.id, connection.id, { source_due_on: '2026-11-08' });
  const view = await read(slug, member.token);
  expect(view.workspaces[0]?.tasks).toMatchObject([
    {
      id: task.id,
      due_on: '2026-11-08',
      period: {
        start: { on: '2026-11-16', source: 'own' },
        end: { on: '2026-11-08', source: 'own' },
      },
    },
  ]);
});

test('同じアカウントで別の slug を開くと、組織ごとに自分の担当と休日が切り替わる', async () => {
  const first = await createTarget();
  const second = await createTarget();
  const foreignUser = await createUser(second.organization, {
    account_id: first.member.accountId,
    login_provider: first.member.login.provider,
    login_subject: first.member.login.subject,
  });
  await createMembership(second.organization, second.workspace.id, foreignUser.id);
  expect(await read(second.slug, first.member.token)).toMatchObject({ has_tasks: false, workspaces: [] });

  for (const [target, userId] of [
    [first, first.member.userId!],
    [second, foreignUser.id],
  ] as const) {
    await createTask(target.organization, target.workspace.id, userId, {
      assignee_user_id: userId,
      title: target.slug,
      start_on: range.from,
      due_on: range.to,
    });
    await createOrganizationHoliday(target.organization, userId, { holiday_on: range.from, name: target.slug });
  }
  for (const target of [first, second]) {
    const view = await read(target.slug, first.member.token);
    expect(view.workspaces).toMatchObject([{ id: target.workspace.id, tasks: [{ title: target.slug }] }]);
    expect(view.holidays).toEqual([{ holiday_on: range.from, name: target.slug }]);
  }
});
