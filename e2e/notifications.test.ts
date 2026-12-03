// #740 の画面内通知。応答を差し替えて表示と失敗時の操作を確かめ、実 API の保存・分離は Workers のテストで確かめる。
import {
  notificationList,
  notificationRead,
  notificationReadAll,
  notificationUnreadCount,
} from '../src/shared/operations/notification.ts';
import type { OutputOf } from '../src/shared/operations/define.ts';
import { expect, test } from './fixtures.ts';
import { expectNoA11yViolationsInThemes, signIn } from './helpers.ts';
import { routeOperation } from './operations.ts';

const warning = {
  id: '019a0000-0000-7000-8000-000000007401',
  kind: 'attachment_quota_warning',
  payload: { used_bytes: 81, quota_bytes: 100 },
  read_at: null,
  created_at: '2026-11-10T00:00:00.000Z',
} satisfies OutputOf<typeof notificationList>['notifications'][number];

test('組織の画面の表示を待たせず、上の帯の未読件数が既読の保存後に消える', async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(context, baseURL, 'admin');
  const pending = Promise.withResolvers<void>();
  await routeOperation(page, notificationUnreadCount, { slug: 'aoba' }, async (call) => {
    await pending.promise;
    await call.fulfill({ unread_count: 1 });
  });
  await routeOperation(page, notificationList, { slug: 'aoba' }, (call) =>
    call.fulfill({ notifications: [warning], next: null, unread_count: 1 }),
  );
  await routeOperation(page, notificationRead, { slug: 'aoba' }, (call) =>
    call.fulfill({ id: warning.id, read_at: warning.created_at, unread_count: 0 }),
  );
  await page.goto('/aoba');
  const bell = page.locator('.topbar .shell-notifications');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(bell).toHaveAccessibleName('通知');
  pending.resolve();
  await expect(bell.locator('.pill-count')).toHaveText('1');
  await expect(bell).toHaveAccessibleName('通知（未読 1 件）');
  await bell.click();
  await expect(page).toHaveURL(/\/aoba\/notifications$/);
  await page.getByRole('button', { name: '既読にする', exact: true }).click();
  await expect(bell).toHaveAccessibleName('通知（未読 0 件）');
  await expect(bell.locator('.pill-count')).toHaveCount(0);
});

test.describe('広いタッチ画面', () => {
  test.use({ hasTouch: true, viewport: { width: 1024, height: 800 } });
  test('上の帯のベルは44ピクセル四方以上で押せる', async ({ page, context, baseURL }) => {
    await signIn(context, baseURL, 'admin');
    await page.goto('/aoba');
    const bell = page.locator('.topbar .shell-notifications');
    await expect(bell).toBeVisible();
    const box = await bell.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  });
});

test('通知の容量警告から管理へ移れ、既読にすると未読だけの一覧から外れる', async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(context, baseURL, 'admin');
  let read = false;
  await routeOperation(page, notificationUnreadCount, { slug: 'aoba' }, (call) => call.fulfill({ unread_count: 1 }));
  await routeOperation(page, notificationList, { slug: 'aoba' }, async (call) => {
    const rows = call.input.unread_only && read ? [] : [{ ...warning, read_at: read ? warning.created_at : null }];
    await call.fulfill({ notifications: rows, next: null, unread_count: read ? 0 : 1 });
  });
  await routeOperation(page, notificationRead, { slug: 'aoba' }, async (call) => {
    expect(call.input.id).toBe(warning.id);
    read = true;
    await call.fulfill({ id: warning.id, read_at: warning.created_at, unread_count: 0 });
  });
  await page.goto('/aoba');
  const today = page.getByRole('heading', { name: '今日やること', level: 1 });
  await expect(today).toBeVisible();
  expect(
    await today.evaluate(async (heading) => {
      await document.fonts.ready;
      return heading.getBoundingClientRect().height <= parseFloat(getComputedStyle(heading).lineHeight) + 1;
    }),
  ).toBe(true);
  const bell = page.locator('.mobile-page-tools .shell-notifications');
  await expect(bell.locator('.pill-count')).toHaveText('1');
  await bell.click();
  await expect(page.getByRole('heading', { name: '通知', level: 1 })).toBeVisible();
  await expect(page.locator('.feed')).toContainText('上限の80%を超えました');
  await expect(bell.locator('.pill-count')).toHaveText('1');
  await expect(page.getByRole('link', { name: '組織の管理を開く' })).toHaveAttribute('href', '/aoba/admin');
  for (const control of [
    page.getByRole('link', { name: '組織の管理を開く' }),
    page.getByRole('button', { name: '既読にする', exact: true }),
  ]) {
    const box = await control.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole('radio', { name: '未読だけ' }).check();
  await page.getByRole('button', { name: '既読にする', exact: true }).click();
  await expect(page.getByText('未読の通知はありません', { exact: true })).toBeVisible();
  await expect(bell.locator('.pill-count')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '通知', level: 1 })).toBeFocused();
  await page.getByRole('radio', { name: 'すべて', exact: true }).check();
  await expect(page.locator('.feed')).toContainText('上限の80%を超えました');
  await expect(page.getByRole('button', { name: '既読にする', exact: true })).toHaveCount(0);
  await expectNoA11yViolationsInThemes(page, 'notifications');
});

