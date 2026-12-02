// 一本道: ストーリーを作る → ストーリーの末尾の空の行でその下にタスクを作る → 完了にする → 「完了 / 全体」がその場で変わる（読み直しても同じ）。
// seed のセッション（seed/sessions.ts）の Cookie で開く。あおば開発の管理者はミナト。CSP の違反も確かめる
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { storyGet } from '../src/shared/operations/story/story-get.ts';
import { backlogTree } from '../src/shared/operations/task/backlog-tree.ts';
import { workspaceInfo } from '../src/shared/operations/workspace/workspace.ts';
import {
  addStoryRow,
  addTaskRow,
  createWorkspace,
  expectModalFocus,
  fillStoryFields,
  signIn,
  waitForSettled,
  watchViolations,
} from './helpers.ts';
import { failOperation, rewriteOperation, routeOperation } from './operations.ts';
import { seedDue, seedDueMonthDay, seedWeekStartBeforeToday } from './seed-dates.ts';

test.use({ timezoneId: 'Asia/Tokyo' });

test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
});

// seed のワークスペース。受託開発チーム（あおば開発）と社内ツール（ひばり工房）
const SEED_CLIENT_WORKSPACE = '/aoba/w/019a0000-0000-7000-8000-000000000401';
const SEED_INTERNAL_WORKSPACE = '/hibari/w/019a0000-0000-7000-8000-000000000402';

// 木のストーリー1件。題はリンクで、押すとストーリーの引き出し（?story=<ID>）が開く
function storyGroup(page: Page, title: string) {
  return page.locator('.tree-group', { has: page.getByRole('link', { name: title, exact: true }) });
}

test('作ったワークスペース: ストーリーを作り、その下にタスクを作って完了にすると、「完了 / 全体」がその場で変わる', async ({
  page,
}) => {
  const collect = await watchViolations(page);
  await createWorkspace(page, '木のワークスペース');

  // ストーリーを木の空の行で作る。題だけで作れ、ほかの欄は引き出しで書く
  await addStoryRow(page, 'ポイント制度を公開する');
  await expect(page.getByRole('status').filter({ hasText: 'ストーリーを作りました' })).toBeVisible();

  const group = storyGroup(page, 'ポイント制度を公開する');
  await expect(group.locator('.tree-ratio')).toHaveText('完了 0 / 0 pt');
  await expect(group.getByText('サブタスクはまだありません')).toBeVisible();

  // ストーリーの末尾の「タスクを足す」の空の行で、その下に作る。ポイントは作った後に行のチップで選ぶ
  await addTaskRow(page, '付与のバッチを書く', 'ポイント制度を公開する');
  await expect(group.locator('.tree-children')).toBeVisible();
  // トーストには親の題を添える
  await expect(
    page.getByRole('status').filter({ hasText: 'ストーリー「ポイント制度を公開する」の末尾に足しました' }),
  ).toBeVisible();

  // 読み直さずに、親の配下に出る。「全体」のポイントには足される
  const row = group.locator('.entry', { hasText: '付与のバッチを書く' });
  await expect(row).toHaveCount(1);
  await expect(group.locator('.tree-ratio')).toHaveText('完了 0 / 0 pt');
  await expect(group.getByText('サブタスクはまだありません')).toHaveCount(0);
  await row.getByRole('button', { name: 'ポイント: 未設定' }).click();
  await page.getByRole('menuitemradio', { name: '3 pt', exact: true }).click();
  await expect(row.getByRole('button', { name: 'ポイント: 3 pt' })).toBeVisible();
  await expect(group.locator('.tree-ratio')).toHaveText('完了 0 / 3 pt');

  // ストーリーの下でも完了にできる。行はその場に残り、完了の印が付き、その行のポイントが「完了」に足される
  await row.getByRole('button', { name: /完了にする/ }).click();
  await expect(row.getByRole('img', { name: '付与のバッチを書く: 完了' })).toBeVisible();
  await expect(group.locator('.tree-ratio')).toHaveText('完了 3 / 3 pt');
  // 折りたたみの件数は、読み直すまで変わらない
  await expect(group.locator('.tree-folded')).toHaveCount(0);

  // 読み直しても同じ。完了した行は件数の1行に畳まれる
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
  await expect(group.locator('.tree-ratio')).toHaveText('完了 3 / 3 pt');
  await expect(group.locator('.tree-folded')).toHaveText('完了 1 件を折りたたんでいます');
  await expect(group.locator('.entry')).toHaveCount(0);
  expect(await collect()).toEqual([]);
});

