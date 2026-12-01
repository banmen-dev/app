import { operationPath } from '../src/shared/operations/define.ts';
import { sourcePayloadSettingUpdate } from '../src/shared/operations/organization/index.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';
import { routeOperation } from './operations.ts';

const slug = 'aoba';

test.afterEach(async ({ context, baseURL }) => {
  const response = await context.request.post(operationPath(sourcePayloadSettingUpdate, slug), {
    data: { stores_source_payload: false },
    headers: { Origin: new URL(baseURL!).origin },
  });
  expect(response.ok()).toBe(true);
});

test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
});

test('管理者が取り込み元の応答の保存を切り替え、開き直して設定を確かめる', async ({ page }) => {
  await page.goto('/aoba/admin');

  const setting = page.getByRole('region', { name: '取り込み元の応答の保存' });
  const off = setting.getByRole('radio', { name: '保存しない' });
  const on = setting.getByRole('radio', { name: '保存する', exact: true });
  const save = setting.getByRole('button', { name: '設定を保存する' });

  await expect(off).toBeChecked();
  await expect(save).toBeDisabled();
  await expect(setting).toContainText('次に同期した項目から');
  await expect(setting).toContainText('次の定期処理で、保存済みの応答の消去を始めます');
  await expect(setting).toContainText('保存する設定に戻しても、消去は取り消せません');

  await on.check();
  await save.click();
  await expect(setting.getByText('設定を保存しました')).toBeVisible();
  await page.reload();
  await expect(on).toBeChecked();
  await expect(save).toBeDisabled();

  await off.check();
  await save.click();
  await expect(setting.getByText('設定を保存しました')).toBeVisible();
  await page.reload();
  await expect(off).toBeChecked();
  await expect(save).toBeDisabled();
});

test('設定を反映した応答が届かなくても、変更前の選択に戻せる', async ({ page }) => {
  await page.goto('/aoba/admin');
  const setting = page.getByRole('region', { name: '取り込み元の応答の保存' });
  const off = setting.getByRole('radio', { name: '保存しない' });
  const on = setting.getByRole('radio', { name: '保存する', exact: true });
  const save = setting.getByRole('button', { name: '設定を保存する' });
  await expect(off).toBeChecked();

  const unroute = await routeOperation(page, sourcePayloadSettingUpdate, { slug }, async ({ fetch, abort }) => {
    expect(await fetch()).toEqual({ stores_source_payload: true });
    await abort();
  });
  await on.check();
  await save.click();
  await expect(setting.getByRole('alert')).toContainText('設定の保存を確認できませんでした');
  await unroute();

  await off.check();
  await save.click();
  await expect(setting.getByText('設定を保存しました')).toBeVisible();
  await page.reload();
  await expect(off).toBeChecked();
});
