// マイプロフィールの画面の「テーマ」の節と「届いた招待」、アカウントのメニューの招待の点と件数（#674）。
// テーマは、あおば開発の一般のユーザー（ハルカ、seed/sessions.ts の member）の users.theme を本物の API で書く。ほかのファイルが
// 同じ人でテーマを見ることはないが、書いたテーマはテストの終わりに seed の状態（選んでいない）へ手元の D1 から戻す（API に選んでいない状態へ戻す操作は無い）。
// 組織の既定のテーマは無いので、テーマを選んでいない人のテーマは、くもラボのソウタ（lookMember）と、選んでいるコハル（lookThemed）で確かめる。
// 招待は seed に、あおば開発の一般のユーザーへ届いたものが無いので、招待の一覧（invitation-list）と組織の選択（my-organizations）の応答を差し替える。
// サーバーの承諾と辞退の処理は test/invitation-response.test.ts が確かめる
import type { Page } from '@playwright/test';
import { meThemeUpdate, myOrganizations, organizationInfo } from '../src/shared/operations/organization/index.ts';
import { invitationAccept, invitationDecline, invitationList } from '../src/shared/operations/workspace/index.ts';
import { expect, test } from './fixtures.ts';
import { signIn, watchViolations } from './helpers.ts';
import { resetAobaMemberTheme } from './local-d1.ts';
import { failOperation, mockOperation, rewriteOperation, routeOperation } from './operations.ts';
import { setSeedTheme } from './screen-capture.ts';

const AOBA_WORKSPACE_ID = '019a0000-0000-7000-8000-000000000401';

const themeSection = (page: Page) => page.getByRole('region', { name: 'テーマ', exact: true });
const htmlTheme = (page: Page) => page.locator('html').getAttribute('data-theme');

