import { taskComplete, taskCreate, taskDelete } from '../src/shared/operations/task/index.ts';
import { expect, test } from './fixtures.ts';
import { signIn, waitForResponses } from './helpers.ts';

test('メンバーは今日やることに出た自分のタスクを完了にできる', async ({ page, context, baseURL }) => {
  if (baseURL === undefined) throw new Error('baseURL が無い');
  await signIn(context, baseURL, 'trialMember');
  const headers = { Origin: new URL(baseURL).origin };
  // かぜラボでは既存の E2E がバックログや今日やることの件数を数えない。
  const workspace_id = '019a0000-0000-7000-8000-000000000405';
  const { repeatEachIndex, retry } = test.info();
  const title = `問い合わせの返事を書く ${repeatEachIndex}-${retry}-${crypto.randomUUID().slice(0, 8)}`;
  const created = await page.request.post(`/api/kaze/${taskCreate.name}`, {
    headers,
    data: {
      workspace_id,
      title,
      assignee_user_id: '019a0000-0000-7000-8000-000000000315',
      due_on: '2026-01-01',
    },
  });
  expect(created.status()).toBe(200);
  const { task } = taskCreate.output.parse(await created.json());

  try {
    await page.goto('/kaze');
    const complete = page
      .getByRole('region', { name: '期日切れ', exact: true })
      .getByRole('button', { name: `完了にする: ${title}`, exact: true });
    const done = page.getByRole('region', { name: '今日の完了', exact: true }).getByText(title, { exact: true });
    await expect(complete).toBeVisible();
    const completed = waitForResponses(page, `/${taskComplete.name}`);
    await complete.click();
    expect((await completed).ok()).toBe(true);
    await expect(done).toBeVisible();

    await page.reload();
    await expect(done).toBeVisible();
    await expect(complete).toHaveCount(0);
  } finally {
    const deleted = await page.request.post(`/api/kaze/${taskDelete.name}`, {
      headers,
      data: { workspace_id, task_id: task.id },
    });
    expect.soft(deleted.status()).toBe(200);
  }
});
