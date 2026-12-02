import { SEED_SESSIONS } from '../seed/sessions.ts';
import { operationPath } from '../src/shared/operations/define.ts';
import { me } from '../src/shared/operations/session/index.ts';
import { expect, test } from './fixtures.ts';
import { signIn, waitForResponses } from './helpers.ts';

test('API トークンを発行し、操作を呼び、取り消して失効させる', async ({ page, context, baseURL, request }) => {
  await signIn(context, baseURL, 'member');
  await page.goto('/aoba/me');
  const name = `操作の確認 ${crypto.randomUUID()}`;
  const section = page.getByRole('region', { name: 'API トークン', exact: true });
  await section.getByLabel('名前', { exact: true }).fill(name);
  await section.getByRole('button', { name: '発行する', exact: true }).click();
  const issued = page.getByRole('dialog', { name: 'API トークンを発行しました' });
  await expect(issued).toBeVisible();
  const token = await issued.getByLabel('トークンの値').inputValue();
  await issued.locator('.dialog-foot').getByRole('button', { name: '閉じる', exact: true }).click();

  const row = section.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) });
  await expect(row).toBeVisible();
  // ブラウザの Cookie を共有しないリクエストで、発行したトークンだけを使う。
  const call = () => request.post(operationPath(me), { headers: { Authorization: `Bearer ${token}` }, data: {} });
  const response = await call();
  expect(response.status()).toBe(200);
  expect(me.output.parse(await response.json()).account_id).toBe(SEED_SESSIONS.member.accountId);

  await row.getByRole('button', { name: `API トークン「${name}」を取り消す` }).click();
  const confirm = page.getByRole('dialog', { name: `API トークン「${name}」を取り消しますか` });
  const revoked = waitForResponses(page, '/token-revoke');
  await confirm.getByRole('button', { name: '取り消す', exact: true }).click();
  expect((await revoked).ok()).toBe(true);
  await expect(row).toHaveCount(0);
  expect((await call()).status()).toBe(401);
});
