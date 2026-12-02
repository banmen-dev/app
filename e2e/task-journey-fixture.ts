import type { Page } from '@playwright/test';
import { membershipRoleUpdate, workspaceCreate } from '../src/shared/operations/workspace/index.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';

const HARUKA = '019a0000-0000-7000-8000-000000000302';

export function journeyTitle(title: string): string {
  const { repeatEachIndex, retry } = test.info();
  return `${title} (${repeatEachIndex}-${retry})`;
}

export async function openMemberBacklog(page: Page, baseURL: string | undefined, name: string): Promise<void> {
  if (baseURL === undefined) throw new Error('baseURL が無い');
  const headers = { Origin: new URL(baseURL).origin };
  await signIn(page.context(), baseURL, 'admin');
  // 共有の木に行を足すと他のテストの並びや件数が変わるので、このテスト専用の木を用意する。
  const created = await page.request.post(`/api/aoba/${workspaceCreate.name}`, {
    headers,
    data: { name: journeyTitle(name), timezone: 'Asia/Tokyo', leader_user_id: HARUKA },
  });
  await expect(created).toBeOK();
  const { workspace_id } = workspaceCreate.output.parse(await created.json());

  const changed = await page.request.post(`/api/aoba/${membershipRoleUpdate.name}`, {
    headers,
    data: { workspace_id, user_id: HARUKA, role: 'member' },
  });
  await expect(changed).toBeOK();

  await signIn(page.context(), baseURL, 'member');
  await page.goto(`/aoba/w/${workspace_id}`);
}