test.describe('テーマの節（ハルカ）', () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL, 'member');
  });

  test('選択肢は3つのテーマだけで、選んだ瞬間に保存して画面に当て、開き直しても続く', async ({ page }) => {
    // 並列の画像テストがハルカの画像を差し替えるため、このテストでは組織の応答から画像だけを除く。
    await rewriteOperation(page, organizationInfo, { slug: 'aoba' }, (output) => ({
      ...output,
      me: { ...output.me, avatar_url: null },
    }));
    const collect = await watchViolations(page);
    await page.goto('/aoba/me');
    const section = themeSection(page);
    await expect(section.getByRole('heading', { level: 2, name: 'テーマ' })).toBeVisible();
    await expect(section).toContainText('画面の見た目。選ぶとすぐに変わります。自分だけに効きます。');
    // 組織の既定に従う選択肢は無い。テーマを選んでいない人は、シンプル（自動）
    await expect(section.getByRole('radio')).toHaveCount(3);
    await expect(section.getByRole('radio', { name: /^シンプル（自動）/ })).toBeChecked();
    await expect(section.getByRole('radio', { name: /^シンプル（ライト）/ })).toBeVisible();
    await expect(section.getByRole('radio', { name: /^シンプル（ダーク）/ })).toBeVisible();
    await expect(section.getByRole('radio', { name: /^ネオン/ })).toHaveCount(0);
    await expect(section.getByRole('radio', { name: /組織の既定に従う/ })).toHaveCount(0);
    await expect(section.getByRole('radio', { name: /中世風|現代風/ })).toHaveCount(0);
    await expect.poll(() => htmlTheme(page)).toBe('simple');

    try {
      const saved = page.waitForResponse((res) => res.url().endsWith('/api/aoba/me-theme-update') && res.ok());
      await section.getByRole('radio', { name: /^シンプル（ダーク）/ }).check();
      // 保存を待たずに、画面へ当たる
      await expect.poll(() => htmlTheme(page)).toBe('simple_dark');
      expect((await saved).request().postDataJSON()).toEqual({ theme: 'simple_dark' });
      await expect(
        page.getByRole('status').filter({ hasText: 'テーマを「シンプル（ダーク）」に変えました' }),
      ).toBeAttached();

      // 開き直しても続く（枠が読んだ自分のテーマ）
      await page.reload();
      await expect(section.getByRole('radio', { name: /^シンプル（ダーク）/ })).toBeChecked();
      expect(await htmlTheme(page)).toBe('simple_dark');

      // 別の画面へ移って戻っても、選んだままに見える
      await page.locator('.nav-item', { hasText: '今日やること' }).click();
      await expect(page).toHaveURL(/\/aoba$/);
      expect(await htmlTheme(page)).toBe('simple_dark');
      await page.getByRole('button', { name: /アカウントのメニュー$/ }).click();
      await page.locator('.account-menu-list').getByRole('link', { name: 'マイプロフィール', exact: true }).click();
      await expect(themeSection(page).getByRole('radio', { name: /^シンプル（ダーク）/ })).toBeChecked();

      // ほかのテーマへ替えても保存され、読み直しても残る
      const changed = page.waitForResponse((res) => res.url().endsWith('/api/aoba/me-theme-update') && res.ok());
      await themeSection(page)
        .getByRole('radio', { name: /^シンプル（ライト）/ })
        .check();
      expect((await changed).request().postDataJSON()).toEqual({ theme: 'simple_light' });
      await expect.poll(() => htmlTheme(page)).toBe('simple_light');
      await page.reload();
      await expect(themeSection(page).getByRole('radio', { name: /^シンプル（ライト）/ })).toBeChecked();
      expect(await htmlTheme(page)).toBe('simple_light');
    } finally {
      // 失敗してもハルカのテーマを残さない（seed は選んでいない状態）
      await page.waitForLoadState('networkidle');
      await resetAobaMemberTheme();
    }
    expect(await collect()).toEqual([]);
  });

  test('画面採点用のヘルパーで保存したテーマがプロフィールに反映される', async ({ page, context, baseURL }) => {
    try {
      await setSeedTheme(context, baseURL!, 'simple_light');
      await page.goto('/aoba/me');
      await expect(themeSection(page).getByRole('radio', { name: /^シンプル（ライト）/ })).toBeChecked();
      await expect.poll(() => htmlTheme(page)).toBe('simple_light');
    } finally {
      await resetAobaMemberTheme();
    }
  });

  test('保存に失敗したら、選択と画面を送る前の値に戻し、理由を画面に出す', async ({ page }) => {
    const unrouteTheme = await failOperation(page, meThemeUpdate, { slug: 'aoba' }, 500, 'internal');
    await page.goto('/aoba/me');
    const section = themeSection(page);
    await expect(section.getByRole('radio', { name: /^シンプル（自動）/ })).toBeChecked();
    const before = await htmlTheme(page);

    // 失敗で選択がすぐ戻るので、check()（押した後に状態が変わったかを確かめる）でなく click() で押す
    await section.getByRole('radio', { name: /^シンプル（ダーク）/ }).click();
    await expect(section.getByRole('alert')).toHaveText('テーマを変えられませんでした。もう一度試してください。');
    await expect(section.getByRole('radio', { name: /^シンプル（自動）/ })).toBeChecked();
    await expect(section.getByRole('radio', { name: /^シンプル（ダーク）/ })).not.toBeChecked();
    expect(await htmlTheme(page)).toBe(before);

    // 次に選ぶと理由は消え、通れば保存される
    await unrouteTheme();
    await mockOperation(page, meThemeUpdate, { slug: 'aoba' }, { theme: 'simple_light' });
    await section.getByRole('radio', { name: /^シンプル（ライト）/ }).click();
    await expect(section.getByRole('alert')).toHaveText('');
  });

  test('送っている間に選び直したら、同時に2つ送らず、送り終えてから最後に選んだ値を送る', async ({ page }) => {
    // 保存は差し替え、ハルカの users.theme を書かない。1回目の応答を止めて、その間に選び直す
    const sent: unknown[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await routeOperation(page, meThemeUpdate, { slug: 'aoba' }, async (call) => {
      sent.push(call.input);
      if (sent.length === 1) await gate;
      await call.fulfill({ theme: call.input.theme });
    });
    await page.goto('/aoba/me');
    const section = themeSection(page);
    await expect(section.getByRole('radio', { name: /^シンプル（自動）/ })).toBeChecked();

    await section.getByRole('radio', { name: /^シンプル（ダーク）/ }).check();
    await expect.poll(() => sent.length).toBe(1);
    await section.getByRole('radio', { name: /^シンプル（ライト）/ }).check();
    // 1回目が返るまで、2つ目は送らない。選択と画面は先に変わる
    await expect.poll(() => htmlTheme(page)).toBe('simple_light');
    expect(sent).toEqual([{ theme: 'simple_dark' }]);
    release();

    await expect.poll(() => sent).toEqual([{ theme: 'simple_dark' }, { theme: 'simple_light' }]);
    await expect(section.getByRole('radio', { name: /^シンプル（ライト）/ })).toBeChecked();
  });
});

