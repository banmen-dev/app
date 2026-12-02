// 運用の画面（組織の一覧と、組織の作成、停止と再開、管理者の指名し直しのダイアログ）。seed のセッション（seed/sessions.ts）の Cookie で開く。
// 組織の一覧、ユーザー名の解決、組織の作成は、GitHub に接続せずに画面の状態を作れるよう応答を差し替える。
// サーバーの処理は test/operator-organizations.test.ts、運用者でない人の扱い（403、/ への戻し）は本物のサーバーで確かめる。
import type { Page } from '@playwright/test';
import type { ErrorCode } from '../src/shared/errors.ts';
import type { OutputOf } from '../src/shared/operations/define.ts';
import { createOrganization } from '../src/shared/operations/operator/create-organization.ts';
import { listOrganizations } from '../src/shared/operations/operator/list-organizations.ts';
import { organizationAdminReassign } from '../src/shared/operations/operator/organization-admin-reassign.ts';
import { organizationStorageUpdate } from '../src/shared/operations/operator/organization-storage-update.ts';
import { organizationPlanUpdate } from '../src/shared/operations/operator/organization-plan-update.ts';
import { organizationQuotaUpdate } from '../src/shared/operations/operator/organization-quota-update.ts';
import { organizationResume } from '../src/shared/operations/operator/organization-resume.ts';
import { organizationSuspend } from '../src/shared/operations/operator/organization-suspend.ts';
import { organizationSuspensionUpdate } from '../src/shared/operations/operator/organization-suspension-update.ts';
import { resolveGithubUser } from '../src/shared/operations/operator/resolve-github-user.ts';
import { myOrganizations } from '../src/shared/operations/organization/index.ts';
import { expect, test } from './fixtures.ts';
import {
  A11Y_THEMES,
  applyTheme,
  expectNoA11yViolationsInThemes,
  findOverflowViolations,
  expectFocusReturned,
  signIn,
  waitForSettled,
  watchViolations,
} from './helpers.ts';
import { failOperation, mockOperation, routeOperation } from './operations.ts';

// 1x1 の PNG
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

type ListedOrganization = OutputOf<typeof listOrganizations>['organizations'][number];

const organization = (overrides: Partial<ListedOrganization>): ListedOrganization => ({
  slug: 'aoba',
  name: 'あおば開発',
  kind: 'team',
  suspended_at: null,
  purge_on: null,
  purge_due: false,
  created_at: '2026-10-01T09:30:00.000Z',
  admin_status: 'active',
  seats: { used: 5, limit: 15 },
  workspace_count: 3,
  task_count: 1284,
  attachment_quota_bytes: 32212254720,
  attachment_used_bytes: 5 * 1024 ** 3,
  last_used_at: '2026-10-20T00:12:00.000Z',
  self_created: false,
  trial_ends_on: null,
  trial_expired: false,
  contract: null,
  ...overrides,
});

// API のエラーの応答。failOperation と OperationCall.fail の引数（status、code、options）と同じ並び
type Failure = [status: number, code: ErrorCode, options?: { details?: unknown }];

function invalidInput(path: string, code: string): Failure {
  return [400, 'invalid_input', { details: [{ path, code, message: 'x' }] }];
}

// 配列は渡したまま持つ。テストが後から中身を変えると、次の応答に映る
async function mockList(page: Page, organizations: ListedOrganization[]) {
  await mockOperation(page, listOrganizations, { organizations });
}

async function mockGithubUser(page: Page, user: OutputOf<typeof resolveGithubUser> | Failure) {
  // 後から足した差し替えが先に効く
  if (Array.isArray(user)) await failOperation(page, resolveGithubUser, ...user);
  else await mockOperation(page, resolveGithubUser, user);
}

// 保留した応答を返し、画面がそれを処理し終えるまで待つ（時間では待たない）。
// 応答が届いたら、続けて 2 フレーム待つ（応答の本文の読み取りと、その後の状態の更新と描画が済む）
async function settleAfterResponse(page: Page, urlPart: string, release: () => void) {
  const response = page.waitForResponse((res) => res.url().includes(urlPart));
  release();
  await response;
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

// 応答を保留して、あとで返す。遅れて届く応答を作る
function deferred<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (release = resolve));
  return { promise, release };
}

const TOKYO_USER = {
  login_subject: '5550010',
  login_name: 'alice-dev',
  display_name: 'アリス',
  avatar_url: null,
};

