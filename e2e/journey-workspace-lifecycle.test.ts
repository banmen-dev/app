import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';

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
});
