// エピックとストーリーの削除: ダイアログの下の「この<エピック>を削除する」から、配下の件数と配下の扱い（残す、まとめて削除する）を
// 選ぶ確認を開き、削除したら木を読み直す。削除できない人には削除のボタンを出さない。
// seed のセッション（seed/sessions.ts）の Cookie で開く。あおば開発の管理者はミナト、一般のユーザーはハルカ。CSP の違反も確かめる
import type { Locator, Page } from '@playwright/test';
import { epicDelete } from '../src/shared/operations/epic/index.ts';
import { storyDelete, storyGet } from '../src/shared/operations/story/index.ts';
import { expect, test } from './fixtures.ts';
import { failOperation, rewriteOperation, routeOperation } from './operations.ts';
import {
  addEpicRow,
  addStoryRow,
  addTaskRow,
  chooseRowAction,
  createWorkspace,
  expectFocusReturned,
  signIn,
  waitForResponses,
  waitForSettled,
  watchViolations,
} from './helpers.ts';

test.use({ timezoneId: 'Asia/Tokyo' });

// 題の行を自分の直下に持つ木の1件（エピックの中のストーリーで、エピックの方を拾わない）
function rowGroup(page: Page, title: string) {
  return page.locator(
    `xpath=//div[contains(@class, "tree-group")][./div[contains(@class, "tree-row")]//*[contains(@class, "tree-link") and normalize-space() = "${title}"]]`,
  );
}

// 木の空の行で作る（作った行は読み直さずに木へ入る）。label は「エピックを作る」か「ストーリーを作る」で、どちらの行かを選ぶ
async function create(page: Page, label: string, title: string): Promise<void> {
  if (label === 'エピックを作る') await addEpicRow(page, title);
  else await addStoryRow(page, title);
}

// 木の題のリンクでストーリーの引き出しを開く（読み込みが終わり、題が引き出しの名前になるまで待つ）
async function openStoryDrawer(page: Page, title: string): Promise<Locator> {
  await page.getByRole('link', { name: title, exact: true }).click();
  const drawer = page.getByRole('dialog', { name: title, exact: true });
  await expect(drawer).toBeVisible();
  return drawer;
}

// 引き出しの帯の「⋯」。削除はここから開く
function storyMenuButton(drawer: Locator, title: string): Locator {
  return drawer.getByRole('button', { name: `操作: ${title}`, exact: true });
}

// 「⋯」を開いて「この<ストーリー>を削除する」を押す。削除の確認が開く
async function askDeleteStory(drawer: Locator, title: string): Promise<void> {
  await storyMenuButton(drawer, title).click();
  await drawer.getByRole('menuitem', { name: /このストーリーを削除する/ }).click();
}

// 木のエピックの題を押して引き出しを開く（読み込みが終わり、題が引き出しの名前になるまで待つ）
async function openEpicDrawer(page: Page, title: string): Promise<Locator> {
  await page.getByRole('link', { name: title, exact: true }).click();
  const drawer = page.getByRole('dialog', { name: title, exact: true });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('button', { name: `操作: ${title}`, exact: true })).toBeVisible();
  return drawer;
}

// 「⋯」を開いて「この<エピック>を削除する」を押す。削除の確認が開く
async function askDeleteEpic(drawer: Locator, title: string): Promise<void> {
  await drawer.getByRole('button', { name: `操作: ${title}`, exact: true }).click();
  await drawer.getByRole('menuitem', { name: /このエピックを削除する/ }).click();
}

