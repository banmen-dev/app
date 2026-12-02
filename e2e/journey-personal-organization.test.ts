import { word } from '../src/shared/vocabulary.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';
import { removeCreatedOrganizations, resetAccountConsents } from './local-d1.ts';

const account = 'journeyFirstVisit';

async function resetFirstVisit(): Promise<void> {
  await removeCreatedOrganizations(account);
  await resetAccountConsents(account);
}

test.beforeEach(resetFirstVisit);
test.afterEach(resetFirstVisit);

test('初めての人は規約に同意し、自分用の組織を作って入る', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, account);
  await page.goto('/');
  await expect(page).toHaveURL(/\/consent(?:\?|$)/);
  await page.getByRole('checkbox', { name: '利用規約とプライバシーポリシーを確認し、同意します' }).check();
  await page.getByRole('button', { name: '同意して進む' }).click();

  await expect(page).toHaveURL('/');
  await expect(page.getByText('入れる組織がありません', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: word('createPersonalOrganizationAction') }).click();
  const dialog = page.getByRole('dialog', { name: word('createPersonalOrganizationTitle', { organization: '組織' }) });
  await dialog.getByLabel('URL の名前（slug）').fill('journey-personal');
  await dialog.getByRole('button', { name: word('createPersonalOrganizationSubmit') }).click();
  await expect(page).toHaveURL('/journey-personal');

  const organization = page.getByRole('button', { name: '組織 自分用。組織を切り替える' });
  await expect(organization).toBeVisible();
  await page.reload();
  await expect(organization).toBeVisible();
});
