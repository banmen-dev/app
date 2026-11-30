import { ganttView } from '../src/shared/operations/task/gantt-view.ts';
import { taskCreate } from '../src/shared/operations/task/task-create.ts';
import { workspaceCreate } from '../src/shared/operations/workspace/workspace-create.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';

test('作ったタスクの開始日と期日をガントの読み取り API で確認できる', async ({ page, context, baseURL }) => {
  if (baseURL === undefined) throw new Error('baseURL が無い');
  await signIn(context, baseURL, 'admin');
  const headers = { Origin: new URL(baseURL).origin };
  const workspace = await page.request.post(`/api/aoba/${workspaceCreate.name}`, {
    headers,
    data: {
      name: 'ガントの読み取りを確かめる',
      timezone: 'Asia/Tokyo',
      leader_user_id: '019a0000-0000-7000-8000-000000000301',
    },
  });
  expect(workspace.status()).toBe(200);
  const { workspace_id } = workspaceCreate.output.parse(await workspace.json());
  const created = await page.request.post(`/api/aoba/${taskCreate.name}`, {
    headers,
    data: { workspace_id, title: '見積もりを送る', start_on: '2026-11-09', due_on: '2026-11-11' },
  });
  expect(created.status()).toBe(200);
  const { task } = taskCreate.output.parse(await created.json());

  const response = await page.request.post(`/api/aoba/${ganttView.name}`, {
    headers,
    data: { workspace_id, from: '2026-11-10', to: '2026-11-10' },
  });
  expect(response.status()).toBe(200);
  const view = ganttView.output.parse(await response.json());
  expect(view.tasks).toMatchObject([
    {
      id: task.id,
      period: {
        start: { on: '2026-11-09', source: 'own' },
        end: { on: '2026-11-11', source: 'own' },
      },
    },
  ]);
});