test('初回と絞り込み切替の読み込み中には、画面にも状態を表示する', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
  let finish!: () => void;
  let pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await routeOperation(page, notificationList, { slug: 'aoba' }, async (call) => {
    await pending;
    await call.fulfill({ notifications: [warning], next: null, unread_count: 1 });
  });
  await page.goto('/aoba/notifications');
  await expect(page.locator('.empty')).toContainText('読み込んでいます');
  finish();
  await expect(page.locator('.feed li')).toHaveCount(1);
  pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.getByRole('radio', { name: '未読だけ' }).check();
  await expect(page.locator('.empty')).toContainText('読み込んでいます');
  finish();
  await expect(page.locator('.feed li')).toHaveCount(1);
});

test('未読だけで表示中を既読にしてから、残りをすべて既読にする', async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(context, baseURL, 'admin');
  await routeOperation(page, notificationUnreadCount, { slug: 'aoba' }, (call) => call.fulfill({ unread_count: 2 }));
  await routeOperation(page, notificationList, { slug: 'aoba' }, (call) =>
    call.input.before
      ? call.fail(500, 'internal')
      : call.fulfill({
          notifications: [warning],
          next: { id: warning.id, created_at: warning.created_at },
          unread_count: 2,
        }),
  );
  await routeOperation(page, notificationRead, { slug: 'aoba' }, (call) =>
    call.fulfill({ id: warning.id, read_at: warning.created_at, unread_count: 1 }),
  );
  let attempted = false;
  await routeOperation(page, notificationReadAll, { slug: 'aoba' }, async (call) => {
    if (!attempted) {
      attempted = true;
      await call.fail(500, 'internal');
      return;
    }
    await call.fulfill({ read_at: warning.created_at, unread_count: 0 });
  });

  await page.goto('/aoba/notifications');
  await page.getByRole('radio', { name: '未読だけ' }).check();
  await page.getByRole('button', { name: '既読にする', exact: true }).click();
  const empty = page.getByText('未読の通知はありません', { exact: true });
  await expect(empty).toHaveCount(0);
  await expect(page.getByText('表示中の通知はすべて既読です。続きの通知があります。', { exact: true })).toBeVisible();
  await expect(page.getByText('すべての通知を既読にしました。', { exact: true })).toHaveCount(0);

  const more = page.getByRole('button', { name: '続きを読む', exact: true });
  await more.click();
  const loadError = page.getByText('通知を読み込めませんでした。もう一度試してください。', { exact: true });
  await expect(loadError).toBeVisible();
  const readAll = page.getByRole('button', { name: 'すべて既読にする', exact: true });
  const bell = page.locator('.topbar .shell-notifications');
  await readAll.click();
  await expect(page.getByText('既読にできませんでした。もう一度試してください。', { exact: true })).toBeVisible();
  await expect(bell).toHaveAccessibleName('通知（未読 1 件）');
  await expect(more).toBeVisible();
  await readAll.click();

  await expect(empty).toBeVisible();
  await expect(bell).toHaveAccessibleName('通知（未読 0 件）');
  await expect(readAll).toHaveCount(0);
  await expect(more).toHaveCount(0);
  await expect(loadError).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '通知', level: 1 })).toBeFocused();
  await expect(page.getByText('すべての通知を既読にしました。', { exact: true })).toHaveRole('status');
});

test('既読を保存している間に別の操作へフォーカスを移したら、保存の成功で奪い返さない', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'admin');
  let finishRead!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishRead = resolve;
  });
  await routeOperation(page, notificationList, { slug: 'aoba' }, (call) =>
    call.fulfill({ notifications: [warning], next: null, unread_count: 1 }),
  );
  await routeOperation(page, notificationRead, { slug: 'aoba' }, async (call) => {
    await pending;
    await call.fulfill({ id: warning.id, read_at: warning.created_at, unread_count: 0 });
  });
  await page.goto('/aoba/notifications');
  await page.getByRole('button', { name: '既読にする', exact: true }).click();
  const filter = page.getByRole('radio', { name: 'すべて', exact: true });
  await filter.focus();
  finishRead();
  await expect(page.getByRole('button', { name: '既読にする', exact: true })).toHaveCount(0);
  await expect(filter).toBeFocused();
});