test('スクラムの言葉: エピックを配下を残して削除し、残ったストーリーを配下ごと削除する', async ({
  context,
  baseURL,
  page,
}) => {
  await signIn(context, baseURL, 'admin');
  const collect = await watchViolations(page);
  await createWorkspace(page, '削除のワークスペース');

  await create(page, 'エピックを作る', '会員証を作り直す');
  await create(page, 'ストーリーを作る', 'カードの画面');
  await chooseRowAction(page, 'カードの画面', '親を移す');
  const moveDialog = page.getByRole('dialog', { name: '「カードの画面」の親を移す' });
  // 親の移動は画面を先に変えてから送る。削除の確認が配下を数える前に、移動の応答を待つ（#363）
  const moved = waitForResponses(page, '/story-move');
  await moveDialog.getByRole('button', { name: '移す' }).click();
  await expect(moveDialog).toBeHidden();
  await expect(rowGroup(page, '会員証を作り直す').locator('.tree-children .tree-row.is-story a.tree-link')).toHaveText([
    'カードの画面',
  ]);
  await addTaskRow(page, 'バーコードを出す', 'カードの画面');
  await moved;

  // 題を押して開く引き出しの「⋯」から、確認を開く。配下の件数と、既定の「残す」が出る
  const epicDialog = await openEpicDrawer(page, '会員証を作り直す');
  await askDeleteEpic(epicDialog, '会員証を作り直す');
  const confirm = page.getByRole('dialog', { name: 'エピックを削除する' });
  await expect(confirm.getByText('「会員証を作り直す」を削除します。')).toBeVisible();
  const keep = confirm.getByRole('radio', { name: /配下を親なしで残す/ });
  await expect(keep).toBeChecked();
  await expect(keep).toBeFocused();
  // 言葉と数、数と「件」の間は改行させない空白（U+00A0）
  await expect(
    confirm.getByText(
      'ストーリー 1 件は親なしのストーリーとして末尾へ移り、その下のサブタスク 1 件はストーリーの下のままです。区分はエピックの区分を写します。',
    ),
  ).toBeVisible();
  await expect(confirm.getByText('ストーリー 1 件とサブタスク 1 件を削除します')).toBeVisible();

  // やめると、「⋯」へ戻る
  await confirm.getByRole('button', { name: 'やめる' }).click();
  await expect(confirm).toBeHidden();
  await expectFocusReturned(page, epicDialog.getByRole('button', { name: '操作: 会員証を作り直す', exact: true }));

  await askDeleteEpic(epicDialog, '会員証を作り直す');
  await confirm.getByRole('button', { name: '削除する' }).click();
  await expect(confirm).toBeHidden();
  await expect(epicDialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'エピックを削除しました' })).toBeVisible();
  // 削除したら、バックログへ戻る
  await expect(page).toHaveURL(/\/w\/[^/]+$/);
  await expect(page.getByRole('link', { name: '会員証を作り直す', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeFocused();
  // ストーリーは親なしになり、その下のタスクはストーリーの下のまま
  const story = rowGroup(page, 'カードの画面');
  await expect(story.locator('.tree-row.is-story')).toHaveClass(/is-root/);
  await expect(story.locator('.entry', { hasText: 'バーコードを出す' })).toHaveCount(1);

  // ストーリーを配下ごと削除する。題のリンクで引き出しを開き、「⋯」のメニューから確認を開く
  const storyDialog = await openStoryDrawer(page, 'カードの画面');
  await askDeleteStory(storyDialog, 'カードの画面');
  const storyConfirm = page.getByRole('dialog', { name: 'ストーリーを削除する' });
  await expect(
    storyConfirm.getByText('サブタスク 1 件を削除します。取り込んだサブタスクは削除せず、アーカイブへ移します'),
  ).toBeVisible();
  await storyConfirm.getByRole('radio', { name: /配下もまとめて削除する/ }).check();
  await storyConfirm.getByRole('button', { name: '削除する' }).click();
  await expect(storyDialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'ストーリーを削除しました' })).toBeVisible();
  await expect(page).not.toHaveURL(/\?story=/);
  await expect(page.getByRole('link', { name: 'カードの画面', exact: true })).toHaveCount(0);
  await expect(page.locator('.entry', { hasText: 'バーコードを出す' })).toHaveCount(0);

  // 読み直しても同じ
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
  await expect(page.locator('.tree-link')).toHaveCount(0);
  expect(await collect()).toEqual([]);
});

test('作ったワークスペース: 配下の無いエピックは選ばせずに削除する。断られたら理由を確認の中に出す', async ({
  context,
  baseURL,
  page,
}) => {
  await signIn(context, baseURL, 'admin');
  await createWorkspace(page, '削除のワークスペース');
  await create(page, 'エピックを作る', '倉庫の棚卸し');
  await page.waitForLoadState('networkidle');

  const epicDialog = await openEpicDrawer(page, '倉庫の棚卸し');
  await askDeleteEpic(epicDialog, '倉庫の棚卸し');
  const confirm = page.getByRole('dialog', { name: 'エピックを削除する' });
  await expect(confirm.getByText('配下のストーリーはありません。')).toBeVisible();
  await expect(confirm.getByRole('radio')).toHaveCount(0);

  // 権限が無い（別の画面で外された）と断られたら、確認を開いたまま理由を出す
  const unrouteEpicDelete = await failOperation(page, epicDelete, { slug: 'aoba' }, 403, 'forbidden');
  await confirm.getByRole('button', { name: '削除する' }).click();
  await expect(confirm.getByRole('alert')).toHaveText('作った人とリーダーだけが削除できます');
  await unrouteEpicDelete();

  await confirm.getByRole('button', { name: '削除する' }).click();
  await expect(epicDialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'エピックを削除しました' })).toBeVisible();
  await expect(page).toHaveURL(/\/w\/[^/]+$/);
  await expect(page.getByRole('link', { name: '倉庫の棚卸し', exact: true })).toHaveCount(0);
});

