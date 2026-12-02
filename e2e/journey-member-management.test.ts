import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';
import {
  createJourneyWorkspace,
  joinJourneyWorkspace,
  JOURNEY_ADMIN,
  JOURNEY_MEMBER,
  JOURNEY_ORG,
} from './workspace-journey-fixtures.ts';

test('リーダーがロールを変えてメンバーを外し、別のメンバーが自分で抜ける', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error('baseURL が無い');
  const { repeatEachIndex, retry } = test.info();
  const name = `所属確認チーム ${repeatEachIndex}-${retry}`;
  const origin = new URL(baseURL).origin;

  const admin = await browser.newContext({ baseURL });
  const member = await browser.newContext({ baseURL });
  try {
    await signIn(admin, baseURL, 'journeyAdmin');
    const workspaceId = await createJourneyWorkspace(admin, origin, name);
    await signIn(context, baseURL, 'journeyLeader');
    await signIn(member, baseURL, 'journeyMember');
    await joinJourneyWorkspace(context, admin, origin, workspaceId, JOURNEY_ADMIN);
    await joinJourneyWorkspace(context, member, origin, workspaceId, JOURNEY_MEMBER);

    const membersPath = `/${JOURNEY_ORG}/w/${workspaceId}/members`;
    await page.goto(membersPath);
    const roster = page.getByRole('table', { name: '所属している人の一覧' });
    const role = roster.getByRole('combobox', { name: `${JOURNEY_ADMIN.name}のロール` });
    await expect(role).toHaveValue('member');
    await role.selectOption('leader');
    await expect(
      page.getByRole('status').filter({ hasText: `${JOURNEY_ADMIN.name}をリーダーにしました` }),
    ).toBeVisible();
    await page.reload();
    await expect(role).toHaveValue('leader');

    await roster.getByRole('button', { name: `${JOURNEY_ADMIN.name}を外す` }).click();
    await page
      .getByRole('dialog', { name: `${JOURNEY_ADMIN.name}を外しますか` })
      .getByRole('button', { name: '外す', exact: true })
      .click();
    await expect(roster.getByRole('cell', { name: JOURNEY_ADMIN.name, exact: true })).toBeHidden();
    await expect(roster.getByRole('cell', { name: JOURNEY_MEMBER.name, exact: true })).toBeVisible();

    const leaving = await member.newPage();
    await leaving.goto(membersPath);
    await leaving.getByRole('button', { name: `${name}から抜ける` }).click();
    await leaving
      .getByRole('dialog', { name: `${name}から抜けますか` })
      .getByRole('button', { name: '抜ける', exact: true })
      .click();
    await expect(leaving).toHaveURL(new URL(`/${JOURNEY_ORG}`, baseURL).href);

    await page.reload();
    await expect(roster.getByRole('cell', { name: 'スイ', exact: true })).toBeVisible();
    await expect(roster.getByRole('cell', { name: JOURNEY_ADMIN.name, exact: true })).toBeHidden();
    await expect(roster.getByRole('cell', { name: JOURNEY_MEMBER.name, exact: true })).toBeHidden();
  } finally {
    await Promise.all([admin.close(), member.close()]);
  }
});
