import { taskCreate, taskDelete, taskUpdate } from '../src/shared/operations/task/index.ts';
import { expect, test } from './fixtures.ts';
import { signIn, waitForResponses } from './helpers.ts';

test('メンバーはガントからタスクの期間を変え、読み直しても見られる', async ({ page, context, baseURL }) => {
  if (baseURL === undefined) throw new Error('baseURL が無い');
  await signIn(context, baseURL, 'trialMember');
  const headers = { Origin: new URL(baseURL).origin };
  // かぜラボのお試しチームには、他のテストが参照するタスクがない。
  const workspace_id = '019a0000-0000-7000-8000-000000000405';
  const { repeatEachIndex, retry } = test.info();
  const title = `配布日程を整える ${repeatEachIndex}-${retry}-${crypto.randomUUID().slice(0, 8)}`;
  const startOn = '2026-11-16';
  const dueOn = '2026-11-18';
  const newStartOn = '2026-11-17';
  const newDueOn = '2026-11-20';
  const created = await page.request.post(`/api/kaze/${taskCreate.name}`, {
    headers,
    data: { workspace_id, title, start_on: startOn, due_on: dueOn },
  });
  expect(created.status()).toBe(200);
  const { task } = taskCreate.output.parse(await created.json());

  try {
    const ganttUrl = `/kaze/w/${workspace_id}/gantt?week=${startOn}`;
    await page.goto(ganttUrl);
    await expect(page.getByRole('searchbox', { name: 'ガントチャートを検索' })).toHaveAttribute(
      'placeholder',
      'タイトルで探す',
    );
    const taskLink = page
      .getByRole('table', { name: 'ガントチャート' })
      .getByRole('link', { name: title, exact: true });
    const bar = page.locator(`[data-gantt-bar="${task.id}"]`);
    await expect(taskLink).toHaveAccessibleDescription(`サブタスク、${startOn}から${dueOn}`);
    await taskLink.click();

    const drawer = page.getByRole('dialog', { name: title, exact: true });
    for (const [label, value] of [
      ['開始日', newStartOn],
      ['期日', newDueOn],
    ] as const) {
      const field = drawer.getByLabel(label, { exact: true });
      const saved = waitForResponses(page, `/${taskUpdate.name}`);
      await field.fill(value);
      await field.press('Enter');
      expect((await saved).ok()).toBe(true);
    }
    await drawer.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(bar).toHaveAttribute('title', `${newStartOn}から${newDueOn}`);

    await page.reload();
    await expect(taskLink).toHaveAccessibleDescription(`サブタスク、${newStartOn}から${newDueOn}`);
    await expect(bar).toHaveAttribute('title', `${newStartOn}から${newDueOn}`);
  } finally {
    const deleted = await page.request.post(`/api/kaze/${taskDelete.name}`, {
      headers,
      data: { workspace_id, task_id: task.id },
    });
    expect.soft(deleted.status()).toBe(200);
  }
});