test('確認は開いたときに件数とまとめて削除できるかを読み直し、読んでいる間は削除を押せない。まとめて削除できなければ選択肢を押せなくし、理由を出す', async ({
  context,
  baseURL,
  page,
}) => {
  await signIn(context, baseURL, 'admin');
  await createWorkspace(page, '読み直しのワークスペース');
  await create(page, 'ストーリーを作る', '問い合わせの窓口');
  await addTaskRow(page, '返信の型を作る', '問い合わせの窓口');
  await page.waitForLoadState('networkidle');

  const storyDialog = await openStoryDrawer(page, '問い合わせの窓口');

  // ダイアログを開いた後に、別の画面で他の人のタスクが2件足された形にする（確認を開いたときの読み直しの応答を書き換える）。
  // 応答を待たせて、読んでいる間は削除を押せないことも確かめる
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const unrouteStoryGet = await routeOperation(page, storyGet, { slug: 'aoba' }, async (call) => {
    const body = await call.fetch();
    await held;
    await call.fulfill({ ...body, can_delete_children: false, children: { tasks: 3 } });
  });
  await askDeleteStory(storyDialog, '問い合わせの窓口');
  const confirm = page.getByRole('dialog', { name: 'ストーリーを削除する' });
  const submit = confirm.getByRole('button', { name: '削除する' });
  await expect(submit).toHaveAttribute('aria-disabled', 'true');
  const choices = confirm.getByRole('radiogroup');
  await expect(choices.getByText('サブタスク 1 件は親なしのサブタスク')).toBeVisible();
  release();
  // 件数が変わったことは、読み上げの領域にも出す
  await expect(confirm.getByRole('status').filter({ hasText: /サブタスク\s3\s件は親なしのサブタスク/ })).toHaveCount(1);
  await expect(choices.getByText('サブタスク 3 件は親なしのサブタスク')).toBeVisible();
  await expect(submit).toHaveAttribute('aria-disabled', 'false');
  const all = confirm.getByRole('radio', { name: /配下もまとめて削除する/ });
  await expect(all).toBeDisabled();
  await expect(all).toHaveAccessibleDescription(
    '配下に他の人が作ったものがあるため、まとめて削除できるのはリーダーだけです。',
  );
  await expect(confirm.getByRole('radio', { name: /配下を親なしで残す/ })).toBeChecked();
  await unrouteStoryGet();

  // 残す削除はできる
  await submit.click();
  await expect(storyDialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'ストーリーを削除しました' })).toBeVisible();
  await expect(page.locator('.entry', { hasText: '返信の型を作る' })).toHaveCount(1);
});

test('確認を開いた後の読み直しで配下が無くなったら、選択肢を消してやめるボタンへフォーカスを移し、変わった中身を読み上げの領域に出す', async ({
  context,
  baseURL,
  page,
}) => {
  await signIn(context, baseURL, 'admin');
  await createWorkspace(page, '配下が消えるワークスペース');
  await create(page, 'ストーリーを作る', '請求書の発行');
  await addTaskRow(page, '宛名を直す', '請求書の発行');
  await page.waitForLoadState('networkidle');

  const storyDialog = await openStoryDrawer(page, '請求書の発行');

  // 別の画面で配下のタスクが外された形にする。応答を待たせて、選択肢にフォーカスが置かれてから差し替える
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const unrouteStoryGet = await routeOperation(page, storyGet, { slug: 'aoba' }, async (call) => {
    const body = await call.fetch();
    await held;
    await call.fulfill({ ...body, children: { tasks: 0 } });
  });
  await askDeleteStory(storyDialog, '請求書の発行');
  const confirm = page.getByRole('dialog', { name: 'ストーリーを削除する' });
  await expect(confirm.getByRole('radio', { name: /配下を親なしで残す/ })).toBeFocused();
  release();
  await expect(confirm.getByRole('radio')).toHaveCount(0);
  await expect(confirm.getByRole('button', { name: 'やめる' })).toBeFocused();
  await expect(confirm.getByRole('status').filter({ hasText: '配下のサブタスクはありません。' })).toHaveCount(1);
  await unrouteStoryGet();
});

