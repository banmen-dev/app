// 種類を変える（#1649）: バックログの行の「⋯」と、タスク、ストーリー、エピックの引き出しから「種類を変える」の確認を開き、
// タスクをストーリーに、ストーリーをエピックに変える。変えた後は木に先の行が出て、フォーカスがそこへ移り、トーストで知らせる。
// 子がある、完了している項目は、理由を添えて選べない。コメントのあるタスクは、送ると理由が出て変えられない。
// 変える前の URL（`?task=`）を開くと、変えた先の項目の引き出しが開く。削除できない人と、終了したワークスペースでは出さない。
// seed のセッション（seed/sessions.ts）の Cookie で開く。あおば開発の管理者はミナト。書き換える確かめは、作ったワークスペースで行う
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { commentCreate, taskConvert } from '../src/shared/operations/task/index.ts';
import { backlogTree } from '../src/shared/operations/task/backlog-tree.ts';
import { taskDetail } from '../src/shared/operations/task/task-detail.ts';
import { rewriteOperation, routeOperation } from './operations.ts';
import {
  addEpicRow,
  addStoryRow,
  addTaskRow,
  chooseRowAction,
  createWorkspace,
  signIn,
  watchViolations,
} from './helpers.ts';

test.use({ timezoneId: 'Asia/Tokyo' });

test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
});

const AOBA = { slug: 'aoba' } as const;

function workspaceIdOf(page: Page): string {
  return new URL(page.url()).pathname.split('/')[3]!;
}

