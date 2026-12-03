import type { Page } from '@playwright/test';
import { openCatalog } from './design-samples.ts';
import { expect, test } from './fixtures.ts';
import { A11Y_THEMES, applyTheme } from './helpers.ts';

// 見本（design/）の、行で直に操作する部品（空の行、チップ、「⋯」、自動保存、取り消せるトースト、「/」の小窓）を
// バックログとスプリントの見本で通す。

// 見本の木の末尾の、種類を選べる1つの空の行（#1645）。種類を選んでから、その題の欄を返す
async function treeDraft(page: Page, kind: 'epic' | 'story' | 'task') {
  await page.locator(`input[data-draft-kind][value="${kind}"]`).check({ force: true });
  return page.locator('input[data-draft="kind:root"]');
}

test('見本の近道一覧はスプリントとカタログだけにカードの3項目を出し、バックログへ混ぜない', async ({ page }) => {
  const labels = [
    '選んだカードを隣の列へ（完了のカードは左で戻す）',
    '選んだ未完了カードを列の中で動かす',
    '列の末尾の空の行に題を打ち、サブタスクを足す',
  ];
  for (const name of ['sprint.html', 'backlog.html', 'index.html', ''] as const) {
    const errors = await openCatalog(page, name);
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('?');
    const dialog = page.locator('#dialog');
    await expect(dialog).toBeVisible();
    for (const label of labels) {
      if (name === 'backlog.html') await expect(dialog.getByText(label, { exact: true })).toHaveCount(0);
      else await expect(dialog.getByText(label, { exact: true })).toBeVisible();
    }
    expect(errors).toEqual([]);
  }
});

test('見本のバックログ: 空の行に題を打って Enter で足し、続けて打てる。Esc では作らない', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  const draft = await treeDraft(page, 'task');
  await draft.fill('見本で足す一件目');
  await draft.press('Enter');
  await expect(page.locator('.entry-title', { hasText: '見本で足す一件目' })).toHaveCount(1);
  // 同じ欄に戻り、欄は空になって、続けて打てる
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue('');
  await page.keyboard.type('二件目');
  await page.keyboard.press('Enter');
  await expect(page.locator('.entry-title').filter({ hasText: /^二件目$/ })).toHaveCount(1);
  await expect(page.locator('.entry-title', { hasText: '一件目二件目' })).toHaveCount(0);
  // Esc は書きかけを消して離れ、作らない。空のまま Enter でも作らない
  const count = await page.locator('.entry-title').count();
  await page.keyboard.type('作らない題');
  await page.keyboard.press('Escape');
  await expect(draft).toHaveValue('');
  await draft.click();
  await draft.press('Enter');
  await expect(page.locator('.entry-title')).toHaveCount(count);
  expect(errors).toEqual([]);
});

test('見本のバックログ: 変換中の Enter では作らない', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  const draft = await treeDraft(page, 'task');
  await draft.fill('へんかんちゅう');
  const count = await page.locator('.entry-title').count();
  // 変換中の Enter は keyCode 229 で届く
  await draft.evaluate((el) => {
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true }),
    );
  });
  await expect(page.locator('.entry-title')).toHaveCount(count);
  await expect(draft).toHaveValue('へんかんちゅう');
  expect(errors).toEqual([]);
});