test('読み直しで削除できなくなったら主ボタンを押せなくし、閉じた後に届いた 404 では元のダイアログを閉じない', async ({
  context,
  baseURL,
  page,
}) => {
  await signIn(context, baseURL, 'admin');
  await createWorkspace(page, '権限が変わるワークスペース');
  await create(page, 'ストーリーを作る', '在庫の通知');
  await page.waitForLoadState('networkidle');

  const storyDialog = await openStoryDrawer(page, '在庫の通知');
  const menu = storyMenuButton(storyDialog, '在庫の通知');
  const confirm = page.getByRole('dialog', { name: 'ストーリーを削除する' });

  // 別の画面でリーダーから外された形にする。主ボタンは押せず、押しても送らない
  let deletes = 0;
  const unrouteStoryDelete = await routeOperation(page, storyDelete, { slug: 'aoba' }, async (call) => {
    deletes++;
    await call.passThrough();
  });
  const unrouteStoryGet = await rewriteOperation(page, storyGet, { slug: 'aoba' }, (body) => ({
    ...body,
    can_delete: false,
  }));
  await askDeleteStory(storyDialog, '在庫の通知');
  const submit = confirm.getByRole('button', { name: '削除する' });
  await expect(confirm.getByRole('alert')).toHaveText('作った人とリーダーだけが削除できます');
  await expect(submit).toHaveAttribute('aria-disabled', 'true');
  await submit.click({ force: true });
  await expect(confirm).toBeVisible();
  expect(deletes).toBe(0);
  await confirm.getByRole('button', { name: 'やめる' }).click();
  await expect(confirm).toBeHidden();
  await unrouteStoryGet();

  // 読み直しの応答が届く前に確認を閉じ、その後に 404 が届いても、元のダイアログは開いたまま
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let answered: () => void = () => {};
  const done = new Promise<void>((resolve) => (answered = resolve));
  const unrouteMissingStoryGet = await routeOperation(page, storyGet, { slug: 'aoba' }, async (call) => {
    await held;
    await call.fail(404, 'not_found', { message: 'not found' });
    answered();
  });
  await askDeleteStory(storyDialog, '在庫の通知');
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'やめる' }).click();
  await expect(confirm).toBeHidden();
  release();
  await done;
  await page.waitForLoadState('networkidle');
  await expect(storyDialog).toBeVisible();
  await expectFocusReturned(page, menu);
  await unrouteMissingStoryGet();
  await unrouteStoryDelete();
});

// seed のワークスペース（受託開発チーム）。エピック「ポイントの交換先を増やす」とストーリーは、管理者のミナトが作った
const SEED_CLIENT_WORKSPACE = '/aoba/w/019a0000-0000-7000-8000-000000000401';

test('作った人でもリーダーでもないメンバーには、削除のボタンを出さず、削除できる人を出す', async ({
  context,
  baseURL,
  page,
}) => {
  await signIn(context, baseURL, 'member');
  await page.goto(SEED_CLIENT_WORKSPACE);
  const epic = page.getByRole('link', { name: 'ポイントの交換先を増やす', exact: true });
  await expect(epic).toBeVisible();
  await waitForSettled(page);
  await epic.click();
  const epicDialog = page.getByRole('dialog', { name: 'ポイントの交換先を増やす', exact: true });
  await expect(epicDialog).toBeVisible();
  // 削除できない人には、「⋯」に削除の項目を置かず、本文の下に削除できる人を出す
  await expect(epicDialog.locator('[role="menuitem"]', { hasText: '削除' })).toHaveCount(0);
  await expect(epicDialog.getByText('削除できるのは作った人とリーダーです。')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(epicDialog).toBeHidden();

  // ストーリーの引き出しでは、「⋯」に削除の項目を置かず、本文の下に削除できる人を出す（タスクの引き出しと同じ）
  const storyDialog = await openStoryDrawer(page, '送料の割引にポイントを使える');
  await expect(storyDialog.getByText('削除できるのは作った人とリーダーです。')).toBeVisible();
  // 閉じたメニューの項目も DOM にあるので、見えるかどうかによらない指定で数える
  await expect(storyDialog.locator('[role="menuitem"]', { hasText: '削除' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'ストーリーを削除する' })).toHaveCount(0);
});