test.describe('運用者', () => {
  // 作った日時はブラウザのタイムゾーンで出す
  test.use({ timezoneId: 'Asia/Tokyo' });

  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL, 'operator');
  });

  test('閉じた行でも色に頼らず状態と対象の組織を見分けられる', async ({ page }) => {
    const cases = [
      {
        name: 'お試し組織',
        label: 'お試し期限切れ',
        icon: 'alert',
        values: { trial_ends_on: '2026-10-31', trial_expired: true },
      },
      {
        name: '解約組織',
        label: '解約',
        icon: 'alert',
        values: { suspended_at: '2026-11-01T00:00:00.000Z', purge_on: '2026-12-01' },
      },
      { name: '不在組織', label: '管理者不在', icon: 'alert', values: { admin_status: 'none' as const } },
      { name: '招待組織', label: '招待期限切れ', icon: 'alert', values: { admin_status: 'expired' as const } },
      { name: '停止組織', label: '停止中', icon: 'clock', values: { suspended_at: '2026-11-01T00:00:00.000Z' } },
      { name: '指名組織', label: '指名待ち', icon: 'clock', values: { admin_status: 'pending' as const } },
    ];
    await mockList(
      page,
      cases.map((item, index) => organization({ slug: `status-${index}`, name: item.name, ...item.values })),
    );
    await page.goto('/operator');
    const rows = page.locator('.table tbody tr');
    await expect(rows).toHaveCount(cases.length);
    for (const [index, item] of cases.entries()) {
      const summary = rows.nth(index).locator('summary');
      await expect(summary.locator('.table-details-alert')).toHaveText(item.label);
      await expect(summary.locator('.table-details-alert use')).toHaveAttribute('href', `#i-${item.icon}`);
      await expect(summary).toHaveAccessibleName(new RegExp(`${item.name}.*${item.label}`));
    }
  });

  for (const width of [1280, 390]) {
    test(`${width}pxで印の多い行も閉じれば通常行の1.5倍以内で、開くとすべて読める`, async ({ page }) => {
      await mockList(page, [
        organization({}),
        ...(['none', 'pending', 'expired'] as const).map((admin_status, index) =>
          organization({
            slug: `many-${index}`,
            name: `印の多い組織${index}`,
            self_created: true,
            trial_ends_on: '2026-10-31',
            trial_expired: true,
            contract: null,
            suspended_at: '2026-11-01T00:00:00.000Z',
            purge_on: '2026-12-01',
            admin_status,
          }),
        ),
      ]);
      await page.goto('/operator');
      const rows = page.locator('.table tbody tr');
      await expect(rows).toHaveCount(4);
      await expect(rows.first().locator('details')).toHaveCount(0);
      await expect(rows.nth(1).locator('summary')).toHaveAccessibleName(
        /印の多い組織0.*お試し期限切れ.*解約.*管理者不在.*停止中/,
      );
      await page.setViewportSize({ width, height: 900 });
      for (const theme of A11Y_THEMES) {
        await applyTheme(page, theme);
        const normal = (await rows.first().boundingBox())!;
        if (width === 390) {
          for (const summary of await rows.locator('summary').all()) {
            const box = (await summary.boundingBox())!;
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(box.width).toBeGreaterThanOrEqual(44);
          }
        }
        for (const row of (await rows.all()).slice(1)) {
          expect((await row.boundingBox())!.height).toBeLessThanOrEqual(normal.height * 1.5);
          await expect(row.locator('summary .is-danger')).toBeVisible();
        }
        expect(await findOverflowViolations(page)).toEqual([]);
        expect(await page.locator('.table-wrap').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      }
      const details = rows.nth(1).locator('details');
      await details.locator('summary').focus();
      await page.keyboard.press('Enter');
      await expect(details).toHaveAttribute('open', '');
      await expect(details.locator('.table-details-body .chip')).toHaveCount(6);
      for (const chip of await details.locator('.table-details-body .chip').all()) await expect(chip).toBeVisible();
      expect(await findOverflowViolations(page)).toEqual([]);
      await expectNoA11yViolationsInThemes(page, 'operator-reassign', []);
      await details.locator('summary').press('Enter');
      await expect(details).not.toHaveAttribute('open', '');
    });
  }

  test('お試しの期限と期限を過ぎた印を名前の列に出す', async ({ page }) => {
    await mockList(page, [
      organization({ self_created: true, trial_ends_on: '2026-11-30' }),
      organization({
        slug: 'past',
        name: '期限を過ぎた組織',
        self_created: true,
        trial_ends_on: '2026-10-31',
        trial_expired: true,
      }),
      organization({ slug: 'regular', name: '期限のない組織' }),
    ]);
    await page.goto('/operator');
    const rows = page.locator('.table tbody tr');
    await expect(rows.filter({ hasText: 'あおば開発' })).toContainText('2026/12/01 09:00 ごろに止まります');
    await expect(rows.filter({ hasText: 'あおば開発' })).not.toContainText('UTC');
    await expect(rows.filter({ hasText: '期限を過ぎた組織' })).toContainText('2026/11/01 09:00 ごろに止まります');
    await expect(rows.filter({ hasText: '期限のない組織' })).not.toContainText('ごろに止まります');
    await expect(rows.filter({ hasText: 'あおば開発' })).not.toContainText('お試しの期限を過ぎています');
    await expect(rows.filter({ hasText: '期限を過ぎた組織' }).locator('.chip.is-danger')).toHaveText(
      'お試しの期限を過ぎています',
    );
    await expect(rows.filter({ hasText: '期限のない組織' })).not.toContainText('お試し');
  });

  test('組織の一覧に、名前、slug、停止、管理者の状態の印を出す', async ({ page }) => {
    await mockList(page, [
      organization({}),
      organization({ slug: 'hibari', name: 'ひばり工房', admin_status: 'none' }),
      organization({ slug: 'tsubame', name: 'つばめ商会', admin_status: 'pending' }),
      organization({ slug: 'kamome', name: 'かもめ社', suspended_at: '2026-10-10T20:00:00.000Z' }),
      organization({
        slug: 'ibis',
        name: 'とき運送',
        suspended_at: '2026-10-11T00:00:00.000Z',
        purge_on: '2026-11-10',
      }),
    ]);
    const collect = await watchViolations(page);
    await page.goto('/operator');
    await expect(page.getByRole('heading', { level: 1, name: '運用' })).toBeVisible();
    const rows = page.locator('.table tbody tr');
    await expect(rows).toHaveCount(5);
    await expect(rows.filter({ hasText: 'あおば開発' })).toContainText('aoba');
    // 状態の印は無く、種類の印（チーム用）だけ
    await expect(rows.filter({ hasText: 'あおば開発' }).locator('.chip')).toHaveText(['チーム用', 'プラン: 未契約']);
    await expect(rows.filter({ hasText: 'ひばり工房' }).locator('.chip.is-danger')).toHaveText('管理者がいない');
    await expect(rows.filter({ hasText: 'つばめ商会' }).locator('.chip.is-warn')).toHaveText(
      '管理者は指名済み、ログイン待ち',
    );
    // 停止した日は UTC の日付（東京のブラウザでは 10/11 5:00 になる時刻でも 10/10）。一時的な停止には、消す予定日の印を付けない
    await expect(rows.filter({ hasText: 'かもめ社' }).locator('.chip.is-warn')).toHaveText('停止 2026-10-10');
    await expect(rows.filter({ hasText: 'かもめ社' }).locator('.chip.is-danger')).toHaveCount(0);
    // 解約には、消す予定日の印も付く
    await expect(rows.filter({ hasText: 'とき運送' }).locator('.chip.is-warn')).toHaveText('停止 2026-10-11');
    await expect(rows.filter({ hasText: 'とき運送' }).locator('.chip.is-danger')).toHaveText('2026-11-10 に消す');
    // 操作のボタンは、どの行にも「管理者を指名」。続けて、停止していない組織は「停止する」（is-danger）、停止中の組織は「再開する」
    const activeButtons = rows.filter({ hasText: 'あおば開発' }).locator('td.is-actions').getByRole('button');
    await expect(activeButtons).toHaveText(['管理者を指名', '停止する']);
    await expect(activeButtons.first()).not.toHaveClass(/is-danger/);
    await expect(activeButtons.last()).toHaveClass(/is-danger/);
    // 停止中の行は「管理者を指名」「停止の理由を変える」「再開する」。どれも危険の色にしない
    const suspendedButtons = rows.filter({ hasText: 'かもめ社' }).locator('td.is-actions').getByRole('button');
    await expect(suspendedButtons).toHaveText(['管理者を指名', '停止の理由を変える', '再開する']);
    for (const button of await suspendedButtons.all()) await expect(button).not.toHaveClass(/is-danger/);
    // 読み上げの名前に、どの組織かを添える
    await expect(
      rows.filter({ hasText: 'ひばり工房' }).locator('td.is-actions').getByRole('button').first(),
    ).toHaveAccessibleName('「ひばり工房」の管理者を指名');
    // 2026-10-01T09:30Z は、東京のブラウザでは 18:30
    // 作った日時は列にせず、名前の列の slug の行に並べる
    await expect(rows.filter({ hasText: 'あおば開発' }).locator('td.is-name .props-note')).toHaveText(
      'aoba · 作成 2026/10/01 18:30',
    );
    // slug と日時は等幅の書体で出す
    await expect(rows.filter({ hasText: 'あおば開発' }).locator('td.is-name .props-note .mono')).toHaveText([
      'aoba',
      '2026/10/01 18:30',
    ]);
    expect(await collect()).toEqual([]);
  });

  test('組織ごとの集計（人数と上限、ワークスペースとタスクの数、添付ファイルの上限、最後に使われた日時）を出し、上限に達した組織に印を付ける', async ({
    page,
  }) => {
    await mockList(page, [
      organization({}),
      organization({
        slug: 'hibari',
        name: 'ひばり工房',
        seats: { used: 15, limit: 15 },
        workspace_count: 1,
        task_count: 212,
        attachment_quota_bytes: 107374182400,
      }),
      organization({
        slug: 'tsubame',
        name: 'つばめ商会',
        seats: { used: 0, limit: 15 },
        workspace_count: 0,
        task_count: 0,
        attachment_quota_bytes: 512 * 1024 ** 2,
        last_used_at: null,
      }),
    ]);
    const collect = await watchViolations(page);
    await page.goto('/operator');
    const rows = page.locator('.table tbody tr');
    await expect(rows).toHaveCount(3);
    await expect(page.locator('.table thead th')).toHaveText([
      '組織・slug',
      '人数 / 上限',
      'ワークスペースの数',
      'サブタスクの数',
      '添付・Wiki / 上限',
      '最後に使われた日時',
      '操作',
    ]);
    const aoba = rows.filter({ hasText: 'あおば開発' });
    await expect(aoba.locator('td[data-label="人数 / 上限"]')).toHaveText('5 / 15');
    await expect(aoba.locator('td[data-label="ワークスペースの数"]')).toHaveText('3');
    await expect(aoba.locator('td[data-label="サブタスクの数"]')).toHaveText('1,284');
    // 上限の下に、人数と容量の上限を変える文字のボタンを置く。読み上げの名前に、どの組織かを添える
    const aobaQuota = aoba.locator('td[data-label="添付・Wiki / 上限"]');
    // 値の下に契約の印（未契約）、続けて契約の変更の文字のボタンを置く
    await expect(aobaQuota).toHaveText(
      /^\s*5\sGB\s*\/\s*30\sGB\s*プラン: 未契約\s*追加容量を付けるには、先にプランを決めてください。\s*人数と容量の上限を変える\s*プランを変える\s*$/,
    );
    await expect(aobaQuota.locator('button.link-btn').first()).toHaveAccessibleName(
      '「あおば開発」の人数と容量の上限を変える',
    );
    await expect(aobaQuota.locator('button.link-btn').last()).toHaveAccessibleName('「あおば開発」のプランを変える');
    // 2026-10-20T00:12Z は、東京のブラウザでは 09:12
    await expect(aoba.locator('td[data-label="最後に使われた日時"]')).toHaveText('2026/10/20 09:12');
    await expect(aoba.locator('.chip')).toHaveText(['チーム用', 'プラン: 未契約']);
    // 人数が上限以上なら「上限に達した」の印
    const hibari = rows.filter({ hasText: 'ひばり工房' });
    await expect(hibari.locator('td[data-label="人数 / 上限"]')).toContainText('15 / 15');
    await expect(hibari.locator('td[data-label="人数 / 上限"] .chip.is-warn')).toHaveText('上限に達した');
    await expect(hibari.locator('td[data-label="添付・Wiki / 上限"]')).toContainText('100 GB');
    // だれも使っていない組織は、日時の代わりに文で示す
    const tsubame = rows.filter({ hasText: 'つばめ商会' });
    await expect(tsubame.locator('td[data-label="最後に使われた日時"]')).toHaveText('まだ使われていない');
    await expect(tsubame.locator('td[data-label="人数 / 上限"]')).toHaveText('0 / 15');
    // 1 GB 未満の上限は「0 GB」にせず MB で出す
    await expect(tsubame.locator('td[data-label="添付・Wiki / 上限"]')).toContainText('512 MB');
    await expect(tsubame.locator('td[data-label="添付・Wiki / 上限"]')).not.toContainText('0 GB');
    // 数と単位の間は不可分の空白で、積んだ行でも割れない
    expect(await aoba.locator('td[data-label="人数 / 上限"]').textContent()).toContain('5 / 15');
    expect(await aoba.locator('td[data-label="添付・Wiki / 上限"]').textContent()).toContain('30 GB');
    expect(await collect()).toEqual([]);
  });

  // 名前の列の印が折り返さないと、印の長さが列の幅になり、停止中の行の操作（2つのボタン）と合わせて表が横にはみ出していた
  for (const width of [1280, 1024]) {
    test(`${width}px の画面で、停止中の行と長い管理者の状態の印があっても、表の中で横スクロールしない`, async ({
      page,
    }) => {
      await mockList(page, [
        organization({ admin_status: 'expired', seats: { used: 15, limit: 15 } }),
        organization({ slug: 'hibari', name: 'ひばり工房', admin_status: 'pending' }),
        organization({
          slug: 'ibis-transport-and-logistics',
          name: 'とき運送ロジスティクス東日本',
          suspended_at: '2026-10-11T00:00:00.000Z',
          purge_on: '2026-11-10',
          admin_status: 'expired',
          task_count: 123456,
        }),
      ]);
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/operator');
      await expect(page.locator('.table tbody tr')).toHaveCount(3);
      const wrap = page.locator('.table-wrap');
      const sizes = await wrap.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      if (width === 1280) expect(sizes.scroll).toBeLessThanOrEqual(sizes.client);
      // 1024px で収まらないときも、ページは横にはみ出さず、表の中のスクロールで受ける
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }

  // 狭い幅では、固定した操作の列が名前の列を覆い、どの組織への操作か見えなくなっていた。1行を縦に積み、名前と操作を両方見せる
  for (const width of [320, 390]) {
    test(`${width}px の幅でも、停止中の行の名前と操作が重ならず、横にはみ出さない`, async ({ page }) => {
      await mockList(page, [
        organization({}),
        organization({
          slug: 'kamome',
          name: 'かもめ社',
          suspended_at: '2026-10-10T20:00:00.000Z',
          seats: { used: 15, limit: 15 },
        }),
        organization({
          slug: 'ibis',
          name: 'とき運送',
          suspended_at: '2026-10-11T00:00:00.000Z',
          purge_on: '2026-11-10',
          // 印の中でいちばん長い文（管理者の招待の URL は期限切れ）
          admin_status: 'expired',
          last_used_at: null,
        }),
      ]);
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/operator');
      const wrap = page.locator('.table-wrap');
      await expect(page.locator('.table tbody tr')).toHaveCount(3);
      const wrapBox = (await wrap.boundingBox())!;
      expect(await wrap.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      // 積んだ行では、見出しの代わりに data-label を値の前に出す
      const seatCell = page.locator('.table tbody tr').filter({ hasText: 'かもめ社' }).locator('td').nth(1);
      expect(await seatCell.evaluate((el) => getComputedStyle(el, '::before').content)).toContain('人数 / 上限');
      await expect(seatCell.locator('.chip')).toHaveText('上限に達した');
      for (const summary of await page.locator('.table-details > summary').all()) await summary.click();
      // 印は右端で切れず、行の中で折り返す
      const chips = page.locator('.table tbody .chip');
      await expect(chips.filter({ hasText: '招待の URL は期限切れ' })).toBeVisible();
      for (const chip of await chips.all()) {
        const box = (await chip.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(wrapBox.x);
        expect(box.x + box.width).toBeLessThanOrEqual(wrapBox.x + wrapBox.width);
      }

      for (const [name, buttonTexts] of [
        ['あおば開発', ['管理者を指名', '停止する']],
        ['かもめ社', ['管理者を指名', '停止の理由を変える', '再開する']],
        ['とき運送', ['管理者を指名', '停止の理由を変える', '再開する']],
      ] as const) {
        const row = page.locator('.table tbody tr').filter({ hasText: name });
        const nameBox = (await row.locator('td.is-name').boundingBox())!;
        // 名前のセルは表の見える幅に収まり、名前の文字は隠れない
        expect(nameBox.x).toBeGreaterThanOrEqual(wrapBox.x);
        expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(wrapBox.x + wrapBox.width);
        await expect(row.locator('td.is-name')).toContainText(name);
        for (const text of buttonTexts) {
          const button = row.getByRole('button', { name: new RegExp(text) });
          await expect(button).toBeVisible();
          const box = (await button.boundingBox())!;
          // 名前のセルの下に置く（名前の上には重ならない）。押せる範囲は 44px 四方以上で、表の見える幅に収まる
          expect(box.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height);
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.x).toBeGreaterThanOrEqual(wrapBox.x);
          expect(box.x + box.width).toBeLessThanOrEqual(wrapBox.x + wrapBox.width);
        }
      }
    });
  }

  // 自分用（kind が personal）は持ち主1人だけ。種類の印を両方の行に付け、自分用の行には人数の上限と管理者の状態を出さない（#735）
  test('自分用の行には種類の印が付き、人数 / 上限は空で、上限に達した印と管理者の状態の印、指名と上限変更のボタンが無い', async ({
    page,
  }) => {
    await mockList(page, [
      organization({}),
      // 人数 1 / 上限 1 は、チーム用なら「上限に達した」の印が付く値。管理者がいない状態も、チーム用なら印が付く
      organization({
        slug: 'solo',
        name: '自分用',
        kind: 'personal',
        seats: { used: 1, limit: 1 },
        workspace_count: 2,
        task_count: 7,
        attachment_quota_bytes: 1024 ** 3,
        admin_status: 'none',
        self_created: true,
      }),
      organization({
        slug: 'solo-stopped',
        name: '自分用',
        kind: 'personal',
        seats: { used: 1, limit: 1 },
        attachment_quota_bytes: 1024 ** 3,
        admin_status: 'expired',
        suspended_at: '2026-10-10T20:00:00.000Z',
      }),
      organization({
        slug: 'full-team',
        name: '満員のチーム',
        seats: { used: 15, limit: 15 },
        admin_status: 'none',
      }),
    ]);
    const collect = await watchViolations(page);
    await page.goto('/operator');
    const rows = page.locator('.table tbody tr');
    await expect(rows).toHaveCount(4);

    const team = rows.filter({ hasText: 'あおば開発' });
    await expect(team.locator('td.is-name .chip')).toHaveText(['チーム用']);

    // slug が solo の行（solo-stopped は含めない）
    const solo = rows.filter({ has: page.locator('.mono', { hasText: /^solo$/ }) });
    await expect(solo).toHaveCount(1);
    // 種類の印の後に、自分で作った組織の印。上限に達した印と管理者の状態の印は出ない
    await expect(solo.locator('td.is-name .chip')).toHaveText(['自分用', '自分で作った組織']);
    await expect(solo.locator('td.is-name .chip.is-danger, td.is-name .chip.is-warn')).toHaveCount(0);
    await expect(solo).not.toContainText('上限に達した');
    await expect(solo).not.toContainText('管理者がいない');
    // 人数 / 上限の列は空（ダッシュ）。数の上限は出さない
    const seats = solo.locator('td[data-label="人数 / 上限"]');
    // 見た目のダッシュは読み上げから外し（aria-hidden）、見えない文言「本人1人だけ」を添える
    await expect(seats.locator('[aria-hidden="true"]')).toHaveText('—');
    await expect(seats.locator('.chip')).toHaveCount(0);
    // 添付ファイルの上限と追加容量の変更を出す。人数と容量をまとめて変える操作は置かない
    const quota = solo.locator('td[data-label="添付・Wiki / 上限"]');
    // 値の下に契約の印（自分用はパーソナル）を出す
    await expect(quota).toHaveText(/^\s*5\sGB\s*\/\s*1\sGB\s*プラン: パーソナル\s*追加容量を変える\s*$/);
    await expect(quota.getByRole('button')).toHaveText(['追加容量を変える']);
    await expect(solo.getByRole('button', { name: /人数と容量の上限を変える/ })).toHaveCount(0);
    // 指名のボタンは無く、停止はできる
    await expect(solo.locator('td.is-actions').getByRole('button')).toHaveText(['停止する']);
    await expect(solo.getByRole('button', { name: /管理者を指名/ })).toHaveCount(0);

    // 停止中の自分用は、管理者の状態の印を出さず、停止の理由の切り替えと再開ができる
    const stopped = rows.filter({ has: page.locator('.mono', { hasText: /^solo-stopped$/ }) });
    await expect(stopped.locator('td.is-name .chip')).toHaveText(['自分用', '停止 2026-10-10']);
    await expect(stopped.locator('td[data-label="人数 / 上限"] [aria-hidden="true"]')).toHaveText('—');
    await expect(stopped.locator('td.is-actions').getByRole('button')).toHaveText(['停止の理由を変える', '再開する']);
    await expect(stopped.getByRole('button', { name: /人数と容量の上限を変える/ })).toHaveCount(0);

    // チーム用の行は今まで通り。人数が上限に達した印も、管理者の状態の印も、指名と上限変更のボタンも出る
    const full = rows.filter({ hasText: 'full-team' });
    await expect(full.locator('td.is-name .chip')).toHaveText(['チーム用', '管理者がいない']);
    await expect(full.locator('td[data-label="人数 / 上限"] .chip.is-warn')).toHaveText('上限に達した');
    await expect(full.locator('td.is-actions').getByRole('button')).toHaveText(['管理者を指名', '停止する']);
    await expect(full.getByRole('button', { name: /人数と容量の上限を変える/ })).toHaveCount(1);
    expect(await collect()).toEqual([]);
  });

  test('自分用で管理者の指名がログイン待ちの行にも、管理者の状態の印は出ない', async ({ page }) => {
    await mockList(page, [
      organization({
        slug: 'solo-pending',
        name: '自分用',
        kind: 'personal',
        seats: { used: 0, limit: 1 },
        attachment_quota_bytes: 1024 ** 3,
        admin_status: 'pending',
      }),
    ]);
    const collect = await watchViolations(page);
    await page.goto('/operator');
    const row = page.locator('.table tbody tr');
    await expect(row.locator('td.is-name .chip')).toHaveText(['自分用']);
    await expect(row).not.toContainText('ログイン待ち');
    await expect(row.locator('.chip.is-warn, .chip.is-danger')).toHaveCount(0);
    expect(await collect()).toEqual([]);
  });

  test('自分用でも、消す予定日を過ぎた行は操作を出さず、指名に触れない理由だけを出す', async ({ page }) => {
    await mockList(page, [
      organization({
        slug: 'solo-due',
        name: '自分用',
        kind: 'personal',
        seats: { used: 1, limit: 1 },
        attachment_quota_bytes: 1024 ** 3,
        suspended_at: '2026-09-10T00:00:00.000Z',
        purge_on: '2026-10-10',
        purge_due: true,
      }),
    ]);
    const collect = await watchViolations(page);
    await page.goto('/operator');
    const row = page.locator('.table tbody tr');
    const actions = row.locator('td.is-actions');
    await expect(actions.getByRole('button')).toHaveCount(0);
    await expect(row.getByRole('button', { name: /人数と容量の上限を変える/ })).toHaveCount(0);
    // 自分用には指名の操作が無いので、注記に指名を挙げない
    await expect(actions.locator('.props-note')).toHaveText(
      '消す予定日を過ぎたので、再開も停止の理由の切り替えもできません',
    );
    expect(await collect()).toEqual([]);
  });

  test('自分用の行の人数 / 上限の列は、見た目のダッシュのほかに、読み上げ用の文言を持つ', async ({ page }) => {
    await mockList(page, [
      organization({
        slug: 'solo',
        name: '自分用',
        kind: 'personal',
        seats: { used: 1, limit: 1 },
        attachment_quota_bytes: 1024 ** 3,
      }),
    ]);
    const collect = await watchViolations(page);
    await page.goto('/operator');
    const seats = page.locator('.table tbody tr td[data-label="人数 / 上限"]');
    await expect(seats.locator('[aria-hidden="true"]')).toHaveText('—');
    await expect(seats.locator('.visually-hidden')).toHaveText('本人1人だけ');
    // セル全体の文字は、ダッシュと読み上げ用の文言だけ。「1 / 1」のような数が足されたら落ちる
    await expect(seats).toHaveText('— 本人1人だけ');
    expect(await collect()).toEqual([]);
  });

  test('自分用の行も、停止のダイアログで停止でき、再開は確認なしで送れる', async ({ page }) => {
    const listed = [
      organization({
        slug: 'solo',
        name: '自分用',
        kind: 'personal',
        seats: { used: 1, limit: 1 },
        attachment_quota_bytes: 1024 ** 3,
      }),
    ];
    await mockList(page, listed);
    const sent: unknown[] = [];
    await routeOperation(page, organizationSuspend, async (call) => {
      sent.push(call.input);
      listed[0] = organization({
        slug: 'solo',
        name: '自分用',
        kind: 'personal',
        seats: { used: 1, limit: 1 },
        attachment_quota_bytes: 1024 ** 3,
        suspended_at: '2026-10-26T00:00:00.000Z',
      });
      await call.fulfill({ slug: 'solo', suspended_at: '2026-10-26T00:00:00.000Z', purge_on: null });
    });
    await routeOperation(page, organizationResume, async (call) => {
      sent.push(call.input);
      listed[0] = organization({
        slug: 'solo',
        name: '自分用',
        kind: 'personal',
        seats: { used: 1, limit: 1 },
        attachment_quota_bytes: 1024 ** 3,
      });
      await call.fulfill({ slug: 'solo' });
    });
    await page.goto('/operator');
    const row = page.locator('.table tbody tr', { hasText: 'solo' });
    await expect(row.locator('td[data-label="人数 / 上限"] [aria-hidden="true"]')).toHaveText('—');
    await row.getByRole('button', { name: '「自分用」を停止する' }).click();
    const dialog = page.getByRole('dialog', { name: '組織を停止する' });
    await expect(dialog).toContainText('「自分用」を停止します');
    await dialog.getByRole('button', { name: '「自分用」を停止する' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(row.locator('.chip.is-warn')).toHaveText('停止 2026-10-26');
    await expect(row.locator('td[data-label="人数 / 上限"] [aria-hidden="true"]')).toHaveText('—');
    await row.getByRole('button', { name: '「自分用」を再開する' }).click();
    await expect(row.locator('.chip.is-warn')).toHaveCount(0);
    await expect(row.locator('td.is-actions').getByRole('button')).toHaveText(['停止する']);
    expect(sent).toEqual([{ slug: 'solo', kind: 'temporary' }, { slug: 'solo' }]);
  });

  for (const width of [320, 390]) {
    test(`${width}px の幅でも、自分用の行の種類の印とダッシュと停止のボタンが収まり、横にはみ出さない`, async ({
      page,
    }) => {
      await mockList(page, [
        organization({}),
        organization({
          slug: 'solo',
          name: '自分用',
          kind: 'personal',
          seats: { used: 1, limit: 1 },
          attachment_quota_bytes: 1024 ** 3,
          admin_status: 'expired',
          self_created: true,
          last_used_at: null,
        }),
      ]);
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/operator');
      const wrap = page.locator('.table-wrap');
      await expect(page.locator('.table tbody tr')).toHaveCount(2);
      expect(await wrap.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const wrapBox = (await wrap.boundingBox())!;
      const row = page.locator('.table tbody tr', { hasText: 'solo' });
      const kind = row.locator('td.is-name .chip').first();
      await expect(kind).toHaveText('自分用');
      const kindBox = (await kind.boundingBox())!;
      expect(kindBox.x).toBeGreaterThanOrEqual(wrapBox.x);
      expect(kindBox.x + kindBox.width).toBeLessThanOrEqual(wrapBox.x + wrapBox.width);
      // 積んだ行でも、見出しの代わりの data-label の後にダッシュだけが出る
      const seats = row.locator('td[data-label="人数 / 上限"]');
      expect(await seats.evaluate((el) => getComputedStyle(el, '::before').content)).toContain('人数 / 上限');
      await expect(seats.locator('[aria-hidden="true"]')).toHaveText('—');
      const button = row.getByRole('button', { name: '「自分用」を停止する' });
      await expect(button).toBeVisible();
      const box = (await button.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(wrapBox.x);
      expect(box.x + box.width).toBeLessThanOrEqual(wrapBox.x + wrapBox.width);
    });
  }

  test('組織が無いときは、作る案内を出す', async ({ page }) => {
    await mockList(page, []);
    await page.goto('/operator');
    await expect(page.getByText('組織がまだありません')).toBeVisible();
    await expect(page.locator('.table')).toHaveCount(0);
  });

  test('作成のダイアログで、ユーザー名を解決して人を確かめてから作り、完了の表示に URL が出て、一覧が読み直される', async ({
    page,
  }) => {
    const listed = [organization({})];
    await mockList(page, listed);
    // GitHub のアバターのホストへは出ず、画像を差し替える
    // eslint-disable-next-line no-restricted-syntax -- 操作でない直書きのルート（GitHub のアバターの画像の差し替え（外の URL））
    await page.route('https://avatars.githubusercontent.com/**', (route) =>
      route.fulfill({ body: PIXEL, contentType: 'image/png' }),
    );
    await mockGithubUser(page, {
      login_subject: '5550001',
      login_name: 'kotone-dev',
      display_name: '星野 琴音',
      avatar_url: 'https://avatars.githubusercontent.com/u/5550001',
    });
    let created: unknown;
    await routeOperation(page, createOrganization, async (call) => {
      created = call.input;
      listed.push(organization({ slug: 'sakura-dev', name: 'さくら開発', admin_status: 'pending' }));
      await call.fulfill({
        slug: 'sakura-dev',
        name: 'さくら開発',
        admin_login_name: 'kotone-dev',
        invite: null,
      });
    });

    const collect = await watchViolations(page);
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    // 完了の表示では題名が替わるので、名前では絞らない
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: '組織を作る' })).toBeVisible();

    await dialog.getByLabel('URL の名前（slug）').fill('sakura-dev');
    await dialog.getByLabel('表示名').fill('さくら開発');
    // 確かめるまでは作れない
    const submit = dialog.getByRole('button', { name: '作る', exact: true });
    await expect(submit).toBeDisabled();

    await dialog.getByLabel('GitHub のユーザー名').fill('kotone-dev');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await expect(dialog.getByText('星野 琴音')).toBeVisible();
    await expect(dialog.locator('.choice .mono')).toHaveText('kotone-dev');
    await expect(dialog.locator('.choice img')).toBeVisible();
    // 画像が読み込めている（CSP に止められていない）
    expect(await dialog.locator('.choice img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(
      0,
    );
    await expect(submit).toBeEnabled();

    // ユーザー名を直したら、確かめた結果は捨てて、もう一度確かめるまで作れない
    await dialog.getByLabel('GitHub のユーザー名').fill('kotone-dev2');
    await expect(dialog.getByText('星野 琴音')).toHaveCount(0);
    await expect(submit).toBeDisabled();
    await dialog.getByLabel('GitHub のユーザー名').fill('kotone-dev');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await expect(submit).toBeEnabled();

    await submit.click();
    // 完了の表示: 組織の URL とコピー、伝えること
    await expect(dialog.getByRole('heading', { name: '組織を作りました' })).toBeVisible();
    await expect(dialog.getByLabel('組織の URL')).toHaveValue(/\/sakura-dev\/$/);
    await expect(dialog.getByRole('button', { name: 'コピー' })).toBeVisible();
    await expect(dialog.getByText('GitHub の kotone-dev でログインするよう伝えてください。')).toBeVisible();
    expect(created).toEqual({
      slug: 'sakura-dev',
      name: 'さくら開発',
      admin: { provider: 'github', username: 'kotone-dev', login_subject: '5550001' },
    });
    expect(await collect()).toEqual([]);

    await dialog.locator('.dialog-foot').getByRole('button', { name: '閉じる' }).click();
    await expect(dialog).toBeHidden();
    // 一覧が読み直され、指名した人のログイン待ちの印が付く
    const row = page.locator('.table tbody tr').filter({ hasText: 'さくら開発' });
    await expect(row).toContainText('sakura-dev');
    await expect(row.locator('.chip.is-warn')).toHaveText('管理者は指名済み、ログイン待ち');
  });

  test('組織のアカウントや、いないユーザー名は、理由を出して確かめた結果にしない', async ({ page }) => {
    await mockList(page, []);
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');

    await mockGithubUser(page, invalidInput('username', 'github_not_a_user'));
    await dialog.getByLabel('GitHub のユーザー名').fill('github');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await expect(dialog.getByRole('alert')).toContainText('個人のアカウントではありません');
    await expect(dialog.getByRole('button', { name: '作る', exact: true })).toBeDisabled();

    await mockGithubUser(page, invalidInput('username', 'github_user_not_found'));
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await expect(dialog.getByRole('alert')).toContainText('そのユーザー名の人が GitHub にいません');

    // 届かないときは、入力の誤りと分けて知らせる
    await mockGithubUser(page, [503, 'unavailable']);
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await expect(dialog.getByRole('alert')).toContainText('GitHub に届きませんでした');
  });

  test('予約した名前と形の合わない slug は、作る前に欄の下で知らせる', async ({ page }) => {
    await mockList(page, []);
    await mockGithubUser(page, {
      login_subject: '5550002',
      login_name: 'rin-dev',
      display_name: null,
      avatar_url: null,
    });
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('表示名').fill('工房');
    await dialog.getByLabel('GitHub のユーザー名').fill('rin-dev');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await expect(dialog.getByText('表示名なし')).toBeVisible();

    await dialog.getByLabel('URL の名前（slug）').fill('operator');
    await dialog.getByRole('button', { name: '作る', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('アプリが使うので付けられません');

    await dialog.getByLabel('URL の名前（slug）').fill('Bad_Name');
    await dialog.getByRole('button', { name: '作る', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('英小文字、数字、ハイフンで 2〜40 字');
  });

  test('重なる slug は、サーバーの 409 を欄の下で知らせる', async ({ page }) => {
    await mockList(page, []);
    await mockGithubUser(page, {
      login_subject: '5550003',
      login_name: 'rin-dev',
      display_name: 'リン',
      avatar_url: null,
    });
    await failOperation(page, createOrganization, 409, 'conflict');
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('URL の名前（slug）').fill('aoba');
    await dialog.getByLabel('表示名').fill('工房');
    await dialog.getByLabel('GitHub のユーザー名').fill('rin-dev');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await dialog.getByRole('button', { name: '作る', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('この slug はもう使われています');
  });

  test('確かめている最中にユーザー名を直すと、遅れて届いた古い応答では確かめた結果にならず、作れない', async ({
    page,
  }) => {
    await mockList(page, []);
    const alice = deferred<void>();
    await routeOperation(page, resolveGithubUser, async (call) => {
      if (call.input.username === 'alice') await alice.promise;
      await call.fulfill(TOKYO_USER);
    });
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('URL の名前（slug）').fill('sakura-dev');
    await dialog.getByLabel('表示名').fill('工房');
    await dialog.getByLabel('GitHub のユーザー名').fill('alice');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await expect(dialog.getByRole('button', { name: '確かめています' })).toBeVisible();

    // 確かめている最中に bob へ直す。確かめる操作も、もう一度押せる
    await dialog.getByLabel('GitHub のユーザー名').fill('bob');
    await expect(dialog.getByRole('button', { name: '確かめる' })).toBeVisible();
    // 古い alice の応答が届き、画面が処理し終えても、確かめた人は出ず、作れない
    await settleAfterResponse(page, 'resolve-github-user', alice.release);
    await expect(dialog.locator('.choice')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: '作る', exact: true })).toBeDisabled();
  });

  test('確かめている最中に閉じて開き直すと、古い応答は新しいダイアログに入らない', async ({ page }) => {
    await mockList(page, []);
    const pending = deferred<void>();
    await routeOperation(page, resolveGithubUser, async (call) => {
      await pending.promise;
      await call.fulfill(TOKYO_USER);
    });
    await page.goto('/operator');
    const open = page.getByRole('button', { name: '組織を作る' });
    await open.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('GitHub のユーザー名').fill('alice');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await dialog.getByRole('button', { name: 'やめる' }).click();
    await expect(dialog).toBeHidden();

    await open.click();
    await expect(dialog.getByLabel('GitHub のユーザー名')).toHaveValue('');
    await settleAfterResponse(page, 'resolve-github-user', pending.release);
    await expect(dialog.locator('.choice')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: '作る', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: '確かめる' })).toBeVisible();
  });

  test('作っている間は、入力欄と手段が読み取り専用になり、閉じる操作と「作る」を無視し、作り終えると完了の表示に移る', async ({
    page,
  }) => {
    await mockList(page, []);
    await mockGithubUser(page, TOKYO_USER);
    const pending = deferred<void>();
    await routeOperation(page, createOrganization, async (call) => {
      await pending.promise;
      await call.fulfill({ slug: 'sakura-dev', name: '工房', admin_login_name: 'alice-dev', invite: null });
    });
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('URL の名前（slug）').fill('sakura-dev');
    await dialog.getByLabel('表示名').fill('工房');
    await dialog.getByLabel('GitHub のユーザー名').fill('alice');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    const submit = dialog.getByRole('button', { name: '作る', exact: true });
    await submit.focus();
    await submit.click();
    const creating = dialog.getByRole('button', { name: '作っています' });
    await expect(creating).toBeVisible();
    // 「作る」は aria-disabled で、フォーカスを落とさず、押しても何も起きない
    await expect(creating).toHaveAttribute('aria-disabled', 'true');
    await expect(creating).toBeFocused();
    await expect(dialog.getByRole('status')).toHaveText('作っています');
    await expect(dialog.getByLabel('URL の名前（slug）')).toHaveAttribute('readonly', '');
    await expect(dialog.getByLabel('表示名')).toHaveAttribute('readonly', '');
    await expect(dialog.getByLabel('GitHub のユーザー名')).toHaveAttribute('readonly', '');
    await expect(dialog.getByRole('radio', { name: 'Google' })).toBeDisabled();
    // 閉じる操作（Esc、×、やめる）は無視する
    await page.keyboard.press('Escape');
    // aria-disabled の要素は、Playwright が押せないものとして待つので、force で押す（押しても何も起きないことを確かめる）
    await dialog.getByRole('button', { name: '閉じる', exact: true }).first().click({ force: true });
    await dialog.getByRole('button', { name: 'やめる' }).click({ force: true });
    await expect(dialog).toBeVisible();

    await settleAfterResponse(page, 'create-organization', pending.release);
    await expect(dialog.getByRole('heading', { name: '組織を作りました' })).toBeVisible();
    await expect(dialog.getByRole('status')).toHaveText('作りました');
    // フォーカスは完了の表示の本文に移る
    await expect(dialog.locator('p[tabindex="-1"]')).toBeFocused();
  });

  // 管理者がダイアログで確かめた人だとは限らないので、作られていた組織の表示は、人の名前を出さず、一覧の状態だけを出す
  for (const [status, text] of [
    ['active', '管理者は、もうログインしています。'],
    ['pending', '指名された管理者は、まだログインしていません。'],
    ['none', '最初の管理者が書かれていません'],
  ] as const) {
    test(`作れたか分からない失敗の後は一覧を読み直し、同じ slug の組織（管理者の状態 ${status}）があれば、ダイアログの中で示し、URL と状態だけの表示へ移せる`, async ({
      page,
    }) => {
      await expectExistingOrganization(page, status, text);
    });
  }

  async function expectExistingOrganization(page: Page, status: 'active' | 'pending' | 'none', text: string) {
    let created = false;
    await routeOperation(page, listOrganizations, (call) =>
      call.fulfill({
        organizations: created ? [organization({ slug: 'sakura-dev', name: '工房', admin_status: status })] : [],
      }),
    );
    await mockGithubUser(page, TOKYO_USER);
    await routeOperation(page, createOrganization, (call) => {
      // サーバーでは作られたが、応答が 502 で返る（API のエラーの形でない本文なので、route を取り出して返す）
      created = true;
      return call.route.fulfill({ status: 502, body: 'bad gateway', contentType: 'text/plain' });
    });
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('URL の名前（slug）').fill('sakura-dev');
    await dialog.getByLabel('表示名').fill('工房');
    await dialog.getByLabel('GitHub のユーザー名').fill('alice');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await dialog.getByRole('button', { name: '作る', exact: true }).click();

    await expect(dialog.getByText('「sakura-dev」の組織はもう作られています。名前も入力と同じ')).toBeVisible();
    await expect(dialog.getByRole('alert')).toContainText('このダイアログを閉じると入力は消えます');
    // 失敗の枠にフォーカスが移っている
    await expect(dialog.locator('.callout.is-danger')).toBeFocused();

    await dialog.getByRole('button', { name: '作られた組織の URL を見る' }).click();
    await expect(dialog.getByRole('heading', { name: '組織はもう作られています' })).toBeVisible();
    await expect(dialog.getByLabel('組織の URL')).toHaveValue(/\/sakura-dev\/$/);
    await expect(dialog.getByRole('status')).toHaveText('作られていた組織を見ています');
    await expect(dialog.getByText(text)).toBeVisible();
    // 確かめた人（alice-dev）の名前で、ログインするよう伝えない
    await expect(dialog.getByText('でログインするよう伝えてください')).toHaveCount(0);
    await expect(dialog).not.toContainText('alice-dev');
  }

  test('slug の 409 も一覧を読み直す。名前が違う組織なら、この入力で作ったものではないかもしれないと出し、完了の表示へは移せない', async ({
    page,
  }) => {
    await mockList(page, [organization({ slug: 'sakura-dev', name: '別の工房', admin_status: 'none' })]);
    await mockGithubUser(page, TOKYO_USER);
    await failOperation(page, createOrganization, 409, 'conflict');
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('URL の名前（slug）').fill('sakura-dev');
    await dialog.getByLabel('表示名').fill('工房');
    await dialog.getByLabel('GitHub のユーザー名').fill('alice');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await dialog.getByRole('button', { name: '作る', exact: true }).click();
    await expect(dialog.getByText('名前が入力と違うので')).toBeVisible();
    await expect(dialog.getByText('最初の管理者が書かれていません')).toBeVisible();
    await expect(dialog.getByRole('button', { name: '作られた組織の URL を見る' })).toHaveCount(0);
    // slug の欄にフォーカスが移っている
    await expect(dialog.getByLabel('URL の名前（slug）')).toBeFocused();
  });

  test('読み上げの領域は常にあり、確かめている間と確かめた後で文字だけが替わる', async ({ page }) => {
    await mockList(page, []);
    const pending = deferred<void>();
    await routeOperation(page, resolveGithubUser, async (call) => {
      await pending.promise;
      await call.fulfill(TOKYO_USER);
    });
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    const status = dialog.getByRole('status');
    await expect(status).toHaveText('');
    await dialog.getByLabel('GitHub のユーザー名').fill('alice');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await expect(status).toHaveText('確かめています');
    pending.release();
    await expect(status).toHaveText('確かめました: alice-dev');
    // 後から挿入した role="status" の領域は無い（領域は1つだけ）
    await expect(dialog.getByRole('status')).toHaveCount(1);
  });

  test('作った後に一覧の読み直しが失敗しても、完了の表示（組織の URL）は消えない', async ({ page }) => {
    let reads = 0;
    await routeOperation(page, listOrganizations, (call) =>
      ++reads === 1 ? call.fulfill({ organizations: [] }) : call.fail(500, 'internal'),
    );
    await mockGithubUser(page, TOKYO_USER);
    await mockOperation(page, createOrganization, {
      slug: 'sakura-dev',
      name: '工房',
      admin_login_name: 'alice-dev',
      invite: null,
    });
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('URL の名前（slug）').fill('sakura-dev');
    await dialog.getByLabel('表示名').fill('工房');
    await dialog.getByLabel('GitHub のユーザー名').fill('alice');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await dialog.getByRole('button', { name: '作る', exact: true }).click();
    await expect(dialog.getByLabel('組織の URL')).toHaveValue(/\/sakura-dev\/$/);
    // 一覧の読み直しは失敗して、画面の裏は読み込みの失敗になるが、ダイアログは残る
    await expect.poll(() => reads).toBeGreaterThan(1);
    await expect(page.locator('.gate-title')).toHaveText('読み込めませんでした');
    await expect(dialog.getByLabel('組織の URL')).toHaveValue(/\/sakura-dev\/$/);
    await expect(dialog.getByText('GitHub の alice-dev でログインするよう伝えてください。')).toBeVisible();
  });

  test('サーバーの失敗は、辞書に無い 400 も、通信の切れも、5xx も、それぞれ別の文言で出す', async ({ page }) => {
    await mockList(page, []);
    await mockGithubUser(page, TOKYO_USER);
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('URL の名前（slug）').fill('sakura-dev');
    await dialog.getByLabel('表示名').fill('工房');
    await dialog.getByLabel('GitHub のユーザー名').fill('alice');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    const submit = dialog.getByRole('button', { name: '作る', exact: true });

    // 辞書に無い理由の 400 は「届きませんでした」にしない
    await failOperation(page, createOrganization, ...invalidInput('x', 'unknown_code'));
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('入力に誤りがあります');
    await expect(dialog.getByRole('alert')).not.toContainText('届きません');

    // 5xx と通信の切れは、サーバーで作られていることがあるので、一覧を確かめるよう伝える
    await failOperation(page, createOrganization, 500, 'internal');
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('一覧を確かめてから');
    await routeOperation(page, createOrganization, (call) => call.route.abort('connectionreset'));
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('一覧を確かめてから');

    // slug の 409 には、自分が作った組織かもしれないことを添える
    await failOperation(page, createOrganization, 409, 'conflict');
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('今作った組織かもしれない');
  });

  test('作成失敗後の一覧再取得で運用者でなくなったら、破棄したダイアログの一覧を読まない（#1118）', async ({
    page,
  }) => {
    let reads = 0;
    await routeOperation(page, listOrganizations, (call) =>
      ++reads === 1 ? call.fulfill({ organizations: [] }) : call.fail(403, 'forbidden'),
    );
    // 移動先のダッシュボードでも、権限を失った後の状態を返す。
    await mockOperation(page, myOrganizations, { organizations: [], invitations: [], suspended: [], operator: false });
    await mockGithubUser(page, TOKYO_USER);
    await failOperation(page, createOrganization, 409, 'conflict');
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('URL の名前（slug）').fill('sakura-dev');
    await dialog.getByLabel('表示名').fill('工房');
    await dialog.getByLabel('GitHub のユーザー名').fill('alice');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await dialog.getByRole('button', { name: '作る', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(dialog).toHaveCount(0);
    // invalidateAll の続きも終える。開発時の derived_inert は共通 fixture が検出する。
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    expect(reads).toBeGreaterThan(1);
  });

  test('入力欄の長さの上限と、誤りのある欄へのフォーカス、読み上げとの結び付き', async ({ page }) => {
    await mockList(page, []);
    await mockGithubUser(page, invalidInput('username', 'github_user_not_found'));
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    const slug = dialog.getByLabel('URL の名前（slug）');
    await slug.fill('a'.repeat(60));
    // slug は貼り付けで黙って切らない（切ると別の slug で作られる）。長すぎれば作る前の確かめで断る
    expect(await slug.inputValue()).toHaveLength(60);
    const name = dialog.getByLabel('表示名');
    await name.fill('あ'.repeat(120));
    expect(await name.inputValue()).toHaveLength(80);
    const username = dialog.getByLabel('GitHub のユーザー名');
    await username.fill('b'.repeat(60));
    expect(await username.inputValue()).toHaveLength(39);

    // 確かめて失敗すると、ユーザー名の欄にフォーカスが移り、aria-describedby に誤りとヒントの id が入る
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await expect(username).toBeFocused();
    await expect(username).toHaveAttribute('aria-invalid', 'true');
    const describedBy = (await username.getAttribute('aria-describedby')) ?? '';
    expect(describedBy.split(' ')).toEqual(['operator-username-error', 'operator-username-hint']);
    await expect(page.locator('#operator-username-error')).toContainText('GitHub にいません');
    await expect(page.locator('#operator-username-hint')).toBeVisible();

    // 作る前の確かめ（slug の形）で、誤りのある最初の欄へフォーカスが移る
    await mockGithubUser(page, TOKYO_USER);
    await username.fill('alice');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await slug.fill('Bad_Name');
    await name.fill('');
    await dialog.getByRole('button', { name: '作る', exact: true }).click();
    await expect(slug).toBeFocused();
    expect((await slug.getAttribute('aria-describedby'))?.split(' ')).toEqual([
      'operator-slug-error',
      'operator-slug-hint',
    ]);
    await expect(name).toHaveAttribute('aria-invalid', 'true');

    // 長すぎる slug は、切らずに断る
    await slug.fill('a'.repeat(60));
    await name.fill('工房');
    await dialog.getByRole('button', { name: '作る', exact: true }).click();
    await expect(page.locator('#operator-slug-error')).toContainText('2〜40 字');
  });

  test('狭い幅でも、確かめるボタンは入力欄の横に残り、ヒントやエラーの横に落ちない', async ({ page }) => {
    await mockList(page, []);
    await mockGithubUser(page, invalidInput('username', 'github_not_a_user'));
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('GitHub のユーザー名').fill('github');
    await dialog.getByRole('button', { name: '確かめる' }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    const input = (await dialog.getByLabel('GitHub のユーザー名').boundingBox())!;
    const button = (await dialog.getByRole('button', { name: '確かめる' }).boundingBox())!;
    const error = (await dialog.getByRole('alert').boundingBox())!;
    // ボタンの縦の中心が入力欄の高さの中にあり、エラーは入力欄より下にある
    const center = button.y + button.height / 2;
    expect(center).toBeGreaterThanOrEqual(input.y);
    expect(center).toBeLessThanOrEqual(input.y + input.height);
    expect(error.y).toBeGreaterThan(input.y + input.height - 1);
  });

  test('Google を選ぶと、メールアドレスの欄が出る。確かめる手順は無く、入れると作れる', async ({ page }) => {
    await mockList(page, []);
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: 'Google' }).check();
    await expect(dialog.getByLabel('Google のメールアドレス')).toBeVisible();
    await expect(dialog.getByRole('button', { name: '確かめる' })).toHaveCount(0);
    const submit = dialog.getByRole('button', { name: '作る', exact: true });
    await expect(submit).toBeDisabled();
    await dialog.getByLabel('Google のメールアドレス').fill('mio.hoshino@example.com');
    await expect(submit).toBeEnabled();
  });

  test('Google で指名すると、完了の表示に招待の URL とコピー、閉じると二度と出ないことと期限が出て、閉じると消える', async ({
    page,
  }) => {
    const listed = [organization({})];
    await mockList(page, listed);
    const inviteUrl = `http://localhost:8787/invite#${'Qm7tX2vLr9aKpE4wZc8hN3bYd6fGs1uJ0oTiRl5eWxA'}`;
    let created: unknown;
    await routeOperation(page, createOrganization, async (call) => {
      created = call.input;
      listed.push(organization({ slug: 'sakura-dev', name: 'さくら開発', admin_status: 'pending' }));
      await call.fulfill({
        slug: 'sakura-dev',
        name: 'さくら開発',
        admin_login_name: 'mio.hoshino@example.com',
        invite: { url: inviteUrl, expires_at: '2026-11-09T00:00:00.000Z' },
      });
    });
    const collect = await watchViolations(page);
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('URL の名前（slug）').fill('sakura-dev');
    await dialog.getByLabel('表示名').fill('さくら開発');
    await dialog.getByRole('radio', { name: 'Google' }).check();
    await dialog.getByLabel('Google のメールアドレス').fill(' Mio.Hoshino@Example.com ');
    await dialog.getByRole('button', { name: '作る', exact: true }).click();

    await expect(dialog.getByRole('heading', { name: '組織を作りました' })).toBeVisible();
    await expect(dialog.getByLabel('招待の URL')).toHaveValue(inviteUrl);
    await expect(dialog.getByRole('button', { name: 'コピー' })).toBeVisible();
    await expect(
      dialog.getByText('次のメールアドレスの Google アカウントでログインするよう伝えてください。'),
    ).toBeVisible();
    // メールアドレスは等幅で、狭い幅では折り返す
    const email = dialog.locator('b.mono.wrap-anywhere');
    await expect(email).toHaveText('mio.hoshino@example.com');
    await expect(dialog.getByText('この画面を閉じると二度と出せません')).toBeVisible();
    await expect(dialog.getByText('期限までに本人へ伝えてください')).toBeVisible();
    // 招待の URL を失ったときと期限が切れたときは、指名し直すと新しい URL が出ることを添える
    await expect(dialog.getByText('一覧の「管理者を指名」から指名し直すと、新しい招待の URL が出ます')).toBeVisible();
    await expect(dialog.getByText('期限は14日（2026/11/09 09:00 まで）')).toBeVisible();
    // メールアドレスは前後の空白を除いて送る（大文字小文字はサーバーがそろえる）
    expect(created).toEqual({
      slug: 'sakura-dev',
      name: 'さくら開発',
      admin: { provider: 'google', email: 'Mio.Hoshino@Example.com' },
    });
    expect(await collect()).toEqual([]);

    await dialog.locator('.dialog-foot').getByRole('button', { name: '閉じる' }).click();
    await expect(dialog).toBeHidden();
    // 開き直しても、招待の URL は二度と出ない
    await page.getByRole('button', { name: '組織を作る' }).click();
    await expect(page.getByRole('dialog').getByLabel('招待の URL')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Qm7tX2vLr9aKpE4wZc8hN3bYd6fGs1uJ0oTiRl5eWxA');
    await page.getByRole('dialog').locator('.dialog-foot').getByRole('button', { name: 'やめる' }).click();
    // 一覧には、指名済み、ログイン待ちの印が付く
    const row = page.locator('.table tbody tr').filter({ hasText: 'さくら開発' });
    await expect(row.locator('.chip.is-warn')).toHaveText('管理者は指名済み、ログイン待ち');
  });

  test('メールアドレスの形が合わないという応答は、メールアドレスの欄の下で知らせる', async ({ page }) => {
    await mockList(page, []);
    await failOperation(page, createOrganization, ...invalidInput('admin.email', 'email_invalid'));
    await page.goto('/operator');
    await page.getByRole('button', { name: '組織を作る' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('URL の名前（slug）').fill('sakura-dev');
    await dialog.getByLabel('表示名').fill('さくら開発');
    await dialog.getByRole('radio', { name: 'Google' }).check();
    await dialog.getByLabel('Google のメールアドレス').fill('みお@example.com');
    await dialog.getByRole('button', { name: '作る', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('メールアドレスの形に合いません');
    await expect(dialog.getByLabel('Google のメールアドレス')).toBeFocused();
  });

  test('組織の一覧に、期限が切れた指名の印を出す', async ({ page }) => {
    await mockList(page, [organization({ slug: 'kamome', name: 'かもめ社', admin_status: 'expired' })]);
    await page.goto('/operator');
    await expect(page.locator('.table tbody tr').filter({ hasText: 'かもめ社' }).locator('.chip.is-danger')).toHaveText(
      '管理者の招待の URL は期限切れ',
    );
  });

  test('「停止する」は確認のダイアログで理由を選んで送り、一覧が読み直されて停止と消す予定日の印が出る', async ({
    page,
  }) => {
    const listed = [organization({}), organization({ slug: 'hibari', name: 'ひばり工房' })];
    await mockList(page, listed);
    let sent: unknown;
    await routeOperation(page, organizationSuspend, async (call) => {
      sent = call.input;
      listed[1] = organization({
        slug: 'hibari',
        name: 'ひばり工房',
        suspended_at: '2026-10-26T00:00:00.000Z',
        purge_on: '2026-11-25',
      });
      await call.fulfill({ slug: 'hibari', suspended_at: '2026-10-26T00:00:00.000Z', purge_on: '2026-11-25' });
    });
    const collect = await watchViolations(page);
    await page.goto('/operator');
    const row = page.locator('.table tbody tr', { hasText: 'ひばり工房' });
    const button = row.getByRole('button', { name: '「ひばり工房」を停止する' });
    await button.click();

    // 危険の色の確認。理由は既定が「一時的に止める」。取り消せば何も送らない
    const dialog = page.getByRole('dialog', { name: '組織を停止する' });
    await expect(page.locator('.dialog-sheet.is-danger')).toBeVisible();
    await expect(dialog).toContainText('「ひばり工房」を停止します');
    await expect(dialog).not.toContainText('{');
    await expect(dialog.getByRole('radio', { name: /一時的に止める/ })).toBeChecked();
    await dialog.getByRole('button', { name: 'やめる' }).click();
    await expect(dialog).toBeHidden();
    await expectFocusReturned(page, button);
    expect(sent).toBeUndefined();

    await button.click();
    await dialog.getByRole('radio', { name: /解約/ }).check();
    await dialog.getByRole('button', { name: '「ひばり工房」を停止する' }).click();
    await expect(dialog).toBeHidden();
    expect(sent).toEqual({ slug: 'hibari', kind: 'cancellation' });

    await expect(page.getByRole('status').filter({ hasText: '「ひばり工房」を停止しました' })).toBeVisible();
    await expect(row.locator('.chip.is-warn')).toHaveText('停止 2026-10-26');
    await expect(row.locator('.chip.is-danger')).toHaveText('2026-11-25 に消す');
    await expect(row.locator('td.is-actions').getByRole('button')).toHaveText([
      '管理者を指名',
      '停止の理由を変える',
      '再開する',
    ]);
    // もう一方の組織は変わらない
    await expect(page.locator('.table tbody tr', { hasText: 'あおば開発' }).locator('.chip')).toHaveText([
      'チーム用',
      'プラン: 未契約',
    ]);
    expect(await collect()).toEqual([]);
  });

  test('「再開する」は確認なしで送り、一覧が読み直されて印が消える', async ({ page }) => {
    const listed = [
      organization({
        slug: 'hibari',
        name: 'ひばり工房',
        suspended_at: '2026-10-10T00:00:00.000Z',
        purge_on: '2026-11-09',
      }),
    ];
    await mockList(page, listed);
    let sent: unknown;
    await routeOperation(page, organizationResume, async (call) => {
      sent = call.input;
      listed[0] = organization({ slug: 'hibari', name: 'ひばり工房' });
      await call.fulfill({ slug: 'hibari' });
    });
    await page.goto('/operator');
    const row = page.locator('.table tbody tr', { hasText: 'ひばり工房' });
    // 前からの3つの印に、契約の印（未契約）を足した4つ
    await expect(row.locator('.chip')).toHaveCount(4);
    await row.getByRole('button', { name: '「ひばり工房」を再開する' }).click();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(sent).toEqual({ slug: 'hibari' });
    await expect(page.getByRole('status').filter({ hasText: '「ひばり工房」を再開しました' })).toBeVisible();
    await expect(row.locator('.chip')).toHaveText(['チーム用', 'プラン: 未契約']);
    await expect(row.locator('td.is-actions').getByRole('button')).toHaveText(['管理者を指名', '停止する']);
  });

  test('再開を送っている間は、送っている行のボタンの文字が「再開しています」になり、押しても二重に送らない', async ({
    page,
  }) => {
    const listed = [organization({ slug: 'hibari', name: 'ひばり工房', suspended_at: '2026-10-10T00:00:00.000Z' })];
    await mockList(page, listed);
    let requests = 0;
    const gate = deferred<void>();
    await routeOperation(page, organizationResume, async (call) => {
      requests++;
      await gate.promise;
      listed[0] = organization({ slug: 'hibari', name: 'ひばり工房' });
      await call.fulfill({ slug: 'hibari' });
    });
    await page.goto('/operator');
    const row = page.locator('.table tbody tr', { hasText: 'ひばり工房' });
    const resume = row.getByRole('button', { name: '「ひばり工房」を再開する' });
    await resume.click();

    await expect(resume).toHaveText('再開しています');
    await expect(resume).toHaveAttribute('aria-disabled', 'true');
    // 見える文字は替わるが、読み上げの名前は据え置く
    await expect(resume).toHaveAccessibleName('「ひばり工房」を再開する');
    await resume.click({ force: true });
    await row.getByRole('button', { name: '「ひばり工房」の停止の理由を変える' }).click({ force: true });
    // 上限を変える文字のボタンも押せない見た目にし、押してもダイアログを開かない
    const quota = row.getByRole('button', { name: '「ひばり工房」の人数と容量の上限を変える' });
    await expect(quota).toHaveAttribute('aria-disabled', 'true');
    expect(await quota.evaluate((el) => getComputedStyle(el).cursor)).toBe('not-allowed');
    await quota.click({ force: true });
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await settleAfterResponse(page, 'organization-resume', () => gate.release());
    await expect(row.locator('td.is-actions').getByRole('button')).toHaveText(['管理者を指名', '停止する']);
    expect(requests).toBe(1);
  });

  test('「停止の理由を変える」は、今の理由を選んだ状態で開き、今と同じ理由では変えられず、選び直して送ると一覧が読み直される', async ({
    page,
  }) => {
    const listed = [
      organization({ slug: 'hibari', name: 'ひばり工房', suspended_at: '2026-10-10T00:00:00.000Z' }),
      organization({
        slug: 'tsubame',
        name: 'つばめ商会',
        suspended_at: '2026-10-11T00:00:00.000Z',
        purge_on: '2026-11-10',
      }),
    ];
    await mockList(page, listed);
    let sent: unknown;
    await routeOperation(page, organizationSuspensionUpdate, async (call) => {
      sent = call.input;
      listed[0] = organization({
        slug: 'hibari',
        name: 'ひばり工房',
        suspended_at: '2026-10-10T00:00:00.000Z',
        purge_on: '2026-11-25',
      });
      await call.fulfill({ slug: 'hibari', purge_on: '2026-11-25' });
    });
    await page.goto('/operator');

    // 解約の組織は、解約を選んだ状態で開く。危険の色にはしない
    await page.getByRole('button', { name: '「つばめ商会」の停止の理由を変える' }).click();
    const dialog = page.getByRole('dialog', { name: '停止の理由を変える' });
    await expect(dialog.getByRole('radio', { name: /解約/ })).toBeChecked();
    await expect(page.locator('.dialog-sheet.is-danger')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'やめる' }).click();
    await expect(dialog).toBeHidden();

    const button = page.getByRole('button', { name: '「ひばり工房」の停止の理由を変える' });
    await button.click();
    const current = dialog.getByRole('radio', { name: /一時的に止める/ });
    await expect(current).toBeChecked();
    // 最初のフォーカスは、選ばれている今の理由に置く
    await expect(current).toBeFocused();
    // 今と同じ理由では、「変える」を押しても何も送らない。押せない理由を見える文字と読み上げで伝える
    const change = dialog.getByRole('button', { name: '変える' });
    await expect(change).toHaveAttribute('aria-disabled', 'true');
    await expect(change).toHaveAccessibleDescription('今の理由です。別の理由を選ぶと変えられます。');
    await expect(dialog.getByText('今の理由です。別の理由を選ぶと変えられます。')).toBeVisible();
    await change.click({ force: true });
    expect(sent).toBeUndefined();

    await dialog.getByRole('radio', { name: /解約/ }).check();
    await expect(change).toHaveAttribute('aria-disabled', 'false');
    await expect(change).not.toHaveAttribute('aria-describedby');
    await expect(dialog.getByText('今の理由です。別の理由を選ぶと変えられます。')).toBeHidden();
    await change.click();
    await expect(dialog).toBeHidden();
    expect(sent).toEqual({ slug: 'hibari', kind: 'cancellation' });
    await expect(page.getByRole('status').filter({ hasText: '「ひばり工房」の停止の理由を変えました' })).toBeVisible();
    const row = page.locator('.table tbody tr', { hasText: 'ひばり工房' });
    await expect(row.locator('.chip.is-warn')).toHaveText('停止 2026-10-10');
    await expect(row.locator('.chip.is-danger')).toHaveText('2026-11-25 に消す');
  });

  test('消す予定日を過ぎた解約の組織の行は、管理者の指名、停止の理由の切り替え、再開を出さず、できない理由を出す', async ({
    page,
  }) => {
    await mockList(page, [
      organization({
        slug: 'kiri',
        name: 'きり製作所',
        suspended_at: '2026-09-10T00:00:00.000Z',
        purge_on: '2026-10-10',
        purge_due: true,
      }),
      organization({
        slug: 'nagi',
        name: 'なぎ設計',
        suspended_at: '2026-10-11T00:00:00.000Z',
        purge_on: '2026-11-10',
      }),
    ]);
    const collect = await watchViolations(page);
    await page.goto('/operator');
    const due = page.locator('.table tbody tr', { hasText: 'きり製作所' });
    await expect(due.locator('.chip.is-danger')).toHaveText('2026-10-10 に消す');
    const actions = due.locator('td.is-actions');
    // 管理者の指名し直しも出さない（サーバーが purge_due で断る）
    await expect(actions.getByRole('button')).toHaveCount(0);
    await expect(actions.locator('.props-note')).toHaveText(
      '消す予定日を過ぎたので、再開も停止の理由の切り替えも管理者の指名もできません',
    );
    // 予定日を過ぎていない解約の組織は、今どおり両方を出す
    await expect(
      page.locator('.table tbody tr', { hasText: 'なぎ設計' }).locator('td.is-actions').getByRole('button'),
    ).toHaveText(['管理者を指名', '停止の理由を変える', '再開する']);
    expect(await collect()).toEqual([]);
  });

  test('390px の幅でも、消す予定日を過ぎた行の理由の注記は行の中で折り返し、横にはみ出さない', async ({ page }) => {
    await mockList(page, [
      organization({}),
      organization({
        slug: 'kiri',
        name: 'きり製作所',
        suspended_at: '2026-09-10T00:00:00.000Z',
        purge_on: '2026-10-10',
        purge_due: true,
        admin_status: 'expired',
      }),
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/operator');
    const wrap = page.locator('.table-wrap');
    const note = page.locator('.table tbody tr', { hasText: 'きり製作所' }).locator('td.is-actions .props-note');
    await expect(note).toBeVisible();
    expect(await wrap.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const wrapBox = (await wrap.boundingBox())!;
    const noteBox = (await note.boundingBox())!;
    expect(noteBox.x).toBeGreaterThanOrEqual(wrapBox.x);
    expect(noteBox.x + noteBox.width).toBeLessThanOrEqual(wrapBox.x + wrapBox.width);
    // 操作の列の nowrap を継がない
    expect(await note.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('normal');
  });

  // 1024px は表の最小の幅に届かず、元から .table-wrap の横スクロールで受ける（docs/design.md の Gate の wide）。
  // 横スクロールが無いことは、収まる 1280px でだけ確かめる
  for (const { width, fits } of [
    { width: 1024, fits: false },
    { width: 1280, fits: true },
  ]) {
    test(`${width}px の幅では、消す予定日を過ぎた行の理由の注記は縦長に潰れない`, async ({ page }) => {
      await mockList(page, [
        organization({}),
        organization({
          slug: 'kiri',
          name: 'きり製作所',
          suspended_at: '2026-09-10T00:00:00.000Z',
          purge_on: '2026-10-10',
          purge_due: true,
          admin_status: 'expired',
        }),
      ]);
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/operator');
      const wrap = page.locator('.table-wrap');
      const note = page.locator('.table tbody tr', { hasText: 'きり製作所' }).locator('td.is-actions .props-note');
      await expect(note).toBeVisible();
      if (fits) expect(await wrap.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      // 1行に数文字ずつの縦長にならない（3行まで）
      const lines = await note.evaluate(
        (el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
      );
      expect(lines).toBeLessThanOrEqual(3.2);
    });
  }

  test('purge_due で断られた後、読み直した行がまだ予定日を過ぎていなければ、画面の見出しへフォーカスを移す', async ({
    page,
  }) => {
    await mockList(page, [
      organization({
        slug: 'kiri',
        name: 'きり製作所',
        suspended_at: '2026-09-10T00:00:00.000Z',
        purge_on: '2026-10-10',
      }),
    ]);
    await failOperation(page, organizationResume, 409, 'purge_due');
    await page.goto('/operator');
    await page.getByRole('button', { name: '「きり製作所」を再開する' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: '「きり製作所」は消す予定日を過ぎたので再開できません' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: '運用' })).toBeFocused();
  });

  test('開いた後に予定日を過ぎ、再開や理由の切り替えが purge_due で断られたら、理由を知らせて読み直し、理由へフォーカスを移す', async ({
    page,
  }) => {
    const listed = [
      organization({
        slug: 'kiri',
        name: 'きり製作所',
        suspended_at: '2026-09-10T00:00:00.000Z',
        purge_on: '2026-10-10',
      }),
      organization({
        slug: 'nagi',
        name: 'なぎ設計',
        suspended_at: '2026-10-11T00:00:00.000Z',
        purge_on: '2026-10-10',
      }),
    ];
    await mockList(page, listed);
    await routeOperation(page, organizationResume, (call) => {
      listed[0] = { ...listed[0]!, purge_due: true };
      return call.fail(409, 'purge_due');
    });
    let sent: unknown;
    await routeOperation(page, organizationSuspensionUpdate, (call) => {
      sent = call.input;
      listed[1] = { ...listed[1]!, purge_due: true };
      return call.fail(409, 'purge_due');
    });
    await page.goto('/operator');

    await page.getByRole('button', { name: '「きり製作所」を再開する' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: '「きり製作所」は消す予定日を過ぎたので再開できません' }),
    ).toBeVisible();
    const kiri = page.locator('.table tbody tr', { hasText: 'きり製作所' }).locator('td.is-actions');
    await expect(kiri.getByRole('button')).toHaveCount(0);
    await expect(kiri.locator('.props-note')).toBeFocused();

    await page.getByRole('button', { name: '「なぎ設計」の停止の理由を変える' }).click();
    const dialog = page.getByRole('dialog', { name: '停止の理由を変える' });
    await dialog.getByRole('radio', { name: /一時的に止める/ }).check();
    await dialog.getByRole('button', { name: '変える' }).click();
    await expect(dialog).toBeHidden();
    expect(sent).toEqual({ slug: 'nagi', kind: 'temporary' });
    await expect(
      page.getByRole('status').filter({ hasText: '「なぎ設計」は消す予定日を過ぎたので、停止の理由を変えられません' }),
    ).toBeVisible();
    const nagi = page.locator('.table tbody tr', { hasText: 'なぎ設計' }).locator('td.is-actions');
    await expect(nagi.getByRole('button')).toHaveCount(0);
    await expect(nagi.locator('.props-note')).toHaveText(
      '消す予定日を過ぎたので、再開も停止の理由の切り替えも管理者の指名もできません',
    );
    await expect(nagi.locator('.props-note')).toBeFocused();
  });

  test('開いた後に予定日を過ぎ、管理者の指名し直しが purge_due で断られたら、閉じて理由を知らせ、読み直して理由へフォーカスを移す', async ({
    page,
  }) => {
    const listed = [
      organization({
        slug: 'kiri',
        name: 'きり製作所',
        suspended_at: '2026-09-10T00:00:00.000Z',
        purge_on: '2026-10-10',
      }),
    ];
    await mockList(page, listed);
    let sent: unknown;
    await routeOperation(page, organizationAdminReassign, (call) => {
      sent = call.input;
      listed[0] = { ...listed[0]!, purge_due: true };
      return call.fail(409, 'purge_due');
    });
    await page.goto('/operator');
    await page.getByRole('button', { name: '「きり製作所」の管理者を指名' }).click();
    const dialog = page.getByRole('dialog', { name: '管理者を指名し直す' });
    await dialog.getByRole('radio', { name: 'Google' }).check();
    await dialog.getByLabel('Google のメールアドレス').fill('kai.tsukishiro@example.com');
    await dialog.getByRole('button', { name: '指名する', exact: true }).click();

    await expect(dialog).toBeHidden();
    expect(sent).toEqual({ slug: 'kiri', admin: { provider: 'google', email: 'kai.tsukishiro@example.com' } });
    await expect(
      page.getByRole('status').filter({ hasText: '「きり製作所」は消す予定日を過ぎたので、管理者を指名できません' }),
    ).toBeVisible();
    const kiri = page.locator('.table tbody tr', { hasText: 'きり製作所' }).locator('td.is-actions');
    await expect(kiri.getByRole('button')).toHaveCount(0);
    await expect(kiri.locator('.props-note')).toBeFocused();
  });

  test('長い組織の名前は、停止のダイアログの本文で折り返し、横にはみ出さない', async ({ page }) => {
    const longName = 'とても長い名前の組織'.repeat(8) + 'x'.repeat(60);
    await mockList(page, [organization({ name: longName })]);
    await page.goto('/operator');
    // 長い名前で表が横にはみ出す。押すと表の横のスクロールが動き、ダイアログの後ろの画面の位置が変わるので、
    // 書体の差し替えと読み込みが終わり、表の幅が決まってから押す（#465）
    const stop = page.getByRole('button', { name: `「${longName}」を停止する` });
    await expect(stop).toBeVisible();
    await waitForSettled(page);
    await page.evaluate(() => document.fonts.ready);
    await stop.click();
    const text = page.getByRole('dialog').locator('p.wrap-anywhere');
    await expect(text).toContainText(longName);
    expect(await text.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });

  test('停止を送っている間は、「停止する」を押しても無視し、ダイアログも閉じられず、1回しか送らない', async ({
    page,
  }) => {
    const listed = [organization({})];
    await mockList(page, listed);
    let requests = 0;
    const gate = deferred<void>();
    await routeOperation(page, organizationSuspend, async (call) => {
      requests++;
      await gate.promise;
      listed[0] = organization({ suspended_at: '2026-10-26T00:00:00.000Z' });
      await call.fulfill({ slug: 'aoba', suspended_at: '2026-10-26T00:00:00.000Z', purge_on: null });
    });
    await page.goto('/operator');
    await page.getByRole('button', { name: '「あおば開発」を停止する' }).click();
    const dialog = page.getByRole('dialog', { name: '組織を停止する' });
    await dialog.getByRole('button', { name: '「あおば開発」を停止する' }).click();

    const submitting = dialog.getByRole('button', { name: '停止しています' });
    await expect(submitting).toHaveAttribute('aria-disabled', 'true');
    await expect(dialog.getByRole('status')).toHaveText('停止しています');
    await submitting.click({ force: true });
    await dialog.getByRole('button', { name: 'やめる' }).click({ force: true });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();

    await settleAfterResponse(page, 'organization-suspend', () => gate.release());
    await expect(dialog).toBeHidden();
    expect(requests).toBe(1);
  });

  test('先に別の画面で操作されていた（409）ときは、状態が変わっていたと知らせて一覧を読み直す', async ({ page }) => {
    const listed = [
      organization({}),
      organization({ slug: 'hibari', name: 'ひばり工房', suspended_at: '2026-10-10T00:00:00.000Z' }),
    ];
    await mockList(page, listed);
    await routeOperation(page, organizationSuspend, (call) => {
      listed[0] = organization({ suspended_at: '2026-10-25T00:00:00.000Z' });
      return call.fail(409, 'conflict');
    });
    await routeOperation(page, organizationResume, (call) => {
      listed[1] = organization({ slug: 'hibari', name: 'ひばり工房' });
      return call.fail(409, 'conflict');
    });
    await page.goto('/operator');

    await page.getByRole('button', { name: '「あおば開発」を停止する' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '「あおば開発」を停止する' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: '「あおば開発」の状態が変わっていました' })).toBeVisible();
    await expect(page.getByRole('button', { name: '「あおば開発」を再開する' })).toHaveText('再開する');

    await page.getByRole('button', { name: '「ひばり工房」を再開する' }).click();
    await expect(page.getByRole('status').filter({ hasText: '「ひばり工房」の状態が変わっていました' })).toBeVisible();
    await expect(
      page.locator('.table tbody tr', { hasText: 'ひばり工房' }).locator('td.is-actions').getByRole('button'),
    ).toHaveText(['管理者を指名', '停止する']);
  });

  test('停止の通信や 5xx の失敗は、ダイアログを開いたまま中に理由を出し、見つからない（404）はトーストで知らせて閉じる', async ({
    page,
  }) => {
    await mockList(page, [organization({})]);
    let status = 500;
    await routeOperation(page, organizationSuspend, (call) =>
      call.fail(status, status === 404 ? 'not_found' : 'internal'),
    );
    await page.goto('/operator');
    await page.getByRole('button', { name: '「あおば開発」を停止する' }).click();
    const dialog = page.getByRole('dialog', { name: '組織を停止する' });
    await dialog.getByRole('button', { name: '「あおば開発」を停止する' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('組織を停止できませんでした。もう一度試してください。');
    await expect(dialog).toBeVisible();

    status = 404;
    await dialog.getByRole('button', { name: '「あおば開発」を停止する' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: '「あおば開発」を操作できませんでした' })).toBeVisible();
  });

  // 人数と添付ファイルの上限の変更（organization-quota-update）。サーバーの処理は test/operator-quota.test.ts
  test.describe('上限の変更', () => {
    const GIB = 1024 ** 3;

    test('微小な使用量を一覧と上限変更の案内にバイト数で出す', async ({ page }) => {
      await mockList(page, [organization({ attachment_used_bytes: 52000 })]);
      await page.goto('/operator');
      const row = page.locator('.table tbody tr').filter({ hasText: 'あおば開発' });
      await expect(row.locator('td[data-label="添付・Wiki / 上限"]')).toContainText('52,000 B / 30 GB');
      await row.getByRole('button', { name: '「あおば開発」の人数と容量の上限を変える' }).click();
      await expect(page.getByRole('dialog', { name: '人数と添付ファイルの上限を変える' })).toContainText(
        '合計 52,000 B',
      );
    });

    test('今の合計と通知の注意を出し、使用量より小さい上限の選択を警告する', async ({ page }) => {
      await mockList(page, [organization({ attachment_used_bytes: 40 * GIB })]);
      await page.goto('/operator');
      await page.getByRole('button', { name: '「あおば開発」の人数と容量の上限を変える' }).click();
      const dialog = page.getByRole('dialog', { name: '人数と添付ファイルの上限を変える' });
      await expect(dialog).toContainText('合計 40 GB（上限 30 GB）');
      await expect(dialog).toContainText('次に80%を超えたときに管理者へまた通知します');
      await expect(dialog.locator('.callout.is-warn')).toContainText('選んだ上限は今の合計より小さい');
      await dialog.getByRole('radio', { name: /標準/ }).check();
      await expect(dialog.locator('.callout.is-warn')).toHaveCount(0);
    });

    test('今の上限に合う段階を選んで開き、同じ値では変えられず、標準を選んで送ると一覧が読み直される', async ({
      page,
    }) => {
      const listed = [organization({}), organization({ slug: 'hibari', name: 'ひばり工房' })];
      await mockList(page, listed);
      let sent: unknown;
      await routeOperation(page, organizationQuotaUpdate, async (call) => {
        sent = call.input;
        listed[0] = organization({ seats: { used: 5, limit: 50 }, attachment_quota_bytes: 100 * GIB });
        await call.fulfill({ slug: 'aoba', member_limit: 50, attachment_quota_bytes: 100 * GIB });
      });
      const collect = await watchViolations(page);
      await page.goto('/operator');
      const button = page.getByRole('button', { name: '「あおば開発」の人数と容量の上限を変える' });
      await expect(button).toHaveText('人数と容量の上限を変える');
      await button.click();

      const dialog = page.getByRole('dialog', { name: '人数と添付ファイルの上限を変える' });
      // 取り消せる変更なので危険の色にしない（閉じている停止のダイアログの枠は数えない）
      await expect(dialog).toBeVisible();
      await expect(page.locator('.dialog-sheet.is-danger:visible')).toHaveCount(0);
      await expect(dialog).toContainText(
        '「あおば開発」の上限を変えます。今は人数 5 人（上限 15 人）、添付ファイルと Wiki の合計 5 GB（上限 30',
      );
      await expect(dialog).not.toContainText('{');
      // 数と「人」の間は不可分の空白で、折り返しで割れない
      expect(await dialog.locator('p.wrap-anywhere').textContent()).toContain('5 人（上限 15 人）');
      expect(await dialog.locator('.choice span').first().textContent()).toContain('15 人・30 GB');
      // 今の合計と、容量を下げたとき・上げたときの注意を示す
      await expect(dialog).toContainText('合計 5 GB');
      await expect(dialog).toContainText('80%');
      await expect(dialog.getByRole('radio')).toHaveCount(3);
      const small = dialog.getByRole('radio', { name: /小さい組織/ });
      await expect(small).toBeChecked();
      await expect(small).toBeFocused();
      await expect(dialog.getByText('15 人・30')).toBeVisible();
      await expect(dialog.getByText('50 人・100')).toBeVisible();
      // ほかの値の欄は、ほかの値を選ぶまで出さない
      await expect(dialog.getByRole('spinbutton')).toHaveCount(0);

      // 今と同じ値では、「変える」を押しても何も送らない。押せない理由を見える文字と読み上げで伝える
      const change = dialog.getByRole('button', { name: '変える' });
      await expect(change).toHaveAttribute('aria-disabled', 'true');
      await expect(change).toHaveAccessibleDescription('今の上限です。別の値を選ぶと変えられます。');
      await change.click({ force: true });
      expect(sent).toBeUndefined();

      // やめれば何も送らず、開いたボタンにフォーカスを戻す
      await dialog.getByRole('button', { name: 'やめる' }).click();
      await expect(dialog).toBeHidden();
      await expectFocusReturned(page, button);

      await button.click();
      await dialog.getByRole('radio', { name: /標準/ }).check();
      await expect(change).toHaveAttribute('aria-disabled', 'false');
      await expect(change).not.toHaveAttribute('aria-describedby');
      await change.click();
      await expect(dialog).toBeHidden();
      // 開いたときに見ていた上限を expected に添え、ダイアログを開いた後に別の運用者が変えていればサーバーが 409 で断る
      expect(sent).toEqual({
        slug: 'aoba',
        member_limit: 50,
        attachment_quota_bytes: 100 * GIB,
        expected: { member_limit: 15, attachment_quota_bytes: 30 * GIB },
      });

      await expect(page.getByRole('status').filter({ hasText: '「あおば開発」の上限を変えました' })).toBeVisible();
      const row = page.locator('.table tbody tr', { hasText: 'あおば開発' });
      await expect(row.locator('td[data-label="人数 / 上限"]')).toHaveText('5 / 50');
      await expect(row.locator('td[data-label="添付・Wiki / 上限"]')).toContainText('100 GB');
      // 標準の組織は、開き直すと標準を選んだ状態で開く
      await button.click();
      await expect(dialog.getByRole('radio', { name: /標準/ })).toBeChecked();
      expect(await collect()).toEqual([]);
    });

    test('段階に合わない上限は「ほかの値」を今の値で埋めて開き、範囲の外の値は送る前に欄の下で断る', async ({
      page,
    }) => {
      const listed = [
        organization({ seats: { used: 60, limit: 120 }, attachment_quota_bytes: 250 * GIB }),
        organization({ slug: 'hibari', name: 'ひばり工房', attachment_quota_bytes: 512 * 1024 ** 2 }),
      ];
      await mockList(page, listed);
      const sent: unknown[] = [];
      await routeOperation(page, organizationQuotaUpdate, async (call) => {
        sent.push(call.input);
        listed[0] = organization({ seats: { used: 60, limit: 200 }, attachment_quota_bytes: 300 * GIB });
        await call.fulfill({ slug: 'aoba', member_limit: 200, attachment_quota_bytes: 300 * GIB });
      });
      const collect = await watchViolations(page);
      await page.goto('/operator');

      // 1 GB 未満の上限は、GB の整数の 1 で埋める
      await page.getByRole('button', { name: '「ひばり工房」の人数と容量の上限を変える' }).click();
      const dialog = page.getByRole('dialog', { name: '人数と添付ファイルの上限を変える' });
      await expect(dialog).toContainText('合計 5 GB（上限 512 MB）です');
      await expect(dialog.getByRole('spinbutton', { name: '添付ファイルの上限（GB）' })).toHaveValue('1');
      await dialog.getByRole('button', { name: 'やめる' }).click();

      await page.getByRole('button', { name: '「あおば開発」の人数と容量の上限を変える' }).click();
      await expect(dialog.getByRole('radio', { name: /ほかの値/ })).toBeChecked();
      const members = dialog.getByRole('spinbutton', { name: '人数の上限（人）' });
      const size = dialog.getByRole('spinbutton', { name: '添付ファイルの上限（GB）' });
      await expect(members).toHaveValue('120');
      await expect(size).toHaveValue('250');
      // ほかの値のときは、最初のフォーカスを選ばれた選択肢に置く
      await expect(dialog.getByRole('radio', { name: /ほかの値/ })).toBeFocused();
      const change = dialog.getByRole('button', { name: '変える' });
      await expect(change).toHaveAttribute('aria-disabled', 'true');

      // 0 以下と空は断り、最初の誤りの欄へフォーカスを移す
      await members.fill('0');
      await size.fill('');
      await change.click();
      await expect(dialog.locator('.field-error')).toHaveText([
        '人数の上限は 1〜10,000 の整数で入れてください。',
        '添付ファイルの上限は 1〜102,400 の整数（GB）で入れてください。',
      ]);
      await expect(members).toBeFocused();
      await expect(members).toHaveAttribute('aria-invalid', 'true');
      await expect(members).toHaveAccessibleDescription('人数の上限は 1〜10,000 の整数で入れてください。');
      // 選択肢を選び直すと、欄の誤りは消える（ほかの値へ戻しても残らない）
      await dialog.getByRole('radio', { name: /標準/ }).check();
      await dialog.getByRole('radio', { name: /ほかの値/ }).check();
      await expect(dialog.locator('.field-error')).toHaveCount(0);
      await members.fill('0');
      await size.fill('');
      await change.click();
      await expect(dialog.locator('.field-error')).toHaveCount(2);
      // 小数と負の値も断る
      await members.fill('-3');
      await size.fill('1.5');
      await change.click();
      await expect(dialog.locator('.field-error')).toHaveCount(2);
      expect(sent).toEqual([]);

      // 直すと誤りが消え、GB をバイトにして送る
      await members.fill('200');
      await expect(members).toHaveAttribute('aria-invalid', 'false');
      await size.fill('300');
      await expect(dialog.locator('.field-error')).toHaveCount(0);
      await size.press('Enter');
      await expect(dialog).toBeHidden();
      expect(sent).toEqual([
        {
          slug: 'aoba',
          member_limit: 200,
          attachment_quota_bytes: 300 * GIB,
          expected: { member_limit: 120, attachment_quota_bytes: 250 * GIB },
        },
      ]);
      const row = page.locator('.table tbody tr', { hasText: 'あおば開発' });
      await expect(row.locator('td[data-label="人数 / 上限"]')).toHaveText('60 / 200');
      expect(await collect()).toEqual([]);
    });

    test('容量が GB の整数でない組織は、容量の欄を触らなければ今のバイト数のまま送る', async ({ page }) => {
      const MIB_512 = 512 * 1024 ** 2;
      const listed = [organization({ slug: 'hibari', name: 'ひばり工房', attachment_quota_bytes: MIB_512 })];
      await mockList(page, listed);
      const sent: unknown[] = [];
      await routeOperation(page, organizationQuotaUpdate, async (call) => {
        const { member_limit, attachment_quota_bytes } = call.input;
        sent.push(call.input);
        listed[0] = organization({
          slug: 'hibari',
          name: 'ひばり工房',
          seats: { used: 5, limit: member_limit },
          attachment_quota_bytes,
        });
        await call.fulfill({ slug: 'hibari', member_limit, attachment_quota_bytes });
      });
      await page.goto('/operator');
      const open = page.getByRole('button', { name: '「ひばり工房」の人数と容量の上限を変える' });
      const dialog = page.getByRole('dialog', { name: '人数と添付ファイルの上限を変える' });
      await open.click();
      await expect(dialog.getByRole('radio', { name: /ほかの値/ })).toBeChecked();
      // 開いたままなら今の上限と同じなので、「変える」は押せない（欄の 1 GB は表示のための丸め）
      const change = dialog.getByRole('button', { name: '変える' });
      await expect(change).toHaveAttribute('aria-disabled', 'true');

      // 人数だけを変えると、容量は 512 MB のまま送る
      await dialog.getByRole('spinbutton', { name: '人数の上限（人）' }).fill('20');
      await expect(change).toHaveAttribute('aria-disabled', 'false');
      await change.click();
      await expect(dialog).toBeHidden();
      expect(sent).toEqual([
        {
          slug: 'hibari',
          member_limit: 20,
          attachment_quota_bytes: MIB_512,
          expected: { member_limit: 15, attachment_quota_bytes: MIB_512 },
        },
      ]);
      const row = page.locator('.table tbody tr', { hasText: 'ひばり工房' });
      await expect(row.locator('td[data-label="添付・Wiki / 上限"]')).toContainText('512 MB');

      // 容量の欄を触れば、入れた GB を送る
      await open.click();
      await dialog.getByRole('spinbutton', { name: '添付ファイルの上限（GB）' }).fill('2');
      await change.click();
      await expect(dialog).toBeHidden();
      expect(sent[1]).toMatchObject({ member_limit: 20, attachment_quota_bytes: 2 * GIB });
    });

    test('先に変えられていた（409）、見つからない（404）はトーストで知らせて閉じ、5xx と通信の切れはダイアログの中に理由を出して閉じると読み直す', async ({
      page,
    }) => {
      const listed = [organization({})];
      await mockList(page, listed);
      let status = 409;
      const failedText =
        '上限を変えられませんでした。変わっていることもあるので、閉じた後の一覧で確かめてからもう一度試してください。';
      await routeOperation(page, organizationQuotaUpdate, (call) => {
        if (status === 409) listed[0] = organization({ seats: { used: 5, limit: 30 } });
        // 書かれたか分からない失敗。サーバーでは書けていた
        if (status === 500)
          listed[0] = organization({ seats: { used: 5, limit: 50 }, attachment_quota_bytes: 100 * GIB });
        if (status === 0) return call.route.abort('connectionreset');
        const code = status === 409 ? 'conflict' : status === 404 ? 'not_found' : 'internal';
        return call.fail(status, code);
      });
      await page.goto('/operator');
      const open = page.getByRole('button', { name: '「あおば開発」の人数と容量の上限を変える' });
      const dialog = page.getByRole('dialog', { name: '人数と添付ファイルの上限を変える' });

      await open.click();
      await dialog.getByRole('radio', { name: /標準/ }).check();
      await dialog.getByRole('button', { name: '変える' }).click();
      await expect(dialog).toBeHidden();
      await expect(
        page.getByRole('status').filter({ hasText: '「あおば開発」の状態が変わっていました' }),
      ).toBeVisible();
      await expect(page.locator('td[data-label="人数 / 上限"]')).toHaveText('5 / 30');

      status = 500;
      await open.click();
      // 読み直した上限（30 人）はどの段階にも合わないので、ほかの値で開く
      await expect(dialog.getByRole('radio', { name: /ほかの値/ })).toBeChecked();
      await dialog.getByRole('radio', { name: /標準/ }).check();
      await dialog.getByRole('button', { name: '変える' }).click();
      await expect(dialog.getByRole('alert')).toHaveText(failedText);
      await expect(dialog).toBeVisible();
      // 選択肢を選び直すと、失敗の文は消える
      await dialog.getByRole('radio', { name: /ほかの値/ }).check();
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      // 書かれたか分からない失敗の後は、閉じると一覧を読み直す
      await dialog.getByRole('button', { name: 'やめる' }).click();
      await expect(dialog).toBeHidden();
      await expect(page.locator('td[data-label="人数 / 上限"]')).toHaveText('5 / 50');

      // 通信の切れも同じ文
      status = 0;
      await open.click();
      await dialog.getByRole('radio', { name: /小さい組織/ }).check();
      await dialog.getByRole('button', { name: '変える' }).click();
      await expect(dialog.getByRole('alert')).toHaveText(failedText);

      status = 404;
      await dialog.getByRole('button', { name: '変える' }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole('status').filter({ hasText: '「あおば開発」を操作できませんでした' })).toBeVisible();
    });

    test('送っている間は「変える」を押しても無視し、ダイアログも閉じられず、1回しか送らない', async ({ page }) => {
      const listed = [organization({})];
      await mockList(page, listed);
      let requests = 0;
      const gate = deferred<void>();
      await routeOperation(page, organizationQuotaUpdate, async (call) => {
        requests++;
        await gate.promise;
        listed[0] = organization({ seats: { used: 5, limit: 50 }, attachment_quota_bytes: 100 * GIB });
        await call.fulfill({ slug: 'aoba', member_limit: 50, attachment_quota_bytes: 100 * GIB });
      });
      await page.goto('/operator');
      await page.getByRole('button', { name: '「あおば開発」の人数と容量の上限を変える' }).click();
      const dialog = page.getByRole('dialog', { name: '人数と添付ファイルの上限を変える' });
      await dialog.getByRole('radio', { name: /標準/ }).check();
      await dialog.getByRole('button', { name: '変える' }).click();

      const submitting = dialog.getByRole('button', { name: '変えています' });
      await expect(submitting).toHaveAttribute('aria-disabled', 'true');
      await expect(dialog.getByRole('status')).toHaveText('変えています');
      await submitting.click({ force: true });
      await dialog.getByRole('button', { name: 'やめる' }).click({ force: true });
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();

      await settleAfterResponse(page, 'organization-quota-update', () => gate.release());
      await expect(dialog).toBeHidden();
      expect(requests).toBe(1);
    });
  });

  test.describe('追加容量の変更', () => {
    const GIB = 1024 ** 3;
    for (const personal of [false, true]) {
      test(`${personal ? '自分用' : 'チーム用'}に追加容量を付けると一覧の上限と口数が変わる`, async ({ page }) => {
        const previous = personal
          ? null
          : {
              plan: 'team' as const,
              billing_interval: 'monthly' as const,
              extra_10gb_units: 0,
              extra_50gb_units: 0,
              custom_member_limit: null,
              custom_attachment_quota_bytes: null,
            };
        const listed = [
          organization({
            name: 'あおば開発',
            kind: personal ? 'personal' : 'team',
            contract: previous,
            seats: { used: personal ? 1 : 5, limit: personal ? 1 : 15 },
            attachment_quota_bytes: (personal ? 1 : 30) * GIB,
          }),
        ];
        await mockList(page, listed);
        let sent: unknown;
        await routeOperation(page, organizationStorageUpdate, async (call) => {
          sent = call.input;
          const contract = {
            plan: personal ? ('personal' as const) : ('team' as const),
            custom_member_limit: null,
            custom_attachment_quota_bytes: null,
            billing_interval: 'monthly' as const,
            extra_10gb_units: personal ? 1 : 0,
            extra_50gb_units: personal ? 0 : 1,
          };
          listed[0] = organization({ ...listed[0], contract, attachment_quota_bytes: (personal ? 11 : 80) * GIB });
          await call.fulfill({
            slug: 'aoba',
            contract,
            attachment_quota_bytes: (personal ? 11 : 80) * GIB,
            member_limit: personal ? 1 : 15,
            trial_ends_on: null,
          });
        });
        const collect = await watchViolations(page);
        await page.goto('/operator');
        await page.getByRole('button', { name: '「あおば開発」の追加容量を変える' }).click();
        const dialog = page.getByRole('dialog', { name: '追加容量を変える' });
        await dialog.getByRole('spinbutton', { name: personal ? '＋10 GB の口数' : '＋50 GB の口数' }).fill('1');
        await expect(dialog).toContainText(`変えた後の添付ファイルと Wiki の上限は ${personal ? 11 : 80} GB です。`);
        await dialog.getByRole('button', { name: '変える' }).click();
        await expect(dialog).toBeHidden();
        expect(sent).toEqual({
          slug: 'aoba',
          billing_interval: 'monthly',
          extra_10gb_units: personal ? 1 : 0,
          extra_50gb_units: personal ? 0 : 1,
          expected: previous,
        });
        const row = page.locator('.table tbody tr', { hasText: 'あおば開発' });
        await expect(row).toContainText(`${personal ? 11 : 80} GB`);
        await expect(row).toContainText(personal ? '+10 GB × 1 口' : '+50 GB × 1 口');
        expect(await collect()).toEqual([]);
      });
    }
    test('口数の入力エラーを日本語で出し、最初の欄へ戻す', async ({ page }) => {
      await mockList(page, [organization({ kind: 'personal', attachment_quota_bytes: GIB })]);
      let requests = 0;
      await routeOperation(page, organizationStorageUpdate, async () => {
        requests++;
      });
      await page.goto('/operator');
      await page.getByRole('button', { name: '「あおば開発」の追加容量を変える' }).click();
      const dialog = page.getByRole('dialog', { name: '追加容量を変える' });
      const field = dialog.getByRole('spinbutton', { name: '＋10 GB の口数' });
      for (const invalid of ['', '-1', '0.5', '101']) {
        await field.fill(invalid);
        await dialog.getByRole('button', { name: '変える' }).click();
        await expect(field).toHaveAttribute('aria-invalid', 'true');
        await expect(dialog.locator('.field-hint[role="status"]')).toBeAttached();
        await expect(dialog.locator('.field-hint[role="status"]')).toBeEmpty();
        await expect(field).toHaveAccessibleDescription(
          '0〜100 の整数で入力してください。 それぞれ 0〜100 の整数で入力してください。',
        );
        await expect(field).toBeFocused();
      }
      expect(requests).toBe(0);
      await field.fill('1');
      await expect(field).toHaveAttribute('aria-invalid', 'false');
      await expect(dialog.getByRole('status').filter({ hasText: '11 GB' })).toBeVisible();
    });
    test('未契約の自分用の現在上限より下がることと、使用量超過・停止継続を知らせる', async ({ page }) => {
      await mockList(page, [
        organization({
          kind: 'personal',
          attachment_quota_bytes: 40 * GIB,
          attachment_used_bytes: 20 * GIB,
          suspended_at: '2026-11-14T00:00:00Z',
        }),
      ]);
      await page.goto('/operator');
      await page.getByRole('button', { name: '「あおば開発」の追加容量を変える' }).click();
      const dialog = page.getByRole('dialog', { name: '追加容量を変える' });
      await expect(dialog).toContainText(
        '現在の上限 40 GB は、パーソナルの標準容量と追加口数から決まる 1 GB に下がります。既存のファイルは残ります。',
      );
      await expect(dialog).toContainText('合計が下がるまで新しく添付できなくなります。');
      await expect(dialog).toContainText('追加容量を変えても停止したままです。');
      await dialog.getByRole('radio', { name: '年払い' }).check();
      await expect(dialog.getByRole('radio', { name: '年払い' })).toBeChecked();
    });
    test('個別契約の自分用の行には反応しない追加容量ボタンを出さない', async ({ page }) => {
      await mockList(page, [
        organization({
          kind: 'personal',
          contract: {
            plan: 'custom',
            billing_interval: 'monthly',
            extra_10gb_units: 0,
            extra_50gb_units: 0,
            custom_member_limit: 1,
            custom_attachment_quota_bytes: GIB,
          },
        }),
      ]);
      await page.goto('/operator');
      await expect(page.getByRole('button', { name: '「あおば開発」の追加容量を変える' })).toHaveCount(0);
    });
    test('標準値のない過去の個別契約は追加容量を隠し、プランの設定へ案内する', async ({ page }) => {
      await mockList(page, [
        organization({
          seats: { used: 60, limit: 80 },
          attachment_quota_bytes: 250 * GIB,
          contract: {
            plan: 'custom',
            billing_interval: 'yearly',
            extra_10gb_units: 0,
            extra_50gb_units: 1,
            custom_member_limit: null,
            custom_attachment_quota_bytes: null,
          },
        }),
      ]);
      await page.goto('/operator');
      const row = page.locator('.table tbody tr', { hasText: 'あおば開発' });
      await expect(row.getByRole('button', { name: '「あおば開発」の追加容量を変える' })).toHaveCount(0);
      await expect(row).toContainText(
        '追加容量を変えるには、先に「プランを変える」で個別の人数と標準の添付容量を設定してください。',
      );
      await row.getByRole('button', { name: '「あおば開発」のプランを変える' }).click();
      const dialog = page.getByRole('dialog', { name: 'プランを変える' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('radio', { name: /個別/ })).toBeChecked();
      await expect(dialog.getByRole('spinbutton', { name: '人数の上限' })).toHaveValue('80');
    });

    test('未契約のチーム用には先にプランを決める案内を出す', async ({ page }) => {
      await mockList(page, [organization({})]);
      await page.goto('/operator');
      await expect(page.getByText('追加容量を付けるには、先にプランを決めてください。')).toBeVisible();
      await expect(page.getByRole('button', { name: '「あおば開発」の追加容量を変える' })).toHaveCount(0);
    });
  });

  test('スモールとプロの契約をプラン名で表示する', async ({ page }) => {
    await mockList(
      page,
      (['small', 'pro'] as const).map((plan) =>
        organization({
          slug: plan,
          name: plan === 'small' ? 'こもれび工房' : 'あかね工房',
          contract: {
            plan,
            billing_interval: 'monthly',
            extra_10gb_units: 0,
            extra_50gb_units: 0,
            custom_member_limit: null,
            custom_attachment_quota_bytes: null,
          },
        }),
      ),
    );
    await page.goto('/operator');
    for (const [plan, name] of [
      ['small', 'スモール'],
      ['pro', 'プロ'],
    ]) {
      await expect(
        page
          .locator('.table tbody tr')
          .filter({ has: page.getByText(plan, { exact: true }) })
          .locator('.chip'),
      ).toHaveText(['チーム用', `プラン: ${name}・月払い`]);
    }
  });

  // 契約の変更（organization-plan-update）。サーバーの処理は test/operator-plan.test.ts
  test.describe('契約の変更', () => {
    const GIB = 1024 ** 3;
    const contract = (plan: 'small' | 'team' | 'business' | 'pro', billing_interval: 'monthly' | 'yearly') => ({
      custom_member_limit: null,
      custom_attachment_quota_bytes: null,
      plan,
      billing_interval,
      extra_10gb_units: 0,
      extra_50gb_units: 0,
    });

    test('個別の入力には有効範囲を示し、不正な値の間は上限を確認するための案内を残す', async ({ page }) => {
      await mockList(page, [organization({})]);
      await page.goto('/operator');
      await page.getByRole('button', { name: '「あおば開発」のプランを変える' }).click();
      const dialog = page.getByRole('dialog', { name: 'プランを変える' });
      await dialog.getByRole('radio', { name: /個別/ }).check();
      const members = dialog.getByRole('spinbutton', { name: '人数の上限' });
      const size = dialog.getByRole('spinbutton', { name: '標準の添付容量（GB）' });
      const preview = dialog.locator('.form-fields[aria-live="polite"]');
      await expect(preview).toHaveCount(1);
      await expect(preview).toHaveAttribute('aria-atomic', 'false');
      await expect(preview).toContainText('変えた後の上限は');
      await expect(preview.getByRole('spinbutton')).toHaveCount(0);
      await expect(members).toHaveAccessibleDescription('1〜10,000 人の整数で入力してください。');
      await expect(size).toHaveAccessibleDescription(
        '1〜102,400 GB の整数で入力してください。追加容量の口数は、この標準容量に足します。',
      );
      await members.fill('');
      await expect(preview).toContainText(
        '人数と標準の添付容量を範囲内の整数で入力すると、変更後の上限と超過の注意を確認できます。',
      );
      await expect(dialog).not.toContainText('変えた後の上限は');
      await dialog.getByRole('button', { name: '変える' }).click();
      await expect(members).toHaveAttribute('aria-invalid', 'true');
      await expect(members).toBeFocused();
    });

    test('基準値のない自分用の個別契約には、実行できないプラン変更を案内しない', async ({ page }) => {
      await mockList(page, [
        organization({
          kind: 'personal',
          contract: {
            plan: 'custom',
            billing_interval: 'yearly',
            extra_10gb_units: 0,
            extra_50gb_units: 0,
            custom_member_limit: null,
            custom_attachment_quota_bytes: null,
          },
        }),
      ]);
      await page.goto('/operator');
      const row = page.locator('.table tbody tr', { hasText: 'あおば開発' });
      await expect(row).toBeVisible();
      await expect(row.locator('.chip', { hasText: '個別・年払い' })).toBeVisible();
      await expect(row.getByRole('button', { name: /追加容量を変える|プランを変える/ })).toHaveCount(0);
      await expect(row).not.toContainText('先に「プランを変える」');
    });

    test('追加容量のあるビジネスから個別へ切り替えても、口数を標準容量へ二重に含めない', async ({ page }) => {
      await mockList(page, [
        organization({
          seats: { used: 28, limit: 30 },
          attachment_quota_bytes: 170 * GIB,
          contract: {
            ...contract('business', 'yearly'),
            extra_10gb_units: 2,
            extra_50gb_units: 1,
            custom_member_limit: 80,
            custom_attachment_quota_bytes: 200 * GIB,
          },
        }),
      ]);
      await page.goto('/operator');
      await page.getByRole('button', { name: '「あおば開発」のプランを変える' }).click();
      const dialog = page.getByRole('dialog', { name: 'プランを変える' });
      await dialog.getByRole('radio', { name: /個別/ }).check();
      await expect(dialog.getByRole('spinbutton', { name: '人数の上限' })).toHaveValue('30');
      await expect(dialog.getByRole('spinbutton', { name: '標準の添付容量（GB）' })).toHaveValue('100');
      await expect(dialog).toContainText('変えた後の上限は 30 人・170 GB です。');
    });

    test('個別の契約を80人・200GB・年払いで付け、追加50GBを足し、ビジネスへ下げる確認を出す', async ({ page }) => {
      const listed = [organization({ seats: { used: 60, limit: 80 }, attachment_quota_bytes: 200 * GIB })];
      await mockList(page, listed);
      const custom = {
        plan: 'custom' as const,
        billing_interval: 'yearly' as const,
        custom_member_limit: 80,
        custom_attachment_quota_bytes: 200 * GIB,
        extra_10gb_units: 0,
        extra_50gb_units: 0,
      };
      let planInput: unknown;
      let finishPlan: (() => void) | undefined;
      const planResponse = new Promise<void>((resolve) => {
        finishPlan = resolve;
      });
      await routeOperation(page, organizationPlanUpdate, async (call) => {
        planInput = call.input;
        await planResponse;
        listed[0] = organization({ ...listed[0], contract: custom });
        await call.fulfill({
          slug: 'aoba',
          contract: custom,
          member_limit: 80,
          attachment_quota_bytes: 200 * GIB,
          trial_ends_on: null,
        });
      });
      const collect = await watchViolations(page);
      await page.goto('/operator');
      await page.getByRole('button', { name: '「あおば開発」のプランを変える' }).click();
      const dialog = page.getByRole('dialog', { name: 'プランを変える' });
      await dialog.getByRole('radio', { name: /個別/ }).check();
      await dialog.getByRole('spinbutton', { name: '人数の上限' }).fill('0');
      await dialog.getByRole('spinbutton', { name: '標準の添付容量（GB）' }).fill('200.5');
      await dialog.getByRole('button', { name: '変える' }).click();
      await expect(dialog.getByRole('alert')).toHaveCount(2);
      expect(planInput).toBeUndefined();
      await dialog.getByRole('spinbutton', { name: '人数の上限' }).fill('80');
      await dialog.getByRole('spinbutton', { name: '標準の添付容量（GB）' }).fill('200');
      await dialog.getByRole('radio', { name: '年払い' }).check();
      await expect(dialog).toContainText('変えた後の上限は 80 人・200 GB です。');
      await dialog.getByRole('button', { name: '変える' }).click();
      try {
        await expect(dialog.getByRole('spinbutton', { name: '人数の上限' })).toHaveJSProperty('readOnly', true);
        await expect(dialog.getByRole('spinbutton', { name: '標準の添付容量（GB）' })).toHaveJSProperty(
          'readOnly',
          true,
        );
        await expect(dialog.getByRole('spinbutton', { name: '人数の上限' })).toHaveValue('80');
        await expect(dialog.getByRole('spinbutton', { name: '標準の添付容量（GB）' })).toHaveValue('200');
      } finally {
        finishPlan?.();
      }
      await expect(dialog).toBeHidden();
      expect(planInput).toEqual({
        slug: 'aoba',
        plan: 'custom',
        billing_interval: 'yearly',
        custom_member_limit: 80,
        custom_attachment_quota_bytes: 200 * GIB,
        expected: null,
      });
      const row = page.locator('.table tbody tr', { hasText: 'あおば開発' });
      await expect(row.locator('.chip', { hasText: '個別・年払い' })).toBeVisible();
      await expect(row).toContainText('標準 80 人・200 GB');
      let storageInput: unknown;
      await routeOperation(page, organizationStorageUpdate, async (call) => {
        storageInput = call.input;
        listed[0] = organization({
          ...listed[0],
          contract: { ...custom, extra_50gb_units: 1 },
          attachment_quota_bytes: 250 * GIB,
        });
        await call.fulfill({
          slug: 'aoba',
          contract: { ...custom, extra_50gb_units: 1 },
          member_limit: 80,
          attachment_quota_bytes: 250 * GIB,
          trial_ends_on: null,
        });
      });
      await row.getByRole('button', { name: '「あおば開発」の追加容量を変える' }).click();
      const storage = page.getByRole('dialog', { name: '追加容量を変える' });
      await storage.getByRole('spinbutton', { name: '＋50 GB の口数' }).fill('1');
      await expect(storage).toContainText('変えた後の添付ファイルと Wiki の上限は 250 GB です。');
      await storage.getByRole('button', { name: '変える' }).click();
      await expect(storage).toBeHidden();
      expect(storageInput).toMatchObject({ extra_50gb_units: 1, expected: custom });
      await expect(row).toContainText('250 GB');
      await row.getByRole('button', { name: '「あおば開発」のプランを変える' }).click();
      await expect(dialog.getByRole('radio', { name: /個別/ })).toBeChecked();
      await expect(dialog.getByRole('spinbutton', { name: '標準の添付容量（GB）' })).toHaveValue('200');
      await dialog.getByRole('radio', { name: /ビジネス/ }).check();
      await expect(dialog).toContainText('変えた後の上限は 30 人・150 GB です。');
      await expect(dialog).toContainText('今の人数（60 人）が、変えた後の上限（30 人）を超えます。');
      expect(await collect()).toEqual([]);
    });

    test('どの行にも契約の印を出し、契約のある行には上限の変更を置かず、自分用には契約の変更も置かない', async ({
      page,
    }) => {
      await mockList(page, [
        organization({}),
        organization({
          slug: 'kumo',
          name: 'くもラボ',
          seats: { used: 28, limit: 30 },
          attachment_quota_bytes: 100 * GIB,
          contract: contract('business', 'yearly'),
        }),
        organization({
          slug: 'solo',
          name: '自分用',
          kind: 'personal',
          self_created: true,
          seats: { used: 1, limit: 1 },
          attachment_quota_bytes: GIB,
        }),
      ]);
      const collect = await watchViolations(page);
      await page.goto('/operator');
      const rows = page.locator('.table tbody tr');
      const quotaOf = (name: string) => rows.filter({ hasText: name }).locator('td[data-label="添付・Wiki / 上限"]');
      await expect(quotaOf('あおば開発').locator('.chip')).toHaveText('プラン: 未契約');
      await expect(quotaOf('くもラボ').locator('.chip')).toHaveText('プラン: ビジネス・年払い');
      await expect(rows.nth(2).locator('td[data-label="添付・Wiki / 上限"] .chip')).toHaveText('プラン: パーソナル');
      // 読み上げの「プラン: 」は見せない
      await expect(quotaOf('くもラボ').locator('.chip .visually-hidden')).toHaveText('プラン:');

      await expect(quotaOf('あおば開発').getByRole('button')).toHaveText([
        '人数と容量の上限を変える',
        'プランを変える',
      ]);
      await expect(quotaOf('くもラボ').getByRole('button')).toHaveText(['追加容量を変える', 'プランを変える']);
      await expect(rows.nth(2).getByRole('button', { name: /プランを変える|人数と容量の上限を変える/ })).toHaveCount(0);
      expect(await collect()).toEqual([]);
    });

    for (const { plan, label, limit, quota } of [
      { plan: 'small', label: 'スモール', limit: 3, quota: 10 },
      { plan: 'business', label: 'ビジネス', limit: 30, quota: 100 },
    ] as const) {
      test(`お試し中の組織を${label}・年払いで保存すると一覧に契約と上限が出る`, async ({ page }) => {
        const listed = [
          organization({ self_created: true, trial_ends_on: '2026-12-01', seats: { used: 2, limit: 15 } }),
          organization({ slug: 'hibari', name: 'ひばり工房' }),
        ];
        await mockList(page, listed);
        let sent: unknown;
        await routeOperation(page, organizationPlanUpdate, async (call) => {
          sent = call.input;
          listed[0] = organization({
            self_created: true,
            seats: { used: 2, limit },
            attachment_quota_bytes: quota * GIB,
            contract: contract(plan, 'yearly'),
          });
          await call.fulfill({
            slug: 'aoba',
            contract: contract(plan, 'yearly'),
            member_limit: limit,
            attachment_quota_bytes: quota * GIB,
            trial_ends_on: null,
          });
        });
        const collect = await watchViolations(page);
        await page.goto('/operator');
        const button = page.getByRole('button', { name: '「あおば開発」のプランを変える' });
        await button.click();

        const dialog = page.getByRole('dialog', { name: 'プランを変える' });
        await expect(dialog).toBeVisible();
        // 取り消せる変更なので危険の色にしない
        await expect(page.locator('.dialog-sheet.is-danger:visible')).toHaveCount(0);
        await expect(dialog).toContainText(
          '「あおば開発」のプランを変えます。今は未契約で、人数 2 人（上限 15 人）、添付ファイルと Wiki の合計 5 GB（上限 30 GB）です。',
        );
        await expect(dialog).not.toContainText('{');
        await expect(dialog.getByRole('radio', { name: /チーム/ })).toBeChecked();
        await expect(dialog.getByRole('radio', { name: '月払い' })).toBeChecked();
        const plans = dialog.getByRole('radiogroup', { name: 'プラン' });
        await expect(plans.locator('.choice b')).toHaveText(['スモール', 'チーム', 'ビジネス', 'プロ', '個別']);
        await expect(plans.getByRole('radio', { name: /^スモール/ })).toHaveAccessibleName('スモール 3 人・10 GB');
        await expect(plans.getByRole('radio', { name: /^ビジネス/ })).toHaveAccessibleName('ビジネス 30 人・100 GB');
        await expect(plans.getByRole('radio', { name: /^プロ / })).toHaveAccessibleName('プロ 50 人・100 GB');
        await expect(dialog).toContainText('変えた後の上限は 15 人・30 GB です。');
        // お試しが終わることを添える
        await expect(dialog).toContainText('お試しはここで終わり、期限で止まらなくなります。');
        // 未契約なら、今と同じ契約は無いので、そのまま送れる
        const change = dialog.getByRole('button', { name: '変える' });
        await expect(change).toHaveAttribute('aria-disabled', 'false');

        await plans.getByRole('radio', { name: new RegExp(`^${label}`) }).check();
        await expect(dialog).toContainText(`変えた後の上限は ${limit} 人・${quota} GB です。`);
        await dialog.getByRole('radio', { name: '年払い' }).check();
        await change.click();
        await expect(dialog).toBeHidden();
        // 開いたときの契約（未契約は null）を expected に添える
        expect(sent).toEqual({ slug: 'aoba', plan, billing_interval: 'yearly', expected: null });
        await expect(page.getByRole('status').filter({ hasText: '「あおば開発」のプランを変えました' })).toBeVisible();
        const row = page.locator('.table tbody tr', { hasText: 'あおば開発' });
        await expect(row.locator('td[data-label="人数 / 上限"]')).toHaveText(`2 / ${limit}`);
        const capacity = row.locator('td[data-label="添付・Wiki / 上限"]');
        await expect(capacity).toContainText(`5 GB / ${quota} GB`);
        await expect(capacity.locator('.chip')).toHaveText(`プラン: ${label}・年払い`);
        // 契約のある行は、上限の変更を置かない
        await expect(row.getByRole('button', { name: '「あおば開発」の人数と容量の上限を変える' })).toHaveCount(0);
        // お試しの期限の印も消える
        await expect(row).not.toContainText('ごろに止まります');
        expect(await collect()).toEqual([]);
      });
    }

    for (const { plan, label, used, limit } of [
      { plan: 'business', label: 'ビジネス', used: 28, limit: 30 },
      { plan: 'business', label: 'ビジネス', used: 38, limit: 30 },
      { plan: 'pro', label: 'プロ', used: 38, limit: 50 },
    ] as const) {
      test(`利用${used}人の旧ビジネス契約を${label}で保存すると上限が${limit}人になる`, async ({ page }) => {
        const previous = contract('business', 'monthly');
        const listed = [
          organization({
            seats: { used, limit: 50 },
            attachment_quota_bytes: 100 * GIB,
            contract: previous,
          }),
        ];
        await mockList(page, listed);
        let sent: unknown;
        await routeOperation(page, organizationPlanUpdate, async (call) => {
          sent = call.input;
          const saved = contract(plan, 'monthly');
          listed[0] = organization({ ...listed[0], seats: { used, limit }, contract: saved });
          await call.fulfill({
            slug: 'aoba',
            contract: saved,
            member_limit: limit,
            attachment_quota_bytes: 100 * GIB,
            trial_ends_on: null,
          });
        });
        await page.goto('/operator');
        await page.getByRole('button', { name: '「あおば開発」のプランを変える' }).click();
        const dialog = page.getByRole('dialog', { name: 'プランを変える' });
        await expect(dialog.getByRole('radio', { name: /^ビジネス/ })).toBeChecked();
        const save = dialog.getByRole('button', { name: '変える' });
        await expect(save).toHaveAttribute('aria-disabled', 'false');
        await expect(dialog).toContainText('このプランを保存すると、今の上限（50 人・100 GB）より下がります。');
        if (used > 30) {
          await expect(dialog).toContainText(`今の人数（${used} 人）が、変えた後の上限（30 人）を超えます。`);
        }
        if (plan === 'pro') {
          await dialog.getByRole('radio', { name: /^プロ / }).check();
          await expect(dialog.locator('.callout.is-warn')).toHaveCount(0);
        }
        await expect(dialog).toContainText(`変えた後の上限は ${limit} 人・100 GB です。`);
        await save.click();
        await expect(dialog).toBeHidden();
        expect(sent).toEqual({ slug: 'aoba', plan, billing_interval: 'monthly', expected: previous });
        const row = page.locator('.table tbody tr', { hasText: 'あおば開発' });
        const seats = row.locator('td[data-label="人数 / 上限"]');
        await expect(seats).toContainText(`${used} / ${limit}`);
        await expect(seats.getByText('上限に達した')).toHaveCount(used >= limit ? 1 : 0);
        await expect(row.locator('td[data-label="添付・Wiki / 上限"] .chip')).toHaveText(`プラン: ${label}・月払い`);
      });
    }

    test('未契約なら今の人数上限を満たす最小の定額プランか個別で開く', async ({ page }) => {
      const cases = [
        [3, 'スモール'],
        [4, 'チーム'],
        [15, 'チーム'],
        [16, 'ビジネス'],
        [30, 'ビジネス'],
        [31, 'プロ'],
        [50, 'プロ'],
        [51, '個別'],
      ] as const;
      await mockList(
        page,
        cases.map(([limit]) => organization({ slug: `org-${limit}`, name: `工房${limit}`, seats: { used: 1, limit } })),
      );
      await page.goto('/operator');
      const dialog = page.getByRole('dialog', { name: 'プランを変える' });
      for (const [limit, label] of cases) {
        await page.getByRole('button', { name: `「工房${limit}」のプランを変える` }).click();
        await expect(dialog.getByRole('radio', { name: new RegExp(`^${label} `) })).toBeChecked();
        await expect(dialog.getByRole('radio', { name: '月払い' })).toBeChecked();
        await dialog.getByRole('button', { name: 'やめる' }).click();
        await expect(dialog).toBeHidden();
      }
    });

    test('今の契約を選んで開き、同じ契約では変えられない。チームに下げると、人数と容量が上限を超える注意を出す', async ({
      page,
    }) => {
      await mockList(page, [
        organization({
          seats: { used: 28, limit: 30 },
          attachment_quota_bytes: 100 * GIB,
          attachment_used_bytes: 42 * GIB,
          suspended_at: '2026-10-10T00:00:00.000Z',
          contract: contract('business', 'monthly'),
        }),
      ]);
      let sent: unknown;
      await routeOperation(page, organizationPlanUpdate, async (call) => {
        sent = call.input;
        await call.fail(409, 'conflict');
      });
      await page.goto('/operator');
      const button = page.getByRole('button', { name: '「あおば開発」のプランを変える' });
      await button.click();
      const dialog = page.getByRole('dialog', { name: 'プランを変える' });
      await expect(dialog).toContainText('今はビジネス・月払いで、人数 28 人（上限 30 人）');
      await expect(dialog.getByRole('radio', { name: /ビジネス/ })).toBeChecked();
      await expect(dialog.getByRole('radio', { name: '月払い' })).toBeChecked();
      // 今の契約のままでは、停止したままの注記もお試しの注記も出さない（契約を変えるときだけ添える）
      await expect(dialog).not.toContainText('契約しても停止したままです');
      await expect(dialog).not.toContainText('お試しはここで終わり');

      const change = dialog.getByRole('button', { name: '変える' });
      await expect(change).toHaveAttribute('aria-disabled', 'true');
      await expect(change).toHaveAccessibleDescription('今の契約です。別のプランか支払いの周期を選ぶと変えられます。');
      await change.click({ force: true });
      expect(sent).toBeUndefined();
      await expect(dialog.locator('.callout.is-warn')).toHaveCount(0);

      await dialog.getByRole('radio', { name: /チーム/ }).check();
      await expect(change).toHaveAttribute('aria-disabled', 'false');
      // 契約を変えるときは、停止中なら停止したままであることを添える。お試しの注意は出さない
      await expect(dialog).toContainText('停止中の組織は、契約しても停止したままです。');
      await expect(dialog).not.toContainText('お試しはここで終わり');
      await expect(dialog.locator('.callout.is-warn')).toHaveText([
        /今の人数（28 人）が、変えた後の上限（15 人）を超えます。/,
        /選んだ上限は今の合計より小さい/,
      ]);

      // 開いた後に別の運用者が変えていた（409）ときは、閉じて状態が変わっていたと知らせる
      await change.click();
      await expect(dialog).toBeHidden();
      expect(sent).toEqual({
        slug: 'aoba',
        plan: 'team',
        billing_interval: 'monthly',
        expected: contract('business', 'monthly'),
      });
      await expect(
        page.getByRole('status').filter({ hasText: '「あおば開発」の状態が変わっていました' }),
      ).toBeVisible();
    });

    test('消す予定日を過ぎた解約の行には置かず、開いた後に過ぎた（409 の purge_due）ら閉じて理由を出し、行の注記へ移る', async ({
      page,
    }) => {
      const listed = [
        organization({ suspended_at: '2026-10-01T00:00:00.000Z', purge_on: '2026-10-31' }),
        organization({
          slug: 'kiri',
          name: 'きり製作所',
          suspended_at: '2026-09-10T00:00:00.000Z',
          purge_on: '2026-10-10',
          purge_due: true,
        }),
      ];
      await mockList(page, listed);
      await routeOperation(page, organizationPlanUpdate, async (call) => {
        listed[0] = organization({
          suspended_at: '2026-10-01T00:00:00.000Z',
          purge_on: '2026-10-31',
          purge_due: true,
        });
        await call.fail(409, 'purge_due');
      });
      await page.goto('/operator');
      const kiri = page.locator('.table tbody tr', { hasText: 'きり製作所' });
      await expect(kiri.getByRole('button', { name: '「きり製作所」のプランを変える' })).toHaveCount(0);
      // 契約の印は出す
      await expect(kiri.locator('td[data-label="添付・Wiki / 上限"] .chip')).toHaveText('プラン: 未契約');

      await page.getByRole('button', { name: '「あおば開発」のプランを変える' }).click();
      const dialog = page.getByRole('dialog', { name: 'プランを変える' });
      await dialog.getByRole('button', { name: '変える' }).click();
      await expect(dialog).toBeHidden();
      await expect(
        page.getByRole('status').filter({ hasText: '「あおば開発」は消す予定日を過ぎたので、プランを変えられません' }),
      ).toBeVisible();
      const aoba = page.locator('.table tbody tr', { hasText: 'あおば開発' });
      await expect(aoba.getByRole('button', { name: '「あおば開発」のプランを変える' })).toHaveCount(0);
      await expect(aoba.locator('td.is-actions .props-note')).toBeFocused();
    });

    for (const width of [390, 320]) {
      test(`${width}px の幅でも、縦に並ぶ文字のボタンの押せる範囲が重ならず、注意の出たダイアログが4テーマで読めてはみ出さない`, async ({
        page,
      }) => {
        const long = '区切りのない長い名前の組織'.repeat(4);
        await mockList(page, [
          organization({
            name: long,
            seats: { used: 60, limit: 120 },
            attachment_quota_bytes: 500 * GIB,
            attachment_used_bytes: 300 * GIB,
            trial_ends_on: '2026-12-01',
            suspended_at: '2026-10-10T00:00:00.000Z',
          }),
        ]);
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/operator');
        const cell = page.locator('.table tbody tr').first().locator('td[data-label="添付・Wiki / 上限"]');
        // 描画を待ってから2つのボタンを取る
        await expect(cell.getByRole('button')).toHaveCount(2);
        const [quota, plan] = await cell.getByRole('button').all();
        const quotaBox = (await quota!.boundingBox())!;
        const planBox = (await plan!.boundingBox())!;
        // 見た目ごと 44px の高さで、上下に重ならない
        expect(quotaBox.height).toBeGreaterThanOrEqual(44);
        expect(planBox.height).toBeGreaterThanOrEqual(44);
        expect(quotaBox.y + quotaBox.height).toBeLessThanOrEqual(planBox.y + 0.5);
        expect(await findOverflowViolations(page)).toEqual([]);

        await plan!.click();
        const dialog = page.getByRole('dialog', { name: 'プランを変える' });
        // 今の上限を引き継ぐ個別で開き、プロを選ぶと上限低下の注意を出す
        await expect(dialog.getByRole('radio', { name: /^個別/ })).toBeChecked();
        await expect(dialog.getByRole('spinbutton', { name: '人数の上限' })).toHaveValue('120');
        await expect(dialog.getByRole('spinbutton', { name: '標準の添付容量（GB）' })).toHaveValue('500');
        await dialog.getByRole('radio', { name: /^プロ / }).check();
        await expect(dialog).toContainText('変えた後の上限は 50 人・100 GB です。');
        await expect(dialog.locator('.callout.is-warn')).toHaveText([
          // 数と単位の間は改行しない空白なので、\s で受ける
          /今の上限（120\s人・500\sGB）より下がります。/,
          /今の人数（60 人）が、変えた後の上限（50 人）を超えます。/,
          /選んだ上限は今の合計より小さい/,
        ]);
        await expect(dialog).toContainText('お試しはここで終わり');
        await expect(dialog).toContainText('契約しても停止したままです');
        expect(await findOverflowViolations(page)).toEqual([]);
        await expectNoA11yViolationsInThemes(page, 'operator-reassign', []);
      });
    }

    test('通信や 5xx の失敗は、ダイアログを開いたまま中に理由を出す', async ({ page }) => {
      await mockList(page, [organization({})]);
      await failOperation(page, organizationPlanUpdate, 500, 'internal');
      await page.goto('/operator');
      await page.getByRole('button', { name: '「あおば開発」のプランを変える' }).click();
      const dialog = page.getByRole('dialog', { name: 'プランを変える' });
      await dialog.getByRole('button', { name: '変える' }).click();
      await expect(dialog.getByRole('alert')).toHaveText(
        'プランを変えられませんでした。変わっていることもあるので、閉じた後の一覧で確かめてからもう一度試してください。',
      );
      await expect(dialog).toBeVisible();
    });
  });

  // 管理者の指名し直し（organization-admin-reassign）。サーバーの処理は test/operator-admin-reassign.test.ts
  test.describe('管理者の指名し直し', () => {
    async function openReassign(page: Page, name: string) {
      await page.getByRole('button', { name: `「${name}」の管理者を指名` }).click();
      await expect(page.getByRole('dialog', { name: '管理者を指名し直す' })).toBeVisible();
      // 指名した後は、同じダイアログの見出しが「指名しました」に替わる（開いているダイアログは1つ）
      return page.getByRole('dialog');
    }

    test('GitHub のユーザー名を確かめてから指名すると、組織の URL と伝えることが出て、閉じると一覧の管理者の状態が変わる', async ({
      page,
    }) => {
      const listed = [organization({}), organization({ slug: 'hibari', name: 'ひばり工房', admin_status: 'none' })];
      await mockList(page, listed);
      await mockGithubUser(page, TOKYO_USER);
      let sent: unknown;
      await routeOperation(page, organizationAdminReassign, async (call) => {
        sent = call.input;
        listed[1] = organization({ slug: 'hibari', name: 'ひばり工房', admin_status: 'pending' });
        await call.fulfill({ slug: 'hibari', admin_login_name: 'alice-dev', invite: null });
      });
      const collect = await watchViolations(page);
      await page.goto('/operator');
      const row = page.locator('.table tbody tr', { hasText: 'ひばり工房' });
      const trigger = row.getByRole('button', { name: '「ひばり工房」の管理者を指名' });
      const dialog = await openReassign(page, 'ひばり工房');
      // 文は開いたときの管理者の状態で変える
      await expect(dialog).toContainText('「ひばり工房」には今管理者がいません');
      await expect(dialog).toContainText('まだログインしていない前の指名は取り消されます');
      await expect(dialog).toContainText('運用者の操作として残ります');
      await expect(dialog).not.toContainText('{');
      // 確かめるまで指名できない
      const submit = dialog.getByRole('button', { name: '指名する', exact: true });
      await expect(submit).toBeDisabled();
      await dialog.getByLabel('GitHub のユーザー名').fill('alice');
      await dialog.getByRole('button', { name: '確かめる' }).click();
      await expect(dialog.getByText('この人を管理者にします')).toBeVisible();
      await expect(dialog.locator('.choice b.mono')).toHaveText('alice-dev');
      await submit.click();

      await expect(dialog.getByRole('heading', { name: '管理者を指名しました' })).toBeVisible();
      await expect(dialog.getByRole('status')).toHaveText('指名しました');
      await expect(dialog.locator('p[tabindex="-1"]')).toBeFocused();
      await expect(dialog.getByLabel('組織の URL')).toHaveValue(/\/hibari\/$/);
      await expect(dialog.getByText('GitHub の alice-dev でログインするよう伝えてください。')).toBeVisible();
      expect(sent).toEqual({
        slug: 'hibari',
        admin: { provider: 'github', username: 'alice', login_subject: '5550010' },
      });
      expect(await collect()).toEqual([]);

      await dialog.locator('.dialog-foot').getByRole('button', { name: '閉じる' }).click();
      await expect(dialog).toBeHidden();
      await expect(row.locator('.chip.is-warn')).toHaveText('管理者は指名済み、ログイン待ち');
      await expect(row.locator('.chip.is-danger')).toHaveCount(0);
      await expectFocusReturned(page, trigger);
    });

    test('Google のメールアドレスで指名すると、招待の URL と期限が出てコピーでき、閉じると二度と出ず、一覧の状態が変わる', async ({
      page,
      context,
    }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const listed = [
        organization({
          slug: 'kamome',
          name: 'かもめ社',
          admin_status: 'expired',
          suspended_at: '2026-10-10T00:00:00.000Z',
        }),
      ];
      await mockList(page, listed);
      const inviteUrl = `http://localhost:8787/invite#${'Zx8tY2vLr9aKpE4wQc8hN3bYd6fGs1uJ0oTiRl5eWmB'}`;
      let sent: unknown;
      await routeOperation(page, organizationAdminReassign, async (call) => {
        sent = call.input;
        listed[0] = { ...listed[0]!, admin_status: 'pending' };
        await call.fulfill({
          slug: 'kamome',
          admin_login_name: 'nagi.kurose@example.com',
          invite: { url: inviteUrl, expires_at: '2026-11-09T00:00:00.000Z' },
        });
      });
      const collect = await watchViolations(page);
      await page.goto('/operator');
      const row = page.locator('.table tbody tr', { hasText: 'かもめ社' });
      // 停止中の組織にも指名できる
      const dialog = await openReassign(page, 'かもめ社');
      await expect(dialog).toContainText('「かもめ社」の管理者の招待の URL は、期限が切れています');
      await dialog.getByRole('radio', { name: 'Google' }).check();
      await expect(dialog.getByRole('button', { name: '確かめる' })).toHaveCount(0);
      const submit = dialog.getByRole('button', { name: '指名する', exact: true });
      await expect(submit).toBeDisabled();
      await dialog.getByLabel('Google のメールアドレス').fill(' Nagi.Kurose@Example.com ');
      await submit.click();

      await expect(dialog.getByRole('heading', { name: '管理者を指名しました' })).toBeVisible();
      await expect(dialog.getByLabel('招待の URL')).toHaveValue(inviteUrl);
      await expect(dialog.locator('b.mono.wrap-anywhere')).toHaveText('nagi.kurose@example.com');
      await expect(dialog.getByText('期限は14日（2026/11/09 09:00 まで）')).toBeVisible();
      await expect(dialog.getByText('この画面を閉じると二度と出せません')).toBeVisible();
      await dialog.getByRole('button', { name: 'コピー' }).click();
      await expect(page.getByRole('status').filter({ hasText: '招待の URL をコピーしました' })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(inviteUrl);
      expect(sent).toEqual({ slug: 'kamome', admin: { provider: 'google', email: 'Nagi.Kurose@Example.com' } });
      expect(await collect()).toEqual([]);

      await dialog.locator('.dialog-foot').getByRole('button', { name: '閉じる' }).click();
      await expect(dialog).toBeHidden();
      await expect(row.locator('.chip', { hasText: '管理者' })).toHaveText('管理者は指名済み、ログイン待ち');
      // 開き直しても、招待の URL は二度と出ない。文は今の状態（ログイン待ち）に変わる
      const again = await openReassign(page, 'かもめ社');
      await expect(again).toContainText('「かもめ社」の管理者は指名済みで、まだログインしていません');
      await expect(again.getByLabel('招待の URL')).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText('Zx8tY2vLr9aKpE4wQc8hN3bYd6fGs1uJ0oTiRl5eWmB');
    });

    test('やめると何も送らず、一覧も読み直さない。ログインした管理者がいる組織では、今の管理者が外れないことを添える', async ({
      page,
    }) => {
      let lists = 0;
      await routeOperation(page, listOrganizations, (call) => {
        lists++;
        return call.fulfill({ organizations: [organization({})] });
      });
      let sent = false;
      await routeOperation(page, organizationAdminReassign, (call) => {
        sent = true;
        return call.abort();
      });
      await page.goto('/operator');
      await expect(page.locator('.table tbody tr')).toHaveCount(1);
      const before = lists;
      const dialog = await openReassign(page, 'あおば開発');
      await expect(dialog).toContainText('「あおば開発」には、ログインした管理者がいます');
      await expect(dialog).toContainText('今の管理者は外れません');
      await dialog.getByRole('button', { name: 'やめる' }).click();
      await expect(dialog).toBeHidden();
      expect(sent).toBe(false);
      expect(lists).toBe(before);
    });

    test('失敗は理由ごとの文言で出す（409、404、503、入力の誤り、届かない）。書かれたか分からない失敗の後は一覧を読み直す', async ({
      page,
    }) => {
      let lists = 0;
      await routeOperation(page, listOrganizations, (call) => {
        lists++;
        return call.fulfill({ organizations: [organization({ admin_status: 'none' })] });
      });
      await mockGithubUser(page, TOKYO_USER);
      // 'abort' は通信の切れ、'unreadable' は 2xx でも本文が JSON でない応答
      type Reply = Failure | 'abort' | 'unreadable';
      let reply: Reply = 'abort';
      await routeOperation(page, organizationAdminReassign, (call) => {
        if (reply === 'abort') return call.abort();
        if (reply === 'unreadable') return call.route.fulfill({ status: 200, body: '{"slug":' });
        return call.fail(...reply);
      });
      await page.goto('/operator');
      const dialog = await openReassign(page, 'あおば開発');
      await dialog.getByLabel('GitHub のユーザー名').fill('alice');
      await dialog.getByRole('button', { name: '確かめる' }).click();
      const submit = dialog.getByRole('button', { name: '指名する', exact: true });
      await expect(submit).toBeEnabled();

      const cases: [Reply, string, boolean][] = [
        [[409, 'conflict'], '指名している間に、この組織の人の状態が変わりました', true],
        [[404, 'not_found'], 'この組織が見つかりません', false],
        [[503, 'unavailable'], 'GitHub に届きませんでした', false],
        // 書く前に断られた 4xx（回数の上限など）は、何も書かれていないと伝え、読み直さない
        [[429, 'rate_limited'], '何も書かれていません', false],
        [[500, 'internal'], '指名し直せたか分かりません', true],
        // 2xx でも本文が読めない応答は、書かれたか分からない
        ['unreadable', '指名し直せたか分かりません', true],
        ['abort', '指名し直せたか分かりません', true],
      ];
      for (const [next, text, reloads] of cases) {
        reply = next;
        const before = lists;
        await submit.click();
        const alert = dialog.locator('.callout.is-danger[role="alert"]');
        await expect(alert).toContainText(text);
        // 欄に紐づかない失敗は、誤りを出した枠にフォーカスを移す
        await expect(alert).toBeFocused();
        if (reloads) await expect.poll(() => lists).toBeGreaterThan(before);
        else expect(lists).toBe(before);
        await expect(dialog).toBeVisible();
      }

      // ユーザー名の持ち主が変わった（入力の誤り）は、ユーザー名の欄の下で知らせ、確かめ直すまで指名できない
      reply = invalidInput('admin.login_subject', 'github_user_changed');
      await submit.click();
      await expect(dialog.getByRole('alert')).toContainText('ユーザー名の持ち主が変わりました');
      await expect(dialog.getByLabel('GitHub のユーザー名')).toBeFocused();
      await expect(submit).toBeDisabled();

      // メールアドレスの形が合わないは、メールアドレスの欄の下で知らせる
      await dialog.getByRole('radio', { name: 'Google' }).check();
      await dialog.getByLabel('Google のメールアドレス').fill('mio@');
      reply = invalidInput('admin.email', 'email_invalid');
      await submit.click();
      await expect(dialog.getByRole('alert')).toContainText('メールアドレスの形に合いません');
      await expect(dialog.getByLabel('Google のメールアドレス')).toBeFocused();
    });

    test('指名を送っている間は、入力欄と手段が読み取り専用になり、閉じる操作と「指名する」を無視し、1回しか送らない', async ({
      page,
    }) => {
      await mockList(page, [organization({ admin_status: 'none' })]);
      let requests = 0;
      const gate = deferred<void>();
      await routeOperation(page, organizationAdminReassign, async (call) => {
        requests++;
        await gate.promise;
        await call.fulfill({
          slug: 'aoba',
          admin_login_name: 'mio.hoshino@example.com',
          invite: { url: 'http://localhost:8787/invite#x', expires_at: '2026-11-09T00:00:00.000Z' },
        });
      });
      await page.goto('/operator');
      const dialog = await openReassign(page, 'あおば開発');
      await dialog.getByRole('radio', { name: 'Google' }).check();
      await dialog.getByLabel('Google のメールアドレス').fill('mio.hoshino@example.com');
      await dialog.getByRole('button', { name: '指名する', exact: true }).click();

      const sending = dialog.getByRole('button', { name: '指名しています' });
      await expect(sending).toHaveAttribute('aria-disabled', 'true');
      await expect(dialog.getByRole('status')).toHaveText('指名しています');
      await expect(dialog.getByLabel('Google のメールアドレス')).toHaveAttribute('readonly', '');
      await expect(dialog.getByRole('radio', { name: 'GitHub' })).toBeDisabled();
      await sending.click({ force: true });
      await page.keyboard.press('Escape');
      await dialog.getByRole('button', { name: 'やめる' }).click({ force: true });
      await expect(dialog).toBeVisible();

      await settleAfterResponse(page, 'organization-admin-reassign', () => gate.release());
      await expect(dialog.getByRole('heading', { name: '管理者を指名しました' })).toBeVisible();
      expect(requests).toBe(1);
    });

    test('自分を指名したという応答はユーザー名の欄の下で知らせ、見つからない（404）の後は閉じると一覧を読み直す', async ({
      page,
    }) => {
      let lists = 0;
      await routeOperation(page, listOrganizations, (call) => {
        lists++;
        return call.fulfill({ organizations: [organization({ admin_status: 'none' })] });
      });
      await mockGithubUser(page, TOKYO_USER);
      let reply: Failure = invalidInput('admin.username', 'nominee_is_operator');
      await routeOperation(page, organizationAdminReassign, (call) => call.fail(...reply));
      await page.goto('/operator');
      const dialog = await openReassign(page, 'あおば開発');
      await dialog.getByLabel('GitHub のユーザー名').fill('alice');
      await dialog.getByRole('button', { name: '確かめる' }).click();
      const submit = dialog.getByRole('button', { name: '指名する', exact: true });
      await submit.click();
      await expect(dialog.getByRole('alert')).toContainText('この GitHub のユーザーは、あなた（運用者）のログインです');
      await expect(dialog.getByLabel('GitHub のユーザー名')).toBeFocused();
      // 確かめ直すまで指名できない
      await expect(submit).toBeDisabled();

      reply = [404, 'not_found'];
      await dialog.getByRole('button', { name: '確かめる' }).click();
      await submit.click();
      await expect(dialog.locator('.callout.is-danger[role="alert"]')).toContainText('この組織が見つかりません');
      const before = lists;
      await dialog.getByRole('button', { name: 'やめる' }).click();
      await expect(dialog).toBeHidden();
      await expect.poll(() => lists).toBeGreaterThan(before);
    });

    test('ログインが切れていたら、ログインの画面に移る', async ({ page }) => {
      await mockList(page, [organization({ admin_status: 'none' })]);
      await failOperation(page, organizationAdminReassign, 401, 'unauthenticated');
      await page.goto('/operator');
      const dialog = await openReassign(page, 'あおば開発');
      await dialog.getByRole('radio', { name: 'Google' }).check();
      await dialog.getByLabel('Google のメールアドレス').fill('mio.hoshino@example.com');
      await dialog.getByRole('button', { name: '指名する', exact: true }).click();
      await expect(page).toHaveURL(/\/login\?return_to=%2Foperator/);
    });

    test('390px の幅でも、指名し直しのダイアログは横にはみ出さず、確かめるボタンは入力欄の横に残る', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await mockList(page, [organization({ name: 'とても長い名前の組織'.repeat(6), admin_status: 'expired' })]);
      await page.goto('/operator');
      await page.getByRole('button', { name: /の管理者を指名/ }).click();
      const dialog = page.getByRole('dialog', { name: '管理者を指名し直す' });
      await expect(dialog).toBeVisible();
      const lead = dialog.locator('p.wrap-anywhere');
      expect(await lead.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      const input = (await dialog.getByLabel('GitHub のユーザー名').boundingBox())!;
      const button = (await dialog.getByRole('button', { name: '確かめる' }).boundingBox())!;
      const center = button.y + button.height / 2;
      expect(center).toBeGreaterThanOrEqual(input.y);
      expect(center).toBeLessThanOrEqual(input.y + input.height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const sheet = (await dialog.locator('.dialog-sheet').boundingBox())!;
      expect(sheet.x).toBeGreaterThanOrEqual(0);
      expect(sheet.x + sheet.width).toBeLessThanOrEqual(390);
    });
  });
});

test('運用者でない人が /operator を開くと、ダッシュボードに戻り組織を選べる', async ({ page, context, baseURL }) => {
  // 組織の作成・招待テストが使うmemberと分け、所属がくもラボだけの会員で確認する。
  await signIn(context, baseURL, 'lookMember');
  await page.goto('/operator');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'ダッシュボード' })).toBeVisible();
  await page
    .getByRole('region', { name: '組織', exact: true })
    .getByRole('link', { name: /くもラボ/ })
    .click();
  await expect(page).toHaveURL(/\/kumo$/);
});

test('運用者でない人は、運用者の操作を呼ぶと 403', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  for (const name of [
    'list-organizations',
    'resolve-github-user',
    'create-organization',
    'organization-suspend',
    'organization-suspension-update',
    'organization-resume',
    'organization-quota-update',
  ]) {
    const res = await page.request.post(`/api/${name}`, {
      headers: { Origin: baseURL ?? '', 'Content-Type': 'application/json' },
      data: {},
    });
    expect(res.status(), name).toBe(403);
  }
});

test('ログインしていない人が /operator を開くと、ログインの画面に移る', async ({ page }) => {
  await page.goto('/operator');
  await expect(page).toHaveURL(/\/login\?return_to=%2Foperator/);
});