test('スクラムの言葉: 開閉は caret のボタンだけが受け持ち、題は行を開閉せずに引き出しを開く', async ({ page }) => {
  await createWorkspace(page, '木のチーム');
  await addStoryRow(page, '請求の流れを整える');

  const group = storyGroup(page, '請求の流れを整える');
  const body = group.locator('.tree-children');
  const caret = group.locator('button.tree-caret');
  const title = group.getByRole('link', { name: '請求の流れを整える', exact: true });
  await expect(caret).toHaveAttribute('aria-expanded', 'true');
  await expect(caret).toHaveAccessibleName('請求の流れを整えるを閉じる');
  await expect(caret).toHaveAttribute('aria-controls', (await body.getAttribute('id')) ?? '');

  // 開くと中にフォーカスが入り、Esc で閉じたら、開いたボタンへフォーカスが戻る（close の event は遅れて届くので、
  // 戻るのを待ってから次の操作をする）
  const storyDrawer = page.getByRole('dialog', { name: '請求の流れを整える', exact: true });

  // 題を押すと引き出しが開き、URL に ?story=<ID> が付く。行は開閉せず、Esc で閉じると URL から外れて題のリンクへフォーカスが戻る
  await expectModalFocus(page, {
    opener: title,
    modal: storyDrawer,
    whileOpen: async () => {
      await expect(page).toHaveURL(/\?story=[0-9a-f-]{36}$/);
      await expect(body).toBeVisible();
    },
  });
  await expect(page).not.toHaveURL(/\?story=/);

  // キーボード。題のリンクは Enter で開く（リンクは Space では開かない）。行は開閉しない
  await expectModalFocus(page, {
    opener: title,
    modal: storyDrawer,
    press: 'Enter',
    whileOpen: () => expect(caret).toHaveAttribute('aria-expanded', 'true'),
  });

  // caret のボタンで開閉する（クリックも Enter も Space も）。読み上げの名前は開閉で替わる
  await caret.click();
  await expect(caret).toHaveAttribute('aria-expanded', 'false');
  await expect(caret).toHaveAccessibleName('請求の流れを整えるを開く');
  await expect(body).toBeHidden();
  for (const key of ['Enter', ' ']) {
    await caret.focus();
    await page.keyboard.press(key);
    await expect(body).toBeVisible();
    await page.keyboard.press(key);
    await expect(body).toBeHidden();
  }
});