// 行の「⋯」から「種類を変える」を開く
async function openConvert(page: Page, title: string) {
  await chooseRowAction(page, title, '種類を変える');
  const dialog = page.getByRole('dialog', { name: `「${title}」の種類を変える`, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('タスクをストーリーに変える: 引き継がれないものが出て、変えると先の行にフォーカスが移りトーストで知らせる', async ({
  page,
}) => {
  const collect = await watchViolations(page);
  await createWorkspace(page, '種類を変えるワークスペース');
  await addTaskRow(page, '見積もりを出す');

  const dialog = await openConvert(page, '見積もりを出す');
  // 変える先は元の種類を除く4つで、先頭のストーリーが既定
  const group = dialog.getByRole('radiogroup', { name: '変える先' });
  await expect(group.getByRole('radio')).toHaveCount(4);
  await expect(group.getByRole('radio', { name: 'ストーリー' })).toBeChecked();
  await expect(group.getByRole('radio', { name: 'エピック' })).not.toBeChecked();
  // 引き継がれないもの（タスクのポイント、担当、依頼先、リポジトリ、今日やるの印）
  const lost = dialog.getByText('ポイント、担当、依頼先、リポジトリ、今日やるの印');
  await expect(lost).toBeVisible();
  await expect(dialog.getByText('作り直すので、URL が変わります。')).toBeVisible();

  await dialog.getByRole('button', { name: '変える', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.toasts:visible .toast', { hasText: 'サブタスクをストーリーに変えました' })).toBeVisible();
  // 木には、ストーリーの行（題のリンクは data-story-id を持つ）が出て、フォーカスがそこへ移る
  const story = page.locator('a[data-story-id]', { hasText: '見積もりを出す' });
  await expect(story).toBeVisible();
  await expect(story).toBeFocused();
  await expect(page.locator('a[data-task-id]', { hasText: '見積もりを出す' })).toHaveCount(0);
  expect(await collect()).toEqual([]);
});

test('同じ階層では URL とお気に入りを保ち、階層を変えると先の行を開ける', async ({ page }) => {
  const title = `種類を直す課題 ${crypto.randomUUID()}`;
  await createWorkspace(page, '同じ ID で種類を直すワークスペース');
  await addStoryRow(page, title);

  const row = page.locator('a[data-story-id]', { hasText: title });
  const href = await row.getAttribute('href');
  await row.click();
  const drawer = page.getByRole('dialog', { name: title, exact: true });
  const star = drawer.getByRole('button', { name: 'お気に入りにする', exact: true });
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await drawer.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(drawer).toBeHidden();

  for (const [from, to] of [
    ['ストーリー', 'バグ'],
    ['バグ', 'タスク'],
  ] as const) {
    const dialog = await openConvert(page, title);
    await dialog.getByRole('radio', { name: to, exact: true }).check();
    await expect(dialog.getByText('ID、URL、お気に入りはそのままです。', { exact: false })).toBeVisible();
    await dialog.getByRole('button', { name: '変える', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.toasts:visible .toast', { hasText: `${from}を${to}に変えました` })).toBeVisible();
    await expect(row).toBeFocused();
    await expect(row).toHaveAttribute('href', href!);
    await expect(row).toHaveAccessibleDescription(to);
  }

  await page.locator('.nav-favorites').getByRole('link', { name: title, exact: true }).click();
  await expect(drawer).toBeVisible();
  await expect(star).toHaveAttribute('aria-pressed', 'true');

  await drawer.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(drawer).toBeHidden();

  const toEpic = '会員の登録を簡単にする';
  await addStoryRow(page, toEpic);
  const dialog = await openConvert(page, toEpic);
  await expect(dialog.getByRole('radio', { name: 'サブタスク', exact: true })).toBeChecked();
  await dialog.getByRole('radio', { name: 'エピック', exact: true }).check();
  await dialog.getByRole('button', { name: '変える', exact: true }).click();
  await expect(page.locator('.toasts:visible .toast', { hasText: 'ストーリーをエピックに変えました' })).toBeVisible();
  await expect(page.locator('a[data-epic-id]', { hasText: toEpic })).toBeFocused();

  await page.goto('/aoba');
  const activity = page.locator('.activity-row', { hasText: title });
  await expect(activity.filter({ hasText: 'がストーリーをバグに変えた' })).toBeVisible();
  await expect(activity.filter({ hasText: 'がバグをタスクに変えた' })).toBeVisible();
});

test('子のあるストーリーは、理由が添えられて変える先を選べず、主ボタンも押せない', async ({ page }) => {
  await createWorkspace(page, '子のあるストーリーのワークスペース');
  await addStoryRow(page, '決済を整える');
  await addTaskRow(page, 'カードの決済を足す', '決済を整える');

  const dialog = await openConvert(page, '決済を整える');
  const reason = dialog.getByText('配下にサブタスクがあるため、種類を変えられません。', { exact: false });
  await expect(reason).toBeVisible();
  for (const radio of await dialog.getByRole('radio').all()) {
    await expect(radio).toBeDisabled();
    await expect(radio).toHaveAccessibleDescription(/配下にサブタスクがあるため/);
  }
  const submit = dialog.getByRole('button', { name: '変える', exact: true });
  await expect(submit).toHaveAttribute('aria-disabled', 'true');
  // aria-disabled のボタンは、Playwright の通常の click が有効になるのを待ち続けるので force で押す
  await submit.click({ force: true });
  // 押しても何も送らず、ダイアログは開いたまま
  await expect(dialog).toBeVisible();
  // やめるで閉じ、フォーカスは「⋯」へ戻る
  await dialog.getByRole('button', { name: 'やめる' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: '操作: 決済を整える', exact: true })).toBeFocused();
});

test('変換を断られた理由を出し、使える行き先は選び直せる', async ({ page, baseURL }) => {
  await createWorkspace(page, 'コメントのあるサブタスクのワークスペース');
  await addTaskRow(page, '仕様を確かめる');
  const taskId = await page.locator('a[data-task-id]', { hasText: '仕様を確かめる' }).getAttribute('data-task-id');
  const created = await page.request.post(`/api/aoba/${commentCreate.name}`, {
    headers: { Origin: new URL(baseURL!).origin, 'Content-Type': 'application/json' },
    data: { workspace_id: workspaceIdOf(page), task_id: taskId, body_md: '確かめました' },
  });
  expect(created.status()).toBe(200);

  const dialog = await openConvert(page, '仕様を確かめる');
  await dialog.getByRole('button', { name: '変える', exact: true }).click();
  const alert = dialog.getByRole('alert');
  await expect(alert).toContainText('コメントがある');
  await expect(alert).toContainText('種類を変えられません');
  // 以後その理由で選べず、ダイアログは開いたまま。タスクの行は変わらない
  await expect(dialog.getByRole('radio').first()).toBeDisabled();
  await dialog.getByRole('button', { name: 'やめる' }).click();
  await expect(page.locator('a[data-task-id]', { hasText: '仕様を確かめる' })).toBeVisible();
  await expect(dialog).toBeHidden();

  const pendingTitle = '置く先が完了したときに選び直す';
  await addTaskRow(page, pendingTitle);
  // サブタスクの読み取り後、書き込みまでにエピックが完了した応答を再現する
  let requests = 0;
  const unroute = await routeOperation(page, taskConvert, AOBA, (call) => {
    requests++;
    return call.fail(409, 'conflict', { details: { reason: 'parent_completed' } });
  });
  const blocked = await openConvert(page, pendingTitle);
  const blockedSubmit = blocked.getByRole('button', { name: '変える', exact: true });
  await blockedSubmit.click();
  await expect(blocked.getByRole('alert')).toContainText('置く先のエピック');
  await expect(blockedSubmit).toHaveAttribute('aria-disabled', 'true');
  await expect(blockedSubmit).toHaveAccessibleDescription(/変える先を選び直してください/);
  await expect(blocked.getByText('引き継がれないもの', { exact: true })).toHaveCount(0);
  for (const name of ['ストーリー', 'バグ', 'タスク']) {
    await expect(blocked.getByRole('radio', { name, exact: true })).toBeDisabled();
  }
  const epicTarget = blocked.getByRole('radio', { name: 'エピック', exact: true });
  await expect(epicTarget).not.toBeChecked();
  await blockedSubmit.click({ force: true });
  await expect(blocked).toBeVisible();
  expect(requests).toBe(1);

  await unroute();
  await epicTarget.check();
  await expect(blockedSubmit).toHaveAttribute('aria-disabled', 'false');
  await blockedSubmit.click();
  await expect(blocked).toBeHidden();
  await expect(page.locator('a[data-epic-id]', { hasText: pendingTitle })).toBeFocused();
});

test('変える前のタスクの URL を開くと、変えた先のストーリーの引き出しが開く', async ({ page }) => {
  await createWorkspace(page, '古い URL のワークスペース');
  const workspaceUrl = new URL(page.url()).pathname;
  await addTaskRow(page, '古い URL を確かめる');
  const taskId = await page.locator('a[data-task-id]', { hasText: '古い URL を確かめる' }).getAttribute('data-task-id');

  const dialog = await openConvert(page, '古い URL を確かめる');
  await dialog.getByRole('button', { name: '変える', exact: true }).click();
  await expect(page.locator('a[data-story-id]', { hasText: '古い URL を確かめる' })).toBeVisible();

  await page.goto(`${workspaceUrl}?task=${taskId}`);
  const drawer = page.getByRole('dialog', { name: '古い URL を確かめる', exact: true });
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/\?story=[0-9a-f-]{36}$/);
  await expect(drawer.getByText('ストーリー', { exact: true }).first()).toBeVisible();
});

test('タスクの引き出しの「種類を変える」から変えると、引き出しが閉じて先の行にフォーカスが移る', async ({ page }) => {
  await createWorkspace(page, '引き出しから変えるワークスペース');
  await addTaskRow(page, '引き出しで変える');

  await page.locator('a[data-task-id]', { hasText: '引き出しで変える' }).click();
  const drawer = page.getByRole('dialog', { name: '引き出しで変える', exact: true });
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button', { name: '種類を変える' }).click();
  const dialog = page.getByRole('dialog', { name: '「引き出しで変える」の種類を変える', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'エピック' }).check();
  await dialog.getByRole('button', { name: '変える', exact: true }).click();

  await expect(drawer).toBeHidden();
  const epic = page.locator('a[data-epic-id]', { hasText: '引き出しで変える' });
  await expect(epic).toBeVisible();
  await expect(epic).toBeFocused();
  await expect(page.locator('.toasts:visible .toast', { hasText: 'サブタスクをエピックに変えました' })).toBeVisible();
});

test('ストーリーとエピックの引き出しの「⋯」にも「種類を変える」が出る', async ({ page }) => {
  await createWorkspace(page, '引き出しの「⋯」のワークスペース');
  await addStoryRow(page, '引き出しのストーリー');
  await addEpicRow(page, '引き出しのエピック');

  await page.getByRole('link', { name: '引き出しのストーリー', exact: true }).click();
  const storyDrawer = page.getByRole('dialog', { name: '引き出しのストーリー', exact: true });
  await expect(storyDrawer).toBeVisible();
  await chooseRowAction(storyDrawer, '引き出しのストーリー', '種類を変える');
  const storyDialog = page.getByRole('dialog', { name: '「引き出しのストーリー」の種類を変える', exact: true });
  await expect(storyDialog).toBeVisible();
  await storyDialog.getByRole('button', { name: 'やめる' }).click();
  await storyDrawer.getByRole('button', { name: '閉じる' }).click();

  await page.getByRole('link', { name: '引き出しのエピック', exact: true }).click();
  const epicDrawer = page.getByRole('dialog', { name: '引き出しのエピック', exact: true });
  await expect(epicDrawer).toBeVisible();
  await chooseRowAction(epicDrawer, '引き出しのエピック', '種類を変える');
  await expect(page.getByRole('dialog', { name: '「引き出しのエピック」の種類を変える', exact: true })).toBeVisible();
});

test('削除できない人には、タスクの行と引き出しに「種類を変える」を出さない', async ({ page }) => {
  await createWorkspace(page, '削除できない人のワークスペース');
  await addTaskRow(page, '作った人だけが変えられる');
  // 作った人でない一般のメンバーの見え方に差し替える（木の can_delete と task-detail の can_delete を偽にする）
  await rewriteOperation(page, backlogTree, AOBA, (output) => ({
    ...output,
    tasks: output.tasks.map((task) => ({ ...task, can_delete: false })),
  }));
  await rewriteOperation(page, taskDetail, AOBA, (output) => ({
    ...output,
    task: { ...output.task, can_delete: false },
  }));
  await page.reload();

  const row = page.locator('.entry', { hasText: '作った人だけが変えられる' });
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: '操作: 作った人だけが変えられる', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '種類を変える' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await row.getByRole('link', { name: '作った人だけが変えられる' }).click();
  const drawer = page.getByRole('dialog', { name: '作った人だけが変えられる', exact: true });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('button', { name: '種類を変える' })).toHaveCount(0);
});
