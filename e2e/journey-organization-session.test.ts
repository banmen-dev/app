import { SEED_SESSIONS } from '../seed/sessions.ts';
import { operationPath } from '../src/shared/operations/define.ts';
import { me } from '../src/shared/operations/session/index.ts';
import { sessionCookieName } from '../src/shared/session-cookie.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';
import { restoreSeedSession } from './local-d1.ts';

test('組織を選んで入り、別の組織に切り替え、ログアウトする', async ({ page, context, baseURL, request }) => {
  // ログアウトで消えた専用セッションを、次の繰り返しの前に戻す。
  await restoreSeedSession('journeyLogout');
  await signIn(context, baseURL, 'journeyLogout');
  await page.goto('/');
  await page
    .getByRole('region', { name: '組織', exact: true })
    .getByRole('link', { name: /あおば開発/ })
    .click();
  await expect(page).toHaveURL('/aoba');
  await expect(page.getByRole('heading', { level: 1, name: '今日やること' })).toBeVisible();

  await page.getByRole('button', { name: '組織 あおば開発。組織を切り替える' }).click();
  await page.getByRole('list', { name: '入れる組織' }).getByRole('link', { name: 'ひばり工房' }).click();
  await expect(page).toHaveURL('/hibari');
  await expect(
    page.getByRole('region', { name: 'ワークスペース' }).getByRole('link', { name: /社内ツール/ }),
  ).toBeVisible();

  await page.getByRole('button', { name: /アカウントのメニュー$/ }).click();
  await page.getByRole('button', { name: 'ログアウト', exact: true }).click();
  await expect(page).toHaveURL('/login?logged_out=1');
  await expect(page.getByRole('heading', { level: 1, name: 'ログイン' })).toBeVisible();

  const origin = new URL(page.url()).origin;
  const cookie = sessionCookieName(origin);
  expect((await context.cookies()).some(({ name }) => name === cookie)).toBe(false);
  const response = await request.post(operationPath(me), {
    headers: { Origin: origin, Cookie: `${cookie}=${SEED_SESSIONS.journeyLogout.token}` },
    data: {},
  });
  expect(response.status()).toBe(401);
});