test('ストーリーの引き出しは、開いたら1件を読み、押せば書けて、変えた欄だけを書き始めた時点の値を添えて送る。変えなければ何も送らない。過ぎた期日は赤い印で出る', async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error('baseURL が無い');
  await createWorkspace(page, '直すワークスペース');
  await addStoryRow(page, '元のタイトル');
  // 空の行は題だけを作るので、元の本文とリンクは別の経路から書いておく
  await fillStoryFields(page, baseURL, '元のタイトル', {
    body_md: '元の本文',
    link_url: 'https://example.com/spec',
  });

  const updates: unknown[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/aoba/story-update')) updates.push(request.postDataJSON());
  });

  // 題のリンクで開く。リンクの横に、新しいタブで開く「開く」が出る
  await page.getByRole('link', { name: '元のタイトル', exact: true }).click();
  // 題を直すと引き出しの名前も替わるので、枠そのもので指す
  const drawer = page.locator('.drawer');
  await expect(drawer.getByRole('heading', { level: 2 })).toContainText('元のタイトル');
  await expect(drawer.getByText('元の本文')).toBeVisible();
  const open = drawer.getByRole('link', { name: 'リンクを新しいタブで開く' });
  await expect(open).toHaveText('開く');
  await expect(open).toHaveAttribute('href', 'https://example.com/spec');
  await expect(open).toHaveAttribute('target', '_blank');
  await expect(open).toHaveAttribute('rel', /noopener noreferrer/);

  // 「保存」のボタンは無い。押して書き始め、変えずに欄を離れると、送らずに読む形へ戻る
  await expect(drawer.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);
  // 題の編集ボタンは見出しの中（帯の「⋯」の名前にも題が入るので、見出しで絞る）
  const titleEdit = drawer.getByRole('heading', { level: 2 }).getByRole('button');
  await titleEdit.click();
  const titleInput = drawer.getByRole('textbox', { name: 'タイトル' });
  await expect(titleInput).toBeFocused();
  await titleInput.blur();
  await expect(titleInput).toBeHidden();
  expect(updates).toEqual([]);

  // タイトルは Enter で確定する。期日は選んだら少し待って保存する
  await titleEdit.click();
  await titleInput.fill('新しいタイトル');
  await titleInput.press('Enter');
  await expect(titleEdit).toContainText('新しいタイトル');
  await expect(titleEdit).toBeFocused();
  await drawer.getByLabel('期日').fill('2020-01-02');
  await expect.poll(() => updates.length).toBe(2);
  expect(Object.keys(updates[0] as object).sort()).toEqual(['expected', 'story_id', 'title', 'workspace_id']);
  expect(updates[0]).toMatchObject({ title: '新しいタイトル', expected: { title: '元のタイトル' } });
  // 期日にも、書き始める前の値（期日なし）を添える
  expect(Object.keys(updates[1] as object).sort()).toEqual(['due_on', 'expected', 'story_id', 'workspace_id']);
  expect(updates[1]).toMatchObject({ due_on: '2020-01-02', expected: { due_on: null } });

  // 読み直された木で、色だけでなく文字とアイコンを添えた赤い印が出る。ほかの欄は残っている
  const group = storyGroup(page, '新しいタイトル');
  const chip = group.locator('.chip.is-danger');
  await expect(chip).toHaveText('期日切れ 1/2');
  await expect(chip.locator('svg')).toHaveCount(1);
  await expect(drawer.getByText('元の本文')).toBeVisible();
  await expect(open).toHaveAttribute('href', 'https://example.com/spec');
});