// 組織の既定のテーマは無い。テーマは自分で選んだ値だけで、選んでいない人はシンプル（自動）。
// くもラボのソウタ（lookMember）はテーマを選んでおらず、コハル（lookThemed）は自分でシンプル（ダーク）を選んでいる。どちらも書かない
test.describe('テーマを選んでいる人と選んでいない人（くもラボ）', () => {
  test('テーマを選んでいない人はシンプル（自動）で、画面のテーマは simple', async ({ page, context, baseURL }) => {
    await signIn(context, baseURL, 'lookMember');
    await page.goto('/kumo/me');
    const section = themeSection(page);
    await expect(section.getByRole('radio')).toHaveCount(3);
    await expect(section.getByRole('radio', { name: /^シンプル（自動）/ })).toBeChecked();
    await expect.poll(() => htmlTheme(page)).toBe('simple');
  });

  test('自分でテーマを選んでいる人は、そのテーマで描く', async ({ page, context, baseURL }) => {
    await signIn(context, baseURL, 'lookThemed');
    await page.goto('/kumo/me');
    await expect(themeSection(page).getByRole('radio', { name: /^シンプル（ダーク）/ })).toBeChecked();
    await expect.poll(() => htmlTheme(page)).toBe('simple_dark');
  });

  test('組織の管理の画面に「既定のテーマ」の節は無い', async ({ page, context, baseURL }) => {
    await signIn(context, baseURL, 'lookAdmin');
    await page.goto('/kumo/admin');
    await expect(page.locator('.page-eyebrow')).toHaveText('管理者だけが見られます');
    await expect(page.getByRole('region', { name: '既定のテーマ' })).toHaveCount(0);
    await expect(page.getByText('既定のテーマ')).toHaveCount(0);
    await expect(page.getByRole('radio', { name: /^シンプル（自動）/ })).toHaveCount(0);
    await expect(page.getByRole('region', { name: /言葉づかい/ })).toHaveCount(0);
  });
});

type InboxInvitation = {
  invitation_id: string;
  workspace_id: string;
  workspace_name: string;
  closed: boolean;
  role: 'leader' | 'member';
  invited_by_name: string;
  invited_on: string;
};

function invitation(overrides: Partial<InboxInvitation> = {}): InboxInvitation {
  return {
    invitation_id: '019a0000-0000-7000-8000-00000000fb01',
    workspace_id: AOBA_WORKSPACE_ID,
    workspace_name: '保守チーム',
    closed: false,
    role: 'member',
    invited_by_name: 'リン',
    invited_on: '2026-10-19',
    ...overrides,
  };
}