test('見本のバックログ: 「⋯」のメニューと、削除の取り消し、ストーリーの確認のダイアログ', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  const row = page.locator('.entry').first();
  const toggle = row.locator('.row-menu-btn');
  // 広い幅では行に触れるまで「⋯」は出ない
  await expect(toggle).toHaveCSS('opacity', '0');
  await row.hover();
  await expect(toggle).toHaveCSS('opacity', '1');
  await toggle.click();
  const menu = row.locator('.row-menu-btn + .row-menu-list');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(toggle).toBeFocused();

  // タスクはすぐ消え、取り消せる
  const titles = page.locator('.entry-title');
  const before = await titles.count();
  await toggle.click();
  await menu.locator('[data-task-delete]').click();
  await expect(titles).toHaveCount(before - 1);
  await expect(page.locator('#dialog')).toBeHidden();
  await page.locator('.toast-action').click();
  await expect(titles).toHaveCount(before);

  // ストーリーの行の「⋯」に削除は無く（並べ替えと親を移すだけ）、削除は題のリンクで開く引き出しの「⋯」から、確認のダイアログで行う
  const storyRow = page.locator('.tree-row.is-story').first();
  await storyRow.locator('.row-menu-btn').click();
  await expect(storyRow.locator('[data-dialog="deleteStory"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await storyRow.locator('a.tree-link').click();
  const drawer = page.locator('#drawer');
  await expect(drawer.locator('.drawer-top .chip').first()).toHaveText('ストーリー');
  await drawer.locator('.row-menu-btn').click();
  await drawer.locator('[data-dialog="deleteStory"]').click();
  await expect(page.locator('#dialog .dialog-title')).toHaveText(/削除する/);
  await expect(page.locator('#dialog .dialog-body')).toContainText(await storyRow.locator('a.tree-link').innerText());
  await page.locator('#dialog .btn.is-danger').click();
  await expect(drawer).toBeHidden();
  expect(errors).toEqual([]);
});

test('見本のバックログ: ストーリーの題のリンクで引き出しが開き、完了の帯、自動保存、前後の移動、真ん中の形が動く', async ({
  page,
}) => {
  const errors = await openCatalog(page, 'backlog.html');
  const links = page.locator('.tree-row.is-story a.tree-link');
  const first = await links.first().textContent();
  await links.first().click();
  const drawer = page.locator('#drawer');
  await expect(drawer).toBeVisible();
  // 開き方は横と真ん中だけ。前後と、受け入れ条件、本文、期日、リンク、完了の帯が出る
  // 中身はアイコンだけで、名前は aria-label と title に持つ
  const modes = drawer.locator('[data-drawer-mode]');
  await expect(modes).toHaveCount(2);
  for (const [i, [name, icon]] of [
    ['横', 'panel'],
    ['真ん中', 'centered'],
  ].entries()) {
    await expect(modes.nth(i)).toHaveAttribute('aria-label', name);
    await expect(modes.nth(i)).toHaveAttribute('title', name);
    await expect(modes.nth(i).locator(`use[href="#i-${icon}"]`)).toHaveCount(1);
  }
  await expect(drawer.locator('[data-drawer-step]')).toHaveCount(2);
  await expect(drawer.locator('#drawer-edit-title')).toHaveValue(first!);
  await expect(drawer.getByRole('textbox', { name: '受け入れ条件', exact: true })).toBeVisible();
  await expect(drawer.locator('#drawer-edit-body')).toBeVisible();
  await expect(drawer.locator('[data-drawer-due]')).toBeVisible();
  await expect(drawer.locator('#drawer-edit-link')).toBeVisible();
  // 配下の未完了のタスクが残るあいだは、完了にできず、理由を添える
  const complete = drawer.locator('[data-story-done]');
  await expect(complete).toHaveAttribute('aria-disabled', 'true');
  await expect(drawer.locator('#drawer-story-remaining')).toContainText('残り');
  // 題の自動保存は、欄を離れると木の題にも反映する
  await drawer.locator('#drawer-edit-title').fill('題を直した');
  await drawer.locator('#drawer-edit-ac').focus();
  await expect(links.first()).toHaveText('題を直した');
  // 次のストーリーへ移ると、木で次のストーリーの題が入る
  const next = await links.nth(1).textContent();
  await drawer.locator('[data-drawer-step="1"]').click();
  await expect(drawer.locator('#drawer-edit-title')).toHaveValue(next!);
  // 真ん中の形へ替えると、枠が真ん中になり、開き方の押した印も移る
  await drawer.locator('[data-drawer-mode="center"]').click();
  await expect(drawer).toHaveClass(/is-center/);
  await expect(drawer.locator('[data-drawer-mode="center"]')).toHaveAttribute('aria-pressed', 'true');
  // 閉じる
  await drawer.locator('[data-close-drawer]').click();
  await expect(drawer).toBeHidden();
  expect(errors).toEqual([]);
});

test('見本のバックログ: 幅 390px では「⋯」が常に出て 44px 四方', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openCatalog(page, 'backlog.html');
  const toggle = page.locator('.entry .row-menu-btn').first();
  await expect(toggle).toHaveCSS('opacity', '1');
  const box = await toggle.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(errors).toEqual([]);
});