test('ストーリーの引き出しは、読んでいる間は読み込み中を出し、読めなければもう一度試せ、消えていれば閉じて見出しにフォーカスを移す', async ({
  page,
}) => {
  await page.goto(SEED_CLIENT_WORKSPACE);
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
  const title = page.getByRole('link', { name: '問い合わせの一次回答を早くする', exact: true });
  const drawer = page.locator('.drawer');

  // 読んでいる間
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const unrouteGate = await routeOperation(page, storyGet, { slug: 'aoba' }, async (call) => {
    await gate;
    await call.passThrough();
  });
  await title.click();
  await expect(drawer.getByRole('status').filter({ hasText: '読み込んでいます' })).toHaveCount(1);
  await expect(drawer.getByRole('textbox')).toHaveCount(0);
  release();
  await expect(drawer.getByRole('heading', { level: 2 })).toContainText('問い合わせの一次回答を早くする');
  await expect(drawer.getByRole('heading', { level: 2 })).toBeFocused();
  await expect(drawer.getByText('よくある問い合わせ10件にテンプレートがある')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await unrouteGate();

  // 読めなかった（5xx）。もう一度試すで読み直す。失敗の文と「もう一度試す」へフォーカスを移す
  let failures = 1;
  const unrouteOnce = await routeOperation(page, storyGet, { slug: 'aoba' }, async (call) => {
    if (failures-- > 0) {
      await call.fail(503, 'unavailable');
    } else {
      await call.passThrough();
    }
  });
  await title.click();
  await expect(drawer.getByText('このストーリーを読み込めませんでした。')).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'もう一度試す' })).toBeFocused();
  await drawer.getByRole('button', { name: 'もう一度試す' }).click();
  await expect(drawer.getByRole('heading', { level: 2 })).toContainText('問い合わせの一次回答を早くする');
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await unrouteOnce();

  // 消えていた（404）。閉じて、知らせ、URL から外し、木を読み直し、見出しにフォーカスを移す
  await failOperation(page, storyGet, { slug: 'aoba' }, 404, 'not_found');
  await title.click();
  await expect(drawer).toHaveCount(0);
  await expect(page).not.toHaveURL(/\?story=/);
  await expect(page.getByRole('status').filter({ hasText: 'このストーリーは見つかりません' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeFocused();
  // 下の方の行を押すたびに Playwright がスクロールし、404 の後の木の読み直しで位置が上に戻るかが実行の速さで変わる。
  // 読み直しを待ってから、フォーカスした見出しのある一番上へ戻す（#491）
  await waitForSettled(page);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
});

test('日付の入力が途中までしか打たれていなければ、引き出しの期日の欄に知らせて送らない', async ({ page }) => {
  await createWorkspace(page, '日付ワークスペース');
  await addStoryRow(page, '期日を入れる');
  await page.getByRole('link', { name: '期日を入れる', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: '期日を入れる', exact: true });
  let requests = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/aoba/story-update')) requests++;
  });
  // 日付の入力は、年月日の一部だけだと value が空のまま、validity.badInput が立つ
  const due = drawer.getByLabel('期日', { exact: true });
  await due.focus();
  await page.keyboard.type('12');
  await expect(due).toHaveJSProperty('value', '');
  await due.blur();
  await expect(drawer.getByText('期日は正しい日付で入れてください')).toBeVisible();
  expect(requests).toBe(0);
});

test('期日の印: 過ぎた（赤）、今日と今週（橙）、それ以外（色なし）。今日と週の始まりは API の値', async ({ page }) => {
  // 今日と週の始まりは API が返す値で決まる。seed の期日は流した日（T）から作るので、今日を T に、
  // 週の始まりを T の前日の曜日に差し替え、今週の終わりを T+5 にする（T の曜日に関わらず同じ印になる）
  const weekStart = seedWeekStartBeforeToday();
  await rewriteOperation(page, backlogTree, { slug: 'aoba' }, (output) => ({
    ...output,
    today: seedDue(0),
    week_start: weekStart,
  }));
  await page.goto(SEED_CLIENT_WORKSPACE);
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();

  const first = storyGroup(page, 'ポイントの付与と失効を管理画面で確かめられる');
  // ストーリーの期日（T+3）は今週
  await expect(first.locator('.tree-row .chip.is-warn')).toHaveText(`今週 ${seedDueMonthDay(3)}`);
  await expect(first.locator('.tree-ratio')).toHaveText('完了 5 / 10 pt');
  await expect(first.locator('.tree-folded')).toHaveText('完了 1 件を折りたたんでいます');
  const overdue = first.locator('.entry', { hasText: '失効日の計算に月末の扱いを足す' });
  await expect(overdue.locator('.chip.is-danger')).toHaveText(`期日切れ ${seedDueMonthDay(-1)}`);
  const thisWeek = first.locator('.entry', { hasText: '失効予定のポイントを知らせる文面を決める' });
  await expect(thisWeek.locator('.chip.is-warn')).toHaveText(`今週 ${seedDueMonthDay(2)}`);

  const second = storyGroup(page, '問い合わせの一次回答を早くする');
  await expect(
    second.locator('.entry', { hasText: '一次回答のテンプレートを10件書く' }).locator('.chip.is-warn'),
  ).toHaveText('今日まで');
  await expect(second.locator('.tree-row .chip')).toHaveCount(0);

  // 親のないタスクの期日（T-3）は過ぎている
  await expect(page.locator('.entry', { hasText: '障害時の連絡手順を書く' }).locator('.chip.is-danger')).toHaveText(
    `期日切れ ${seedDueMonthDay(-3)}`,
  );

  // 今日を T-8 に替えると、ストーリーの期日（T+3）は来週以降で色なし、過ぎた期日も無い
  await rewriteOperation(page, backlogTree, { slug: 'aoba' }, (output) => ({
    ...output,
    today: seedDue(-8),
    week_start: weekStart,
  }));
  await page.reload();
  await expect(first.locator('.tree-row .chip')).toHaveText(seedDueMonthDay(3));
  await expect(first.locator('.tree-row .chip.is-warn')).toHaveCount(0);
  await expect(page.locator('.chip.is-danger')).toHaveCount(0);
});