// あおば開発の一般のユーザーとして、招待の一覧と組織の選択の届いた招待を差し替える。state.invitations は呼ぶたびに今の値を返す。
// 組織の選択は本物の応答に、招待のある間だけあおば開発の届いた招待を足す
async function stubInvitations(page: Page, state: { invitations: InboxInvitation[]; listStatus?: number }) {
  await routeOperation(page, invitationList, { slug: 'aoba' }, (call) =>
    state.listStatus && state.listStatus !== 200
      ? call.fail(state.listStatus, 'internal')
      : call.fulfill({ organization: { name: 'あおば開発' }, invitations: state.invitations }),
  );
  await rewriteOperation(page, myOrganizations, (output) => ({
    ...output,
    invitations:
      state.invitations.length > 0
        ? [{ organization_name: 'あおば開発', slug: 'aoba' }]
        : output.invitations.filter((item) => item.slug !== 'aoba'),
  }));
}

const accountButton = (page: Page) => page.getByRole('button', { name: /アカウントのメニュー$/ });
const profileItem = (page: Page) => page.locator('.account-menu-list a', { hasText: 'マイプロフィール' });
const inviteDot = (page: Page) => accountButton(page).locator('.account-menu-invite');

test.describe('届いた招待（ハルカ）', () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL, 'member');
  });

  for (const width of [390, 1280]) {
    test(`${width}px: 招待が届くとボタンに点と項目に件数が出る。ボタンの読み上げは変わらず、招待が無ければ何も出ない`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      const state = {
        invitations: [invitation(), invitation({ invitation_id: '019a0000-0000-7000-8000-00000000fb02' })],
      };
      await stubInvitations(page, state);
      await page.goto('/aoba');
      await expect(page.getByRole('heading', { level: 1, name: '今日やること' })).toBeVisible();
      await expect(inviteDot(page)).toBeVisible();
      await expect(inviteDot(page)).toHaveAttribute('aria-hidden', 'true');
      await expect(accountButton(page)).toHaveAccessibleName('ハ ハルカ。アカウントのメニュー');
      await accountButton(page).click();
      await expect(profileItem(page).locator('.account-menu-badge')).toHaveText('招待 2');
      await expect(profileItem(page)).toHaveAccessibleName(/マイプロフィール\s*、届いた招待 2件/);
      await expect(profileItem(page).locator('.account-menu-badge')).toHaveAttribute('aria-hidden', 'true');

      state.invitations = [];
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: '今日やること' })).toBeVisible();
      await expect(inviteDot(page)).toHaveCount(0);
      await expect(accountButton(page)).toHaveAccessibleName('ハ ハルカ。アカウントのメニュー');
      await accountButton(page).click();
      await expect(profileItem(page).locator('.account-menu-badge')).toHaveCount(0);
      await expect(profileItem(page)).toHaveAccessibleName('マイプロフィール');
    });
  }

  test('マイプロフィールに招待が並び、辞退すると一覧とメニューの件数が減る。最後の1件を辞退すると何も出ない', async ({
    page,
  }) => {
    const first = invitation();
    const second = invitation({
      invitation_id: '019a0000-0000-7000-8000-00000000fb02',
      workspace_name: '改善チーム',
      role: 'leader',
    });
    const state = { invitations: [first, second] };
    await stubInvitations(page, state);
    await routeOperation(page, invitationDecline, { slug: 'aoba' }, async (call) => {
      const { invitation_id } = call.input;
      state.invitations = state.invitations.filter((item) => item.invitation_id !== invitation_id);
      await call.fulfill({ invitation_id });
    });
    const collect = await watchViolations(page);
    await page.goto('/aoba/me');
    await expect(page.getByRole('heading', { level: 1, name: 'マイプロフィール' })).toBeVisible();

    const rows = page.locator('.callout.is-info[data-invitation-row]');
    await expect(rows).toHaveCount(2);
    // 招待の画面（/<slug>/invitations）と同じ形の文
    await expect(rows.first()).toContainText('保守チーム');
    await expect(rows.first()).toContainText('あおば開発のリンさんから、一般として招かれました（10/19）');
    await expect(rows.last()).toContainText('改善チーム');
    await expect(rows.last()).toContainText('あおば開発のリンさんから、リーダーとして招かれました（10/19）');
    await accountButton(page).click();
    await expect(profileItem(page).locator('.account-menu-badge')).toHaveText('招待 2');
    await accountButton(page).click();
    await expect(page.getByRole('button', { name: '保守チームへの招待を承諾する' })).toBeVisible();

    await page.getByRole('button', { name: '保守チームへの招待を辞退する' }).click();
    await expect(page.locator('.toasts:visible .toast')).toContainText('招待を辞退しました');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('改善チーム');
    await expect(inviteDot(page)).toBeVisible();
    await expect(profileItem(page).locator('.account-menu-badge')).toHaveText('招待 1');
    // 残った招待のボタンへフォーカスが移る
    await expect(page.getByRole('button', { name: '改善チームへの招待を承諾する' })).toBeFocused();

    await page.getByRole('button', { name: '改善チームへの招待を辞退する' }).click();
    await expect(rows).toHaveCount(0);
    await expect(profileItem(page).locator('.account-menu-badge')).toHaveCount(0);
    await expect(inviteDot(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'マイプロフィール' })).toBeFocused();
    // 招待が無くなっても、ほかの節は残る
    await expect(themeSection(page)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'API トークン' })).toBeVisible();
    expect(await collect()).toEqual([]);
  });

  test('承諾すると、そのワークスペースへ移る。終了したワークスペースの招待は承諾できず、辞退はできる', async ({
    page,
  }) => {
    const open = invitation();
    const closed = invitation({
      invitation_id: '019a0000-0000-7000-8000-00000000fb03',
      workspace_name: '終了した相談室',
      closed: true,
    });
    const state = { invitations: [open, closed] };
    await stubInvitations(page, state);
    await routeOperation(page, invitationAccept, { slug: 'aoba' }, (call) => {
      state.invitations = [];
      return call.fulfill({ workspace_id: AOBA_WORKSPACE_ID });
    });
    await page.goto('/aoba/me');
    await expect(page.locator('.callout.is-info[data-invitation-row]')).toHaveCount(2);
    await expect(page.getByRole('button', { name: '終了した相談室への招待を承諾する' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '終了した相談室への招待を辞退する' })).toBeEnabled();
    await expect(page.getByText('終了しているため、承諾できません。辞退はできます。')).toBeVisible();

    await page.getByRole('button', { name: '保守チームへの招待を承諾する' }).click();
    await expect(page).toHaveURL(new RegExp(`/aoba/w/${AOBA_WORKSPACE_ID}$`));
    await expect(page.locator('.toasts:visible .toast')).toContainText('招待を承諾しました');
    await expect(inviteDot(page)).toHaveCount(0);
    await expect(profileItem(page).locator('.account-menu-badge')).toHaveCount(0);
  });

  test('承諾が失敗したら理由を出して一覧を読み直す。一覧が読めないときは失敗とやり直しを出し、ほかの節は残る', async ({
    page,
  }) => {
    const state: { invitations: InboxInvitation[]; listStatus?: number } = { invitations: [invitation()] };
    await stubInvitations(page, state);
    await routeOperation(page, invitationAccept, { slug: 'aoba' }, (call) => {
      state.invitations = [];
      return call.fail(409, 'conflict');
    });
    await page.goto('/aoba/me');
    await page.getByRole('button', { name: '保守チームへの招待を承諾する' }).click();
    await expect(page.getByRole('alert').filter({ hasText: '招待の状態が変わっていました。' })).toBeVisible();
    await expect(page.locator('.callout.is-info[data-invitation-row]')).toHaveCount(0);

    // 一覧が読めない（本文の失敗の囲み。ほかの節は生かす）
    state.listStatus = 500;
    await page.reload();
    await expect(page.getByText('届いた招待を読み込めませんでした')).toBeVisible();
    await expect(themeSection(page)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'API トークン' })).toBeVisible();
    state.listStatus = 200;
    state.invitations = [invitation()];
    await page.getByRole('button', { name: 'もう一度試す（届いた招待）' }).click();
    await expect(page.locator('.callout.is-info[data-invitation-row]')).toHaveCount(1);
    await expect(page.getByText('届いた招待を読み込めませんでした')).toHaveCount(0);
  });
});
