import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';

const name = 'さざなみ制作室';
const slug = 'sazanami';

test('運用者が組織を一時停止し、再開する', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'operator');
  await page.goto('/operator');

  const row = page.getByRole('row').filter({ hasText: name });
  const stop = row.getByRole('button', { name: `「${name}」を停止する` });
  const resume = row.getByRole('button', { name: `「${name}」を再開する` });
  await stop.click();
  const dialog = page.getByRole('dialog', { name: '組織を停止する' });
  await dialog.getByRole('radio', { name: /一時的に止める/ }).check();

  let resumed = false;
  try {
    await dialog.getByRole('button', { name: `「${name}」を停止する` }).click();
    await expect(resume).toBeVisible();
    await page.reload();
    await expect(resume).toBeVisible();
    const details = row.locator('summary');
    await expect(details).toHaveAccessibleName(/停止中/);
    await expect(details).not.toHaveAccessibleName(/解約/);

    await resume.click();
    await expect(stop).toBeVisible();
    await page.reload();
    await expect(stop).toBeVisible();
    resumed = true;
  } finally {
    // 途中で失敗しても、同じ DB を使う次の試行に停止状態を残さない。
    if (!resumed) {
      const response = await page.request.post('/api/organization-resume', {
        headers: { Origin: baseURL ?? '' },
        data: { slug },
      });
      // 停止前か再開後に失敗した場合は、すでに利用中なので 409 を返す。
      if (response.status() === 409) expect(await response.json()).toMatchObject({ error: { code: 'conflict' } });
      else await expect(response).toBeOK();
    }
  }
});