test('完了したストーリーには「タスクを足す」の空の行を出さず、期日の印の色も付けない', async ({ page }) => {
  await rewriteOperation(page, backlogTree, { slug: 'aoba' }, (output) => ({
    ...output,
    today: seedDue(0),
    week_start: seedWeekStartBeforeToday(),
    stories: output.stories.map((story, index) =>
      index === 0 ? { ...story, completed_at: '2026-10-19T00:00:00.000Z' } : story,
    ),
  }));
  await page.goto(SEED_CLIENT_WORKSPACE);
  const done = storyGroup(page, 'ポイントの付与と失効を管理画面で確かめられる');
  await expect(done.locator('.tree-ratio')).toBeVisible();
  await expect(done.getByRole('textbox', { name: /サブタスクを足す/ })).toHaveCount(0);
  await expect(done.locator('.tree-row .chip')).toHaveText(seedDueMonthDay(3));
  await expect(done.locator('.tree-row .chip.is-warn')).toHaveCount(0);
  // もう一方のストーリーには出る
  await expect(
    storyGroup(page, '問い合わせの一次回答を早くする').getByRole('textbox', { name: /サブタスクを足す/ }),
  ).toBeVisible();
});

test('seed の社内ツール: ストーリーの行の合計と畳んだ件数が出る', async ({ page }) => {
  await page.goto(SEED_INTERNAL_WORKSPACE);
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: '足す種類' })).toBeVisible();
  const group = storyGroup(page, '勤怠の締め処理を月末にまとめて回せる');
  await expect(group.locator('.tree-ratio')).toHaveText('完了 1 / 6 pt');
  await expect(group.locator('.tree-folded')).toHaveText('完了 1 件を折りたたんでいます');
  await expect(group.locator('.entry')).toHaveCount(2);
  await expect(
    storyGroup(page, '有給の残日数を自分で確かめられる').getByText('サブタスクはまだありません'),
  ).toBeVisible();
  // ストーリーの段が先で、親のないタスクは後
  const order = await page
    .locator('.tree > .tree-group, .tree > div:not(.draft-row)')
    .evaluateAll((nodes) => nodes.map((node) => node.className));
  expect(order).toEqual(['tree-group', 'tree-group', '']);
});

