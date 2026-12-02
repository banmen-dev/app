import { operationPath } from '../src/shared/operations/define.ts';
import { invitationCreate } from '../src/shared/operations/workspace/index.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';
import {
  createJourneyWorkspace,
  JOURNEY_MEMBER,
  JOURNEY_ORG,
  prepareSignedInInvitee,
} from './workspace-journey-fixtures.ts';

test('リーダーが Google の招待を発行し、招待された人が承諾して所属する', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error('baseURL が無い');
  const { repeatEachIndex, retry } = test.info();
  const name = `招待確認チーム ${repeatEachIndex}-${retry}`;
  await signIn(context, baseURL, 'journeyAdmin');
  const workspaceId = await createJourneyWorkspace(context, new URL(baseURL).origin, name);
  await signIn(context, baseURL, 'journeyLeader');
  const workspace = `/${JOURNEY_ORG}/w/${workspaceId}`;
  await page.goto(`${workspace}/members`);

  await page.getByRole('radio', { name: 'Google', exact: true }).check();
  await page.getByLabel('Google のメールアドレス').fill(JOURNEY_MEMBER.email);
  const created = page.waitForResponse(
    (response) => new URL(response.url()).pathname === operationPath(invitationCreate, JOURNEY_ORG),
  );
  await page.getByRole('button', { name: '招待する', exact: true }).click();
  const response = await created;
  expect(response.status()).toBe(200);
  const { invitation_id } = invitationCreate.output.parse(await response.json());
  const dialog = page.getByRole('dialog', { name: '招待の URL' });
  const url = dialog.getByLabel('招待の URL');
  await expect(url).toHaveValue(/\/invite#[A-Za-z0-9_-]{43}$/);
  const inviteUrl = new URL(await url.inputValue());
  expect(inviteUrl.origin).toBe(new URL(baseURL).origin);

  const invited = await browser.newContext({ baseURL });
  try {
    const invitee = await invited.newPage();
    await invitee.goto(inviteUrl.href);
    await expect(invitee.getByRole('button', { name: 'Google でログイン' })).toBeVisible();

    // Google のコールバックは test/invite-google.test.ts で検証し、ここではその直後から承諾を続ける。
    await prepareSignedInInvitee(workspaceId, invitation_id, JOURNEY_MEMBER, inviteUrl);
    await signIn(invited, baseURL, 'journeyMember');
    await invitee.goto(`/${JOURNEY_ORG}/invitations`);
    await invitee.getByRole('button', { name: `${name}への招待を承諾する` }).click();
    await expect(invitee).toHaveURL(new URL(workspace, baseURL).href);

    await invitee.goto(`${workspace}/members`);
    const roster = invitee.getByRole('table', { name: '所属している人の一覧' });
    await expect(roster.getByRole('cell', { name: JOURNEY_MEMBER.name, exact: true })).toBeVisible();
  } finally {
    await invited.close();
  }
});