test('既読の保存中にも絞り込め、完了後に一覧と未読件数を更新する', async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(context, baseURL, 'admin');
  const pending = Promise.withResolvers<void>();
  const sent = Promise.withResolvers<void>();
  const filtered = Promise.withResolvers<void>();
  let read = false;
  await routeOperation(page, notificationUnreadCount, { slug: 'aoba' }, (call) => call.fulfill({ unread_count: 1 }));
  await routeOperation(page, notificationList, { slug: 'aoba' }, async (call) => {
    if (call.input.unread_only) filtered.resolve();
    await call.fulfill({ notifications: read ? [] : [warning], next: null, unread_count: read ? 0 : 1 });
  });
  await routeOperation(page, notificationRead, { slug: 'aoba' }, async (call) => {
    sent.resolve();
    await pending.promise;
    read = true;
    await call.fulfill({ id: warning.id, read_at: warning.created_at, unread_count: 0 });
  });
  await page.goto('/aoba/notifications');
  await page.getByRole('button', { name: '既読にする', exact: true }).click();
  await sent.promise;
  await page.getByRole('radio', { name: '未読だけ' }).check();
  await filtered.promise;
  await expect(page.getByRole('button', { name: '既読にする', exact: true })).toBeDisabled();
  await expect(page.locator('.topbar .pill-count')).toHaveText('1');
  pending.resolve();
  await expect(page.getByText('未読の通知はありません', { exact: true })).toBeVisible();
  await expect(page.locator('.topbar .pill-count')).toHaveCount(0);
});

test('通知の読み込みを再試行でき、絞り込みを変えても既読の失敗が伝わる', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  let fail = true;
  const pending = Promise.withResolvers<void>();
  const filtered = Promise.withResolvers<void>();
  await routeOperation(page, notificationList, { slug: 'aoba' }, (call) => {
    if (fail) return call.fail(500, 'internal');
    if (call.input.unread_only) filtered.resolve();
    return call.fulfill({ notifications: [warning], next: null, unread_count: 1 });
  });
  await routeOperation(page, notificationRead, { slug: 'aoba' }, async (call) => {
    await pending.promise;
    await call.fail(500, 'internal');
  });
  await page.goto('/aoba/notifications');
  await expect(page.getByRole('alert')).toContainText('通知を読み込めませんでした');
  fail = false;
  await page.getByRole('button', { name: 'もう一度試す', exact: true }).click();
  await expect(page.locator('.feed li')).toHaveCount(1);
  await expect(page.getByRole('link', { name: '組織の管理を開く' })).toHaveCount(0);
  await page.getByRole('button', { name: '既読にする', exact: true }).click();
  await page.getByRole('radio', { name: '未読だけ' }).check();
  await filtered.promise;
  pending.resolve();
  await expect(page.getByRole('alert')).toContainText('既読にできませんでした');
  await expect(page.locator('.feed li.is-unread')).toHaveCount(1);
});

test('通知の続きを読み、最後の通知まで読めたら終わりの案内にフォーカスする', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
  const title = 'ポイント付与のバッチを作る';
  const older: OutputOf<typeof notificationList>['notifications'] = [
    {
      id: '019a0000-0000-7000-8000-000000001801',
      kind: 'credential_expiring',
      payload: { expires_on: '2026-12-31' },
      created_at: '2026-11-09T00:00:00.000Z',
      read_at: warning.created_at,
    },
    {
      id: '019a0000-0000-7000-8000-000000001800',
      kind: 'comment',
      payload: {},
      created_at: '2026-11-09T00:00:00.000Z',
      read_at: null,
      issue: {
        id: '019a0000-0000-7000-8000-000000000801',
        workspace_id: '019a0000-0000-7000-8000-000000000401',
        kind: 'task',
        title,
        issue_key: 'SCRUM-1',
      },
    },
  ];
  let allRead = false;
  await routeOperation(page, notificationUnreadCount, { slug: 'aoba' }, (call) =>
    call.fulfill({ unread_count: allRead ? 0 : 2 }),
  );
  await routeOperation(page, notificationReadAll, { slug: 'aoba' }, (call) => {
    allRead = true;
    return call.fulfill({ read_at: warning.created_at, unread_count: 0 });
  });
  await routeOperation(page, notificationList, { slug: 'aoba' }, (call) => {
    const rows = call.input.before ? older : [warning];
    return call.fulfill({
      notifications: allRead ? rows.map((row) => ({ ...row, read_at: row.read_at ?? warning.created_at })) : rows,
      next: call.input.before ? null : { id: warning.id, created_at: warning.created_at },
      unread_count: allRead ? 0 : 2,
    });
  });
  await page.goto('/aoba/notifications');
  await page.getByRole('button', { name: 'すべて既読にする', exact: true }).click();
  const completed = page.getByText('すべての通知を既読にしました。', { exact: true });
  await expect(completed).toHaveRole('status');
  await page.getByRole('button', { name: '続きを読む', exact: true }).click();
  await expect(page.locator('.feed li')).toHaveCount(3);
  await expect(completed).toHaveCount(0);
  await expect(page.getByText('通知をすべて表示しました', { exact: true })).toBeFocused();
  const link = page.getByRole('link', { name: title });
  await expect(link).toHaveAccessibleDescription('サブタスク 課題 ID SCRUM-1');
  await expect(page.getByText('コメントが届きました')).toBeVisible();
  await expect(page.getByText('取り込みに使う認証情報の有効期限は 2026-12-31 です')).toBeVisible();
  await link.click();
  await expect(page.getByRole('dialog', { name: title })).toBeVisible();
});
