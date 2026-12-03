import { categoryCreate } from '../src/shared/operations/definition/category.ts';
import {
  sprintClose,
  sprintCreate,
  sprintStart,
  sprintTaskAdd,
  taskColumnMove,
} from '../src/shared/operations/sprint/index.ts';
import { completionList, taskComplete, taskCreate } from '../src/shared/operations/task/index.ts';
import { workspaceCreate } from '../src/shared/operations/workspace/workspace-create.ts';
import { expect, test } from './fixtures.ts';
import { chooseRowAction, expectBoardHeading, openSprintPopover, signIn, waitForResponses } from './helpers.ts';
import {
  createJourneyWorkspace,
  joinJourneyWorkspace,
  JOURNEY_MEMBER,
  JOURNEY_ORG,
} from './workspace-journey-fixtures.ts';

test('リーダーはスプリントを始め、カードを動かして完了にし、残りを次へ持ち越す', async ({ page, context, baseURL }) => {
  if (baseURL === undefined) throw new Error('baseURL が無い');
  await signIn(context, baseURL, 'admin');
  const headers = { Origin: new URL(baseURL).origin };
  async function post(name: string, data: object): Promise<unknown> {
    const response = await page.request.post(`/api/aoba/${name}`, { headers, data });
    expect(response.status(), name).toBe(200);
    return response.json();
  }

  const { repeatEachIndex, retry } = test.info();
  const { workspace_id } = workspaceCreate.output.parse(
    await post(workspaceCreate.name, {
      name: `スプリントの開始と持ち越し ${repeatEachIndex}-${retry}`,
      timezone: 'Asia/Tokyo',
      leader_user_id: '019a0000-0000-7000-8000-000000000301',
    }),
  );
  const current = '配布の準備';
  const next = '配布後の確認';
  const done = '手順を確認する';
  const remaining = '問い合わせの返事を書く';
  // 最終日を過ぎたスプリントは開始できないため、将来の重ならない期間を使う。
  const { sprint } = sprintCreate.output.parse(
    await post(sprintCreate.name, { workspace_id, start_on: '2099-03-01', length: 14, name: current }),
  );
  await post(sprintCreate.name, { workspace_id, start_on: '2099-03-15', length: 14, name: next });
  const taskIds = [];
  for (const title of [done, remaining]) {
    const { task } = taskCreate.output.parse(await post(taskCreate.name, { workspace_id, title }));
    taskIds.push(task.id);
  }
  await post(sprintTaskAdd.name, { workspace_id, sprint_id: sprint.id, task_ids: taskIds });

  await page.goto(`/aoba/w/${workspace_id}/plan`);
  await page.getByRole('button', { name: `始める: スプリント「${current}」`, exact: true }).click();
  const startDialog = page.getByRole('dialog', { name: 'スプリントを始める' });
  const started = waitForResponses(page, `/${sprintStart.name}`);
  await startDialog.getByRole('button', { name: '始める', exact: true }).click();
  expect((await started).ok()).toBe(true);
  await expect(startDialog).toBeHidden();

  await page.getByRole('link', { name: 'ボード', exact: true }).click();
  await expectBoardHeading(page, current);
  await expect(page.getByRole('searchbox', { name: 'ボードを検索' })).toHaveAttribute(
    'placeholder',
    'タイトル・課題 ID で探す',
  );
  const cardIn = (column: string) =>
    page.getByRole('region', { name: column, exact: true }).getByRole('article', { name: done, exact: true });
  await expect(cardIn('未着手')).toBeVisible();
  for (const column of ['作業中', 'レビュー']) {
    const moved = waitForResponses(page, `/${taskColumnMove.name}`);
    await chooseRowAction(page, done, '次の列へ');
    expect((await moved).ok()).toBe(true);
    await page.reload();
    await expect(cardIn(column)).toBeVisible();
  }
  const completed = waitForResponses(page, `/${taskComplete.name}`);
  await chooseRowAction(page, done, '完了の列へ（完了にする）');
  expect((await completed).ok()).toBe(true);
  await expect(cardIn('完了')).toBeVisible();

  await (await openSprintPopover(page)).getByRole('button', { name: /^終える: / }).click();
  const closeDialog = page.getByRole('dialog', { name: 'スプリントを終える' });
  await closeDialog.getByRole('radio', { name: /^スプリント「配布後の確認.*へ持ち越す/ }).check();
  const closed = waitForResponses(page, `/${sprintClose.name}`);
  await closeDialog.getByRole('button', { name: '終える', exact: true }).click();
  expect((await closed).ok()).toBe(true);
  await expect(page.getByText('進行中のスプリントはありません', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: '計画', exact: true }).click();
  const nextLane = page.locator('.lane').filter({ has: page.locator('.lane-title', { hasText: next }) });
  await expect(nextLane.locator('.lane-row a')).toHaveText([remaining]);
  await expect(page.locator('.lane-title', { hasText: current })).toHaveCount(0);
});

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
  await monthInput.press('Enter');
  await expect(page).toHaveURL(/[?&]month=2000-01(?:&|$)/);
  await expect(page.getByText('この条件の完了の記録はありません')).toBeVisible();
  await expect(total.getByRole('cell')).toHaveText(['0', '0']);
});