test('閉じたワークスペースでは、作る操作と「タスクを足す」の空の行を出さず、ストーリーの引き出しは読み取り専用で開く', async ({
  page,
}) => {
  await rewriteOperation(page, workspaceInfo, { slug: 'aoba' }, (output) => ({
    ...output,
    closed_at: '2026-10-21T00:00:00.000Z',
  }));
  await page.goto(SEED_CLIENT_WORKSPACE);
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: /ストーリーを足す|エピックを足す/ })).toHaveCount(0);
  await expect(page.getByRole('radiogroup', { name: '足す種類' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /サブタスクを足す/ })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: /サブタスクを足す/ })).toHaveCount(0);

  await page.getByRole('link', { name: 'ポイントの付与と失効を管理画面で確かめられる', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'ポイントの付与と失効を管理画面で確かめられる', exact: true });
  await expect(drawer.getByText(/読み取りだけできます/)).toBeVisible();
  // 入力欄も、直す口も、操作の「⋯」も、完了の帯も出さない。受け入れ基準、本文、期日は文字で出す
  await expect(drawer.getByRole('textbox')).toHaveCount(0);
  await expect(drawer.getByRole('heading', { level: 2 }).getByRole('button')).toHaveCount(0);
  await expect(drawer.getByRole('button', { name: /^操作:/ })).toHaveCount(0);
  await expect(drawer.getByRole('button', { name: '完了にする' })).toHaveCount(0);
  await expect(drawer.getByText('購入の確定でポイントが付く')).toBeVisible();
  await expect(drawer.getByText('先方の運用担当が、問い合わせを受けたときに')).toBeVisible();
  await expect(drawer.locator('.props').getByText(seedDue(3))).toBeVisible();
  // リンクは読み取り専用でも開ける
  await expect(drawer.getByRole('link', { name: 'リンクを新しいタブで開く' })).toHaveAttribute(
    'href',
    'https://example.com/notes/42',
  );
});

test('狭い幅では、caret と題の押せる範囲が 44px 四方以上に広がる（見た目は変わらない）', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(SEED_CLIENT_WORKSPACE);
  const group = storyGroup(page, '問い合わせの一次回答を早くする');
  await expect(group.locator('.tree-ratio')).toBeVisible();

  // 見た目の枠の外で、44px の範囲の中の点が、そのボタンに当たる
  async function reaches(button: Locator, dx: number, dy: number): Promise<boolean> {
    return button.evaluate(
      (element, offset) => {
        // elementFromPoint は画面の外の点に null を返すので、行を画面の中へ出してから測る
        element.scrollIntoView({ block: 'center' });
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2 + offset.dx,
          rect.top + rect.height / 2 + offset.dy,
        );
        return hit !== null && element.contains(hit);
      },
      { dx, dy },
    );
  }
  const caret = group.locator('button.tree-caret');
  const title = group.getByRole('link', { name: '問い合わせの一次回答を早くする', exact: true });
  expect(await reaches(caret, 16, 0)).toBe(true);
  expect(await reaches(title, 0, -18)).toBe(true);
  // 範囲を超えた点は当たらない
  expect(await reaches(title, 0, -60)).toBe(false);
});

test('旧版でバグの下に入ったサブタスクを木で開ける', async ({ page }) => {
  await createWorkspace(page, '旧版の親を表示する');
  const parent = '日付の表示を直す';
  const child = '年月日の表示を確認する';
  await addStoryRow(page, parent);
  await addTaskRow(page, child, parent);

  // 旧版では種類の列を参照せずに親を選べた。子が残ったまま新版で読む応答を再現する。
  await rewriteOperation(page, backlogTree, { slug: 'aoba' }, (output) => ({
    ...output,
    stories: output.stories.map((story) => (story.title === parent ? { ...story, issue_type: 'bug' as const } : story)),
  }));
  await page.reload();

  const group = storyGroup(page, parent);
  const subtask = group.getByRole('link', { name: child, exact: true });
  await expect(group.getByText('バグ', { exact: true })).toBeVisible();
  await expect(subtask).toBeVisible();
  await group.getByRole('button', { name: `${parent}を閉じる` }).click();
  await expect(subtask).toBeHidden();
  await group.getByRole('button', { name: `${parent}を開く` }).click();
  await expect(subtask).toBeVisible();
});