test('見本の引き出し: 「編集」「保存」のボタンが無く、欄を離れると保存の状態が出る。「/」の小窓が開く', async ({
  page,
}) => {
  const errors = await openCatalog(page, 'backlog.html');
  await page.locator('a.entry-title').first().click();
  const drawer = page.locator('#drawer');
  await expect(drawer.locator('[data-drawer-input="title"]')).toBeVisible();
  // タイトル、リンク、本文、決まった欄の「編集」「保存」のボタンは無い（コメントの操作は別の流れ）
  await expect(drawer.locator('[data-drawer-edit], [data-drawer-save], [data-drawer-cancel]')).toHaveCount(0);

  const title = drawer.locator('[data-drawer-input="title"]');
  await title.fill('自動で保存するタイトル');
  await drawer.locator('[data-drawer-input="link"]').click();
  await expect(drawer.locator('[data-save-state="title"]')).toHaveText('保存しました');
  await expect(page.locator('.entry-title', { hasText: '自動で保存するタイトル' })).toHaveCount(1);

  // リンクは断られ、理由が欄の下に出て、入力は残る
  const link = drawer.locator('[data-drawer-input="link"]');
  await link.fill('ftp://example.com/spec');
  await title.click();
  await expect(drawer.locator('[data-drawer-error="link"]')).toBeVisible();
  await expect(link).toHaveValue('ftp://example.com/spec');
  // Esc は保存していない書きかけを保存した値に戻す
  await link.focus();
  await page.keyboard.press('Escape');
  await expect(link).not.toHaveValue('ftp://example.com/spec');
  await expect(drawer.locator('[data-drawer-error="link"]')).toBeHidden();

  // 「/」の小窓: 行の先頭で開き、上下で選んで Enter で入れる
  const body = drawer.locator('[data-drawer-input="body"]');
  await body.fill('');
  await body.focus();
  await page.keyboard.type('/');
  await expect(drawer.locator('.slash-menu')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(body).toHaveValue('## ');
  await page.keyboard.type('項目');
  await expect(drawer.locator('.slash-menu')).toBeHidden();

  // コメントはすぐ消え、確認のダイアログは出ない。取り消せる
  await drawer.locator('[data-comment-delete]').first().click();
  await expect(page.locator('#dialog')).toBeHidden();
  await expect(page.locator('.toast', { hasText: 'コメントを削除しました' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('見本のスプリント: 列の末尾の空の行に題を打って Enter で、その列にカードが足される', async ({ page }) => {
  const errors = await openCatalog(page, 'sprint.html');
  const draft = page.locator('input[data-draft^="col:"]').first();
  await draft.fill('列に足すカード');
  await draft.press('Enter');
  await expect(page.locator('.card-title', { hasText: '列に足すカード' })).toHaveCount(1);
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue('');
  await page.keyboard.type('次のカード');
  await page.keyboard.press('Enter');
  await expect(page.locator('.card-title').filter({ hasText: /^次のカード$/ })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('見本のスプリント: 足しても、ほかの列の空の行の書きかけは残る', async ({ page }) => {
  const errors = await openCatalog(page, 'sprint.html');
  const drafts = page.locator('input[data-draft^="col:"]');
  await drafts.nth(1).fill('書きかけ');
  await drafts.first().fill('足すカード');
  await drafts.first().press('Enter');
  await expect(page.locator('.card-title').filter({ hasText: /^足すカード$/ })).toHaveCount(1);
  await expect(drafts.first()).toHaveValue('');
  await expect(drafts.nth(1)).toHaveValue('書きかけ');
  expect(errors).toEqual([]);
});

test('見本のバックログ: 幅 390px で「⋯」を開くと、メニューが読める幅で画面の中に収まる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openCatalog(page, 'backlog.html');
  await page.locator('.entry .row-menu-btn').first().click();
  const list = page.locator('.row-menu-list:not([hidden])');
  const box = (await list.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(150);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});

test('見本のスプリント: 先頭の列のカードのメニューが、盤面に切られず画面の中に収まる', async ({ page }) => {
  const errors = await openCatalog(page, 'sprint.html');
  await page.locator('.board-col').first().locator('.card .row-menu-btn').first().click();
  const box = (await page.locator('.row-menu-list:not([hidden])').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  const viewport = page.viewportSize()!;
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  expect(errors).toEqual([]);
});

test('見本のバックログ: 続けて消した2件を古い方から取り消しても、元の並びに戻る', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  const titles = page.locator('.tree > div:has(> .entry) > .entry .entry-title');
  const before = await titles.allTextContents();
  for (let i = 0; i < 2; i++) {
    // 行を画面の上へ寄せる（木の末尾が短く、下に残った行の「⋯」のメニューが、先に出たトーストと重なるため）
    await page
      .locator('.tree > div:has(> .entry) > .entry')
      .first()
      .evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.locator('.tree > div:has(> .entry) > .entry').first().hover();
    await page.locator('.tree > div:has(> .entry) > .entry .row-menu-btn').first().click();
    // 木の末尾が短く、2件目のメニューの「削除」が先に出たトーストの下に隠れるので、当たり判定を通さず click を送る
    await page.locator('.row-menu-list:not([hidden]) [data-task-delete]').dispatchEvent('click');
  }
  await page.locator('.toast-action').first().click();
  await page.locator('.toast-action').first().click();
  expect(await titles.allTextContents()).toEqual(before);
  expect(errors).toEqual([]);
});

test('見本のバックログ: 空の行の書きかけは別の行の操作で消えず、チップを選んだ後もフォーカスが戻る', async ({
  page,
}) => {
  const errors = await openCatalog(page, 'backlog.html');
  const story = page.locator('input[data-draft^="new-story:"]').first();
  await story.fill('書きかけのA');
  const root = await treeDraft(page, 'task');
  await root.fill('Bを作る');
  await root.press('Enter');
  await expect(story).toHaveValue('書きかけのA');

  const chip = page.locator('.chip-btn.is-unset').first();
  const key = (await chip.getAttribute('data-chip-for'))!;
  await chip.click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator(`[data-chip-for="${key}"]`)).toBeFocused();
  expect(errors).toEqual([]);
});

test('見本の引き出し: 「/」の小窓は開き直すと先頭が選ばれ、キャレットを離して Enter しても本文を壊さない', async ({
  page,
}) => {
  const errors = await openCatalog(page, 'backlog.html');
  await page.locator('a.entry-title').first().click();
  const body = page.locator('#drawer [data-drawer-input="body"]');
  await body.fill('');
  await body.focus();
  await page.keyboard.type('/');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await body.fill('');
  await page.keyboard.type('/');
  await page.keyboard.press('Enter');
  await expect(body).toHaveValue('# ');

  await body.fill('A\n\nB');
  await body.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2));
  await page.keyboard.type('/');
  await expect(page.locator('#drawer .slash-menu')).toBeVisible();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await expect(body).toHaveValue('A\n/\nB\n');
  expect(errors).toEqual([]);
});

test('見本の引き出し: タイトルとリンクを保存すると、見出しと「開く」が保存した値に替わる', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  await page.locator('a.entry-title').first().click();
  const drawer = page.locator('#drawer');
  await drawer.locator('[data-drawer-input="title"]').fill('見出しも替わる');
  await drawer.locator('[data-drawer-input="title"]').press('Enter');
  await expect(drawer.locator('#drawer-title')).toHaveText('見出しも替わる');
  const link = drawer.locator('[data-drawer-input="link"]');
  await link.fill('https://example.com/new');
  await link.press('Enter');
  await expect(drawer.locator('a[data-drawer-open]')).toHaveAttribute('href', 'https://example.com/new');
  await link.fill('');
  await link.press('Enter');
  await expect(drawer.locator('a[data-drawer-open]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('見本のバックログ: 幅390pxで横送りした各チップを44px四方で押せる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openCatalog(page, 'backlog.html');
  const chips = page.locator('.tree .entry.has-attrs .entry-chips').first().locator('.chip-btn');
  await expect(chips).toHaveCount(5);
  for (const theme of A11Y_THEMES) {
    await applyTheme(page, theme);
    for (const chip of await chips.all()) {
      // 画面下に浮くタブバーと重ならない位置へ、縦と横をそれぞれ送る。
      await chip.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
      const result = await chip.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const offsets = [
          [0, 0],
          [-21, 0],
          [21, 0],
          [0, -21],
          [0, 21],
        ];
        return {
          width: r.width,
          height: r.height,
          hits: offsets.every(([x, y]) => {
            const target = document.elementFromPoint(r.left + r.width / 2 + x, r.top + r.height / 2 + y);
            return target === el || el.contains(target);
          }),
        };
      });
      expect(result.width, theme).toBeGreaterThanOrEqual(44);
      expect(result.height, theme).toBeGreaterThanOrEqual(44);
      expect(result.hits, theme).toBe(true);
    }
  }
  expect(errors).toEqual([]);
});

test('見本のバックログ: 下の行を先に、上の行を後に消し、古い方から取り消しても元の並びに戻る', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  const rows = '.tree > div:has(> .entry) > .entry';
  const titles = page.locator(`${rows} .entry-title`);
  const before = await titles.allTextContents();
  // 2 行目、1 行目の順に消す
  for (const index of [1, 0]) {
    // 行を画面の上へ寄せる（下に残った行の「⋯」のメニューが、先に出たトーストと重なるため）
    await page
      .locator(rows)
      .nth(index)
      .evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.locator(rows).nth(index).hover();
    await page.locator(`${rows} .row-menu-btn`).nth(index).click();
    // 木の末尾が短く、2件目のメニューの「削除」が先に出たトーストの下に隠れるので、当たり判定を通さず click を送る
    await page.locator('.row-menu-list:not([hidden]) [data-task-delete]').dispatchEvent('click');
  }
  await page.locator('.toast-action').first().click();
  await page.locator('.toast-action').first().click();
  expect(await titles.allTextContents()).toEqual(before);
  expect(errors).toEqual([]);
});

test('見本の引き出し: タスクの本文だけを枠なしにし、欄名に鉛筆を添える', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html?task=t1');
  const drawer = page.locator('#drawer');
  const body = drawer.locator('.field:has(#drawer-edit-body)');
  const pen = body.locator('label[for="drawer-edit-body"] use[href="#i-pen"]');
  await expect(body).toHaveClass(/is-unboxed/);
  await expect(pen).toHaveCount(1);

  for (const query of ['story=s4', 'epic_id=e1']) {
    await page.goto(`/__design-catalog/backlog.html?${query}`);
    await expect(drawer.locator('#drawer-edit-body')).toBeVisible();
    await expect(body).toHaveClass('field');
    await expect(pen).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('見本のバックログ: ?story=<ID> で、ストーリーの引き出しが直接開く', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  await page.goto('/__design-catalog/backlog.html?story=s4');
  const drawer = page.locator('#drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer.locator('#drawer-edit-title')).toHaveValue('問い合わせの一次回答を早くする');
  await expect(drawer.locator('[data-story-done]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('見本のバックログ: ストーリーの引き出しの「親を移す」は、開いているストーリーの親を移す。不正な ?story= では開かない', async ({
  page,
}) => {
  const errors = await openCatalog(page, 'backlog.html');
  const links = page.locator('.tree-row.is-story a.tree-link');
  const second = await links.nth(1).innerText();
  await links.nth(1).click();
  const drawer = page.locator('#drawer');
  await drawer.locator('.row-menu-btn').click();
  await drawer.locator('[data-dialog="moveStory"]').click();
  await expect(page.locator('#dialog .dialog-title')).toContainText(second);
  await page.locator('#dialog [data-close-dialog]').first().click();

  // 存在しない ID と Object のプロパティ名では開かず、同時に付けた ?task= は開く
  await page.goto('/__design-catalog/backlog.html?story=constructor');
  await expect(page.locator('#drawer')).toBeHidden();
  await page.goto('/__design-catalog/backlog.html?story=nope&task=t1');
  await expect(page.locator('#drawer')).toBeVisible();
  expect(errors).toEqual([]);
});

test('見本のバックログ: 配下の未完了が残るストーリーは、完了にするを押しても完了にならない', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  await page.locator('.tree-row.is-story a.tree-link').first().click();
  const drawer = page.locator('#drawer');
  await drawer.locator('[data-story-done]').click({ force: true });
  await expect(drawer.locator('.hanko')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('見本のチップ: ロックの理由、読み込み中、再試行と離脱済みの候補', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  const examples = page.locator('.attr-chip-examples');
  await examples.locator('summary').click();
  const locked = examples.locator('[data-chip-example="locked"] .chip-btn').first();
  await expect(locked).toHaveAttribute('aria-disabled', 'true');
  await expect(locked).toHaveAccessibleDescription('このサブタスクは完了になっているため、ポイントは直せません。');
  await locked.focus();
  await locked.press('Enter');
  await expect(locked).not.toHaveAttribute('aria-expanded');
  const lockedAssignee = examples.locator('[data-chip-example="locked"] .attr-chip').last().locator('.chip-btn');
  await expect(lockedAssignee).toHaveAttribute('aria-disabled', 'true');
  await expect(lockedAssignee).toHaveAccessibleDescription(
    'このサブタスクは完了になっているため、担当は替えられません。',
  );
  // ロックしたチップには押せる印（山形）を置かず、押せるチップには置く（本番の AttrChip と同じ）
  await expect(examples.locator('[data-chip-example="locked"] .chip-btn .ico')).toHaveCount(0);
  await expect(examples.locator('[data-chip-example="left"] .chip-btn')).toHaveCount(2);
  await expect(examples.locator('[data-chip-example="left"] .chip-btn > .ico')).toHaveCount(2);

  const loading = examples.locator('[data-chip-example="loading"] .attr-chip').last();
  await loading.locator('.chip-btn').click();
  await expect(loading.getByRole('menu')).toHaveAttribute('aria-busy', 'true');
  await expect(loading.getByRole('menuitem')).toHaveText('読み込んでいます');
  await page.keyboard.press('Escape');
  await expect(loading.locator('.chip-btn')).toBeFocused();

  const failed = examples.locator('[data-chip-example="failed"] .attr-chip').last();
  await failed.locator('.chip-btn').click();
  await failed.getByRole('menuitem', { name: /もう一度試す/ }).click();
  await expect(failed.getByRole('menuitemradio', { name: /離脱済み/ })).toHaveAttribute('aria-checked', 'true');
  await failed.getByRole('menuitemradio', { name: '担当なし', exact: true }).click();
  await expect(failed.locator('.chip-btn')).toBeFocused();
  await expect(failed.locator('.avatar')).toHaveCount(0);

  const left = examples.locator('[data-chip-example="left"] .attr-chip').last();
  await expect(left.locator(':scope > .avatar')).toHaveClass(/is-left/);
  await expect(left.locator('.chip-btn .avatar')).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const theme of ['simple_light', 'simple_dark']) {
  test(`見本のチップ: ${theme}、320px・文字150%で長い担当名が収まる`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    const errors = await openCatalog(page, 'backlog.html');
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
      document.documentElement.style.fontSize = '150%';
    }, theme);
    await page.locator('.attr-chip-examples summary').click();
    await page.evaluate(() => document.fonts.ready);
    const row = page.locator('[data-chip-example="long"]');
    const chip = row.locator('.attr-chip').last().locator('.chip-btn');
    const box = (await chip.boundingBox())!;
    const bounds = (await row.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(bounds.x);
    expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    const dimensions = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
    const text = await chip.locator('.chip-text').evaluate((element) => ({
      scroll: element.scrollWidth,
      client: element.clientWidth,
    }));
    expect(text.scroll).toBeGreaterThan(text.client);
    await expect(chip.locator('.ico')).toHaveCount(1);
    // 行に説明や他の属性が並んでも、包み自体を残りの幅まで縮める。
    const end = row.locator('.entry-end');
    await end.evaluate((element) => (element.style.width = '160px'));
    const endBox = (await end.boundingBox())!;
    const wrapper = (await row.locator('.attr-chip').last().boundingBox())!;
    expect(wrapper.width).toBeLessThanOrEqual(endBox.width);
    expect(wrapper.x + wrapper.width).toBeLessThanOrEqual(endBox.x + endBox.width + 1);
    expect(errors).toEqual([]);
  });
}

test('カタログの横送りの見本で属性と行の操作を選んでも、同じ見本へフォーカスが戻る', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openCatalog(page, 'index.html');
  const points = page.locator('#tree [data-chip-for="t15:pts"]');
  await expect(page.locator('[data-chip-for="t15:pts"]')).toHaveCount(1);
  await points.click();
  await page.getByRole('menuitemradio', { name: '5 pt', exact: true }).click();
  await expect(points).toHaveText('5 pt');
  await expect(points).toBeFocused();
  const menu = page.locator('#tree [data-menu-for="t15"]');
  await expect(page.locator('[data-menu-for="t15"]')).toHaveCount(1);
  await menu.click();
  await page.getByRole('menuitem', { name: '今日やる', exact: true }).click();
  await expect(menu).toBeFocused();
  expect(errors).toEqual([]);
});

test('見本のエピックとストーリー: 題だけで木に作り、引き出しで詳細を書く', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  const epicDraft = await treeDraft(page, 'epic');
  await epicDraft.fill('追加したエピック');
  await epicDraft.press('Enter');
  await expect(epicDraft).toBeFocused();
  await expect(epicDraft).toHaveValue('');
  const epic = page
    .locator('.tree-group')
    .filter({ has: page.locator('a[data-epic-id]', { hasText: '追加したエピック' }) });
  const id = await epic.locator('a[data-epic-id]').getAttribute('data-epic-id');
  const epicLink = page.locator(`a[data-epic-id="${id}"]`);
  const stableEpic = page.locator('.tree-group').filter({ has: epicLink });
  const storyDraft = epic.locator(`[data-draft="new-story:${id}"]`);
  await storyDraft.fill('配下に追加したストーリー');
  await storyDraft.press('Enter');
  await expect(storyDraft).toBeFocused();
  await expect(storyDraft).toHaveValue('');
  await expect(stableEpic.locator('a[data-story]')).toHaveText('配下に追加したストーリー');
  const rootDraft = await treeDraft(page, 'story');
  await rootDraft.fill('親なしのストーリー');
  await rootDraft.press('Enter');
  await expect(page.locator('a[data-story]', { hasText: '親なしのストーリー' })).toBeVisible();
  await epicLink.click();
  await expect(page).toHaveURL(new RegExp(`epic_id=${id}`));
  const drawer = page.locator('aside#drawer');
  await expect(drawer.locator('[data-drawer-step]')).toHaveCount(0);
  await expect(drawer.locator('[data-drawer-mode]')).toHaveCount(2);
  await expect(drawer.locator('#drawer-edit-ac')).toHaveCount(0);
  await expect(drawer.locator('#drawer-edit-body')).toHaveValue('');
  await drawer.locator('#drawer-edit-title').fill('保存したエピック');
  await drawer.locator('#drawer-edit-body').focus();
  await expect(epicLink).toHaveText('保存したエピック');
  await drawer.locator('[data-close-drawer]').click();
  await expect(page).not.toHaveURL(/epic_id=/);
  await expect(epicLink).toBeFocused();
  await stableEpic.locator('a[data-story]').click();
  await expect(drawer.locator('#drawer-edit-ac')).toHaveValue('');
  await drawer.locator('#drawer-edit-ac').fill('- 受け入れ基準');
  await drawer.locator('#drawer-edit-body').focus();
  await expect(drawer.locator('[data-save-state="ac"]')).toHaveText('保存しました');
  expect(errors).toEqual([]);
});

test('見本のエピック: URLから開き、題・期日を保存し、削除確認を引き出しに重ねる', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  await page.goto('/__design-catalog/backlog.html?epic_id=e1&keep=1');
  const drawer = page.locator('aside#drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer.locator('.drawer-top .chip')).toHaveText('エピック');
  await drawer.locator('[data-drawer-due]').fill('2027-01-10');
  await drawer.locator('#drawer-edit-body').focus();
  await expect(drawer.locator('[data-drawer-due]')).toHaveValue('2027-01-10');
  await drawer.locator('.row-menu-btn').click();
  await drawer.locator('[data-dialog="deleteEpic"]').click();
  await expect(page.locator('#dialog')).toBeVisible();
  await expect(drawer).toBeVisible();
  await page.locator('#dialog .btn.is-danger').click();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/keep=1/);
  await expect(page).not.toHaveURL(/epic_id=/);
  expect(errors).toEqual([]);
});

test('見本のエピック: 選んだエピックの詳細画面に移り、同じ引き出しを開く', async ({ page }) => {
  const errors = await openCatalog(page, 'backlog.html');
  await page.locator('a[data-epic-id="e2"]').click();
  const drawer = page.locator('aside#drawer');
  const title = await drawer.locator('#drawer-edit-title').inputValue();
  await drawer.locator('#drawer-cat').selectOption({ index: 1 });
  const category = await drawer.locator('#drawer-cat').inputValue();
  await drawer.locator('[data-drawer-due]').fill('2027-02-10');
  await drawer.locator('#drawer-edit-body').focus();
  await expect(drawer.locator('#drawer-cat')).toHaveValue(category);
  await drawer.locator('[data-epic-page]').click();
  await expect(page).toHaveURL(/epic.html\?epic=e2/);
  await expect(page.locator('h1')).toHaveText(title);
  await page.locator('a[data-epic-id="e2"]').click();
  await expect(drawer.locator('#drawer-edit-title')).toHaveValue(title);
  expect(errors).toEqual([]);
});
