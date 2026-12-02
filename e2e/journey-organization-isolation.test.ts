import { operationPath } from '../src/shared/operations/define.ts';
import { organizationInfo } from '../src/shared/operations/organization/organization.ts';
import { workspaceInfo } from '../src/shared/operations/workspace/workspace.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';

// seed/data.sql のひばり工房「社内ツール」。
const HIBARI_WORKSPACE_ID = '019a0000-0000-7000-8000-000000000402';
const MISSING_WORKSPACE_ID = '019a0000-0000-7000-8000-ffffffffffff';

test('所属していない組織の slug は、存在しない slug と同じく見つからない', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  await page.goto('/hibari');
  await expect(page.getByRole('heading', { level: 1, name: '組織が見つかりません' })).toBeVisible();

  const headers = { Origin: new URL(page.url()).origin };
  const other = await page.request.post(operationPath(organizationInfo, 'hibari'), { headers, data: {} });
  const missing = await page.request.post(operationPath(organizationInfo, 'no-such-organization'), {
    headers,
    data: {},
  });
  expect(other.status()).toBe(404);
  expect(missing.status()).toBe(404);
  expect(await other.json()).toEqual(await missing.json());
});

test('両方の組織に所属していても、別の組織のワークスペース ID は見つからない', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
  await page.goto(`/aoba/w/${HIBARI_WORKSPACE_ID}`);
  await expect(page.getByRole('heading', { level: 1, name: 'ワークスペースが見つかりません' })).toBeVisible();

  const headers = { Origin: new URL(page.url()).origin };
  const workspace = (slug: string, workspace_id: string) =>
    page.request.post(operationPath(workspaceInfo, slug), { headers, data: { workspace_id } });
  expect((await workspace('hibari', HIBARI_WORKSPACE_ID)).status()).toBe(200);
  const other = await workspace('aoba', HIBARI_WORKSPACE_ID);
  const missing = await workspace('aoba', MISSING_WORKSPACE_ID);
  expect(other.status()).toBe(404);
  expect(missing.status()).toBe(404);
  expect(await other.json()).toEqual(await missing.json());
});
