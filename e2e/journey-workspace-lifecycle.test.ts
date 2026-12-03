import { expect, test } from './fixtures.ts';
import { addStoryRow, addTaskRow, signIn, waitForResponses } from './helpers.ts';

test('管理者がワークスペースを作成し、終了してから再開する', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
  const { repeatEachIndex, retry } = test.info();
  const name = `運用確認チーム ${repeatEachIndex}-${retry}`;
  const backlog = page.getByRole('heading', { level: 1, name: 'バックログ' });
  const readOnly = page.getByText('に終了しました。読み取り専用です。', { exact: false });
  const addTask = page.getByRole('textbox', { name: 'サブタスクを足す', exact: true });

  await page.goto('/aoba/admin');
  await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
  const form = page.getByRole('dialog', { name: 'ワークスペースを作る' });
  await expect(form.getByRole('combobox')).toBeEnabled();
  await form.getByLabel('名前', { exact: true }).fill(name);
  await form.getByRole('button', { name: '作る', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'ワークスペースを作りました' })
    .getByRole('button', { name: '開く', exact: true })
    .click();
  await expect(backlog).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'パンくず' }).getByRole('link', { name, exact: true }),
  ).toBeVisible();
  const workspaceUrl = page.url();

  await page.goto('/aoba/admin');
  const row = page.getByRole('table', { name: 'ワークスペースの一覧' }).getByRole('row', { name: new RegExp(name) });
  const end = `「${name}」を終了する`;
  await row.getByRole('button', { name: end, exact: true }).click();
  await page
    .getByRole('dialog', { name: `「${name}」を終了しますか？` })
    .getByRole('button', { name: end, exact: true })
    .click();
  await expect(row.getByRole('button', { name: `「${name}」を再開する` })).toBeVisible();
  await page.goto(workspaceUrl);
  await expect(readOnly).toBeVisible();
  await expect(addTask).toBeHidden();

  await page.goto('/aoba/admin');
  await row.getByRole('button', { name: `「${name}」を再開する` }).click();
  await expect(row.getByRole('button', { name: end, exact: true })).toBeVisible();
  await page.goto(workspaceUrl);
  await expect(backlog).toBeVisible();
  await expect(readOnly).toBeHidden();
  await expect(addTask).toBeVisible();

  const existing = '入力項目を見直す';
  await addTaskRow(page, existing);
  const prefix = [...new URL(workspaceUrl).pathname.slice(-8)]
    .map((hex) => String.fromCharCode(65 + Number.parseInt(hex, 16)))
    .join('');
  await page.goto(`${workspaceUrl}/settings`);
  await page.getByRole('textbox', { name: '接頭辞', exact: true }).fill(prefix);
  await page.getByRole('button', { name: '設定を確認する', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '課題 ID の接頭辞を設定しますか？' });
  const saved = waitForResponses(page, '/workspace-issue-prefix-set');
  await confirm.getByRole('button', { name: '接頭辞を設定する', exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.getByRole('note', { name: '接頭辞', exact: true })).toHaveText(prefix);
  await expect(page.getByText('課題 ID の接頭辞を設定しました。', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '接頭辞', exact: true })).toHaveCount(0);

  await test.step('再開したワークスペースで換算比率を予約する', async () => {
    const section = page.getByRole('region', { name: 'ポイントの換算' });
    const current = section.getByText('現在は 1 ポイントあたり 4 時間です。');
    await expect(current).toBeVisible();
    const month = section.getByLabel('適用を始める月', { exact: true });
    await expect(month).toHaveValue(/^\d{4}-\d{2}$/);
    const nextMonth = await month.inputValue();
    const hours = section.getByLabel('1 ポイントあたり（時間）');
    await hours.fill('0');
    await section.getByRole('button', { name: '換算比率を保存する' }).click();
    await expect(section.getByRole('alert')).toHaveText('0 より大きい時間を入力してください。');
    await hours.fill('2.5');
    await section.getByRole('button', { name: '換算比率を保存する' }).click();
    const scheduled = section.getByRole('row', { name: new RegExp(nextMonth) });
    await expect(scheduled).toContainText('2.5 時間');
    await page.reload();
    await expect(scheduled).toContainText('適用予定');
    await expect(current).toBeVisible();
  });

  await page.goto(workspaceUrl);
  await expect(page.locator(`[data-issue-key="${prefix}-1"]`)).toBeVisible();
  const created = `${prefix}-1 の確認手順を更新する`;
  await addTaskRow(page, created);
  await expect(page.locator(`[data-issue-key="${prefix}-2"]`)).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'タイトル・課題 ID で探す' });
  await search.fill(`${prefix.toLowerCase()}-1`);
  await search.press('Enter');
  const result = page.getByRole('link', { name: existing, exact: true });
  await expect(result).toBeVisible();
  await expect(result).toHaveAccessibleDescription(`サブタスク 課題 ID ${prefix}-1`);
  await expect(page.getByRole('link', { name: created, exact: true })).toBeVisible();
  await expect(result).toHaveCount(1);
  const typeFilter = page.getByRole('combobox', { name: '課題の種類', exact: true });
  if (!(await typeFilter.isVisible())) await page.getByRole('button', { name: '絞り込み', exact: true }).click();
  await typeFilter.selectOption('bug');
  const direct = page.getByRole('region', { name: '課題 ID の完全一致', exact: true });
  await expect(direct.locator(`[data-issue-key="${prefix}-1"]`)).toBeVisible();
  await expect(page.getByRole('link', { name: created, exact: true })).toHaveCount(0);
  await direct.getByRole('link', { name: existing, exact: true }).click();
  await expect(
    page.getByRole('dialog', { name: existing, exact: true }).locator(`[data-issue-key="${prefix}-1"]`),
  ).toBeVisible();

  await page.goto(workspaceUrl);
  const story = '利用者が確認手順を読める';
  await addStoryRow(page, story);
  await page.goto(`${workspaceUrl}?q=${prefix}-3&issueType=story`);
  await expect(page.getByRole('link', { name: story, exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '件に絞りました' })).toHaveText('1 件に絞りました');
});
