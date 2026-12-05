import { operationPath } from '../src/shared/operations/define.ts';
import { userTimeOffDelete } from '../src/shared/operations/organization/index.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';

test('マイプロフィールで終日と半日の休みを登録し、開き直しても一覧と削除が使える', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'member');
  const full = '2031-12-14';
  const half = '2031-12-15';
  const section = page.getByRole('region', { name: '休み', exact: true });
  const remove = (date: string) => section.getByRole('button', { name: `${date} の休みを消す` });
  const dateInput = section.getByLabel('日付', { exact: true });
  const submit = section.getByRole('button', { name: '登録する' });

  try {
    await page.goto('/aoba/me');
    await expect(section.getByRole('radio', { name: '終日' })).toBeChecked();
    await dateInput.fill(full);
    await submit.click();
    await expect(section.getByRole('listitem').filter({ hasText: full })).toContainText('終日');

    await dateInput.fill(half);
    await section.getByRole('radio', { name: '半日' }).check();
    await submit.click();
    await expect(section.getByRole('listitem').filter({ hasText: half })).toContainText('半日');

    await page.reload();
    await expect(remove(full)).toBeVisible();
    await expect(remove(half)).toBeVisible();
    await remove(full).click();
    await expect(remove(full)).toHaveCount(0);
    await remove(half).click();
    await expect(remove(half)).toHaveCount(0);
    await expect(dateInput).toBeFocused();
    await page.reload();
    await expect(section.getByRole('form', { name: '休み' })).toBeVisible();
    await expect(remove(full)).toHaveCount(0);
    await expect(remove(half)).toHaveCount(0);
  } finally {
    for (const off_on of [full, half]) {
      const response = await page.request.post(operationPath(userTimeOffDelete, 'aoba'), {
        headers: { Origin: new URL(baseURL!).origin },
        data: { off_on },
      });
      expect(response.ok()).toBe(true);
    }
  }
});
