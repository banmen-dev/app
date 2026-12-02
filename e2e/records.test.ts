import { categoryCreate } from '../src/shared/operations/definition/category.ts';
import { completionList } from '../src/shared/operations/task/completion-list.ts';
import { taskComplete } from '../src/shared/operations/task/task-complete.ts';
import { taskCreate } from '../src/shared/operations/task/task-create.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';
import {
  createJourneyWorkspace,
  joinJourneyWorkspace,
  JOURNEY_MEMBER,
  JOURNEY_ORG,
} from './workspace-journey-fixtures.ts';

test('完了の記録をタブから開き、月の種類、区分、月を切り替える', async ({ page, context, browser, baseURL }) => {
  if (!baseURL) throw new Error('baseURL が無い');
  await signIn(context, baseURL, 'journeyMember');
  const origin = new URL(baseURL).origin;
  const writer = await browser.newContext();
  let workspace_id: string;
  let month: string;
  try {
    await signIn(writer, baseURL, 'journeyAdmin');
    workspace_id = await createJourneyWorkspace(writer, origin, '完了の記録を確かめる');
    await signIn(writer, baseURL, 'journeyLeader');
    await joinJourneyWorkspace(writer, context, origin, workspace_id, JOURNEY_MEMBER);
    async function post(name: string, data: object): Promise<unknown> {
      const response = await writer.request.post(`${origin}/api/${JOURNEY_ORG}/${name}`, {
        headers: { Origin: origin },
        data,
      });
      expect(response.status(), name).toBe(200);
      return response.json();
    }
    const { category } = categoryCreate.output.parse(
      await post(categoryCreate.name, {
        workspace_id,
        name: '月ごとの保守',
        is_billed_monthly: true,
      }),
    );
    for (const [title, points, category_id] of [
      ['請求を確認する', 5, category.id],
      ['手順を確認する', 3, undefined],
    ] as const) {
      const { task } = taskCreate.output.parse(
        await post(taskCreate.name, { workspace_id, title, points, category_id }),
      );
      await post(taskComplete.name, { workspace_id, task_id: task.id });
    }
    ({ month } = completionList.output.parse(await post(completionList.name, { workspace_id })));
  } finally {
    await writer.close();
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${JOURNEY_ORG}/w/${workspace_id}`);
  const nav = page.getByRole('navigation', { name: 'ワークスペースの画面' });
  const tab = nav.getByRole('link', { name: '完了の記録', exact: true });
  const more = nav.getByRole('button', { name: /^その他/ });
  await expect(tab.or(more).first()).toBeVisible();
  if (!(await tab.isVisible())) await more.click();
  await tab.click();
  const records = page.getByRole('table', { name: '完了の記録' });
  const summary = page.getByRole('table', { name: '区分ごとの集計' });
  const total = summary.getByRole('row', { name: /^合計/ });
  await expect(records.getByRole('cell', { name: '請求を確認する' })).toBeVisible();
  await expect(records.getByRole('cell', { name: '手順を確認する' })).toBeVisible();
  await expect(total.getByRole('cell')).toHaveText(['2', '8']);
  await expect(summary.getByRole('row', { name: /^月ごとの保守/ }).getByRole('cell')).toHaveText(['1', '5']);

  await page.getByRole('radio', { name: '計上月' }).check();
  await expect(records.getByRole('cell', { name: '手順を確認する' })).toHaveCount(0);
  await expect(total.getByRole('cell')).toHaveText(['1', '5']);

  await page.getByRole('radio', { name: '完了した月' }).check();
  await expect(records.getByRole('cell', { name: '手順を確認する' })).toBeVisible();
  await page.getByRole('combobox', { name: '区分' }).selectOption('none');
  await expect(records.getByRole('cell', { name: '請求を確認する' })).toHaveCount(0);
  await expect(total.getByRole('cell')).toHaveText(['1', '3']);

  const monthInput = page.getByLabel('月', { exact: true });
  await expect(monthInput).toHaveValue(month);
  await monthInput.fill('2000-01');
  await monthInput.press('Tab');
  await expect(page.getByText('この条件の完了の記録はありません')).toBeVisible();
  await expect(total.getByRole('cell')).toHaveText(['0', '0']);
});
