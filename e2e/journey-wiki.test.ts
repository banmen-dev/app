import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { signIn, waitForResponses } from './helpers.ts';

async function deletePage(page: Page): Promise<void> {
  await page.getByRole('button', { name: '消す', exact: true }).click();
  const deleted = waitForResponses(page, '/org-wiki-delete');
  await page.getByRole('dialog', { name: 'ページを消す' }).getByRole('button', { name: '消す', exact: true }).click();
  expect((await deleted).ok()).toBe(true);
}

test('Wiki のページを作り、編集して親を移し、検索結果から開いて消す', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  await page.goto('/aoba/wiki');
  const suffix = crypto.randomUUID().slice(0, 8);
  const parentTitle = `作業手順 ${suffix}`;
  const title = `確認手順 ${suffix}`;
  const revisedBody = `公開前の確認 ${suffix}`;
  const heading = (name: string) => page.getByRole('heading', { level: 2, name, exact: true });

  for (const name of [parentTitle, title]) {
    await page.getByRole('button', { name: 'ページを足す', exact: true }).click();
    await page.getByLabel('題', { exact: true }).fill(name);
    await page.getByLabel('本文', { exact: true }).fill('作業の準備');
    await page.getByRole('button', { name: '保存する', exact: true }).click();
    await expect(heading(name)).toBeVisible();
  }
  const pageUrl = page.url();

  await page.getByRole('button', { name: '編集する', exact: true }).click();
  await page.getByLabel('本文', { exact: true }).fill(revisedBody);
  await page.getByRole('button', { name: '保存する', exact: true }).click();
  await expect(page.getByText(revisedBody, { exact: true })).toBeVisible();

  await page.getByRole('button', { name: '親を移す', exact: true }).click();
  const move = page.getByRole('dialog', { name: `「${title}」の親を移す` });
  await move.getByRole('combobox').selectOption({ label: parentTitle });
  const moved = waitForResponses(page, '/org-wiki-move');
  await move.getByRole('button', { name: '移す', exact: true }).click();
  expect((await moved).ok()).toBe(true);

  await page.goto('/aoba/wiki');
  const search = page.getByRole('searchbox', { name: 'Wiki の題と本文を探す' });
  await search.fill(revisedBody);
  const results = page.getByRole('navigation', { name: 'Wiki の検索結果' });
  await results.getByRole('link', { name: new RegExp(`^${title}`) }).click();
  await expect(page).toHaveURL(pageUrl);
  await expect(page.getByText(revisedBody, { exact: true })).toBeVisible();
  const parent = page.getByRole('navigation', { name: 'ページの道筋' }).getByRole('link', { name: parentTitle });
  await expect(parent).toBeVisible();

  await deletePage(page);
  await expect(heading(parentTitle)).toBeVisible();
  await deletePage(page);
  await expect(page).toHaveURL('/aoba/wiki');
  await page.reload();
  await search.fill(revisedBody);
  await expect(page.getByText('当たるページはありません。語を変えて探してください。', { exact: true })).toBeVisible();
});
