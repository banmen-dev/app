import { sessionCookieName } from '../src/shared/session-cookie.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';

const name = 'かえで製作所';
const slug = 'kaede';

test.afterEach(async ({ context, baseURL }) => {
  if (!baseURL || !(await context.cookies(baseURL)).some((cookie) => cookie.name === sessionCookieName(baseURL)))
    return;
  // seed の契約へ戻す。保存前に失敗した場合も、同じ契約の指定は成功する。
  const response = await context.request.post('/api/organization-plan-update', {
    headers: { Origin: baseURL },
    data: {
      slug,
      plan: 'team',
      billing_interval: 'monthly',
      expected: { plan: 'business', billing_interval: 'yearly', extra_10gb_units: 1, extra_50gb_units: 0 },
    },
  });
  await expect(response).toBeOK();
});

test('運用者がプランを切り替え、請求管理者が新しい契約と使用量を見る', async ({ browser, context, page, baseURL }) => {
  await signIn(context, baseURL, 'operator');
  await page.goto('/operator');
  await page.getByRole('button', { name: `「${name}」のプランを変える` }).click();
  const dialog = page.getByRole('dialog', { name: 'プランを変える' });
  await expect(dialog).toContainText('今はチーム・月払いで');
  await dialog.getByRole('radio', { name: /^ビジネス/ }).check();
  await dialog.getByRole('radio', { name: '年払い' }).check();

  await dialog.getByRole('button', { name: '変える' }).click();
  await expect(page.getByRole('status').filter({ hasText: `「${name}」のプランを変えました` })).toBeVisible();

  const billingContext = await browser.newContext({ baseURL });
  try {
    await signIn(billingContext, baseURL, 'billingAdmin');
    const billing = await billingContext.newPage();
    await billing.goto('/auth/billing');
    await billing.getByRole('link', { name: new RegExp(name) }).click();

    const summary = billing.locator('section').filter({
      has: billing.getByRole('heading', { name: `${name}の契約と使用量` }),
    });
    await expect(summary).toContainText('ビジネス・年払い');
    await expect(summary.getByText('1 / 30 人', { exact: true })).toBeVisible();
    await expect(summary.getByText('54 B / 110 GB', { exact: true })).toBeVisible();
  } finally {
    await billingContext.close();
  }
});
