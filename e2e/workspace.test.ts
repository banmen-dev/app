// ワークスペースの作成、組織の管理の画面、ワークスペースの枠。seed のセッション（seed/sessions.ts）の Cookie で開く。
// あおば開発の管理者はミナト、一般のユーザーはハルカ。ひばり工房のワークスペースの ID は seed/data.sql の値
import type { Page } from '@playwright/test';
import { operationPath } from '../src/shared/operations/define.ts';
import { firstSteps, organizationInfo } from '../src/shared/operations/organization/index.ts';
import {
  workspaceCreate,
  workspaceInfo,
  workspaceLeaderCandidates,
  workspaceList,
} from '../src/shared/operations/workspace/index.ts';
import type { FirstStep } from '../src/shared/operations/organization/first-steps.ts';
import { expect, test } from './fixtures.ts';
import { expectFocusReturned, signIn, watchViolations } from './helpers.ts';
import { failOperation, mockOperation, routeOperation } from './operations.ts';

// この回の印。作る行の名前に混ぜる（作ったワークスペースは消せずに残るので、繰り返しとやり直しの回で名前を分ける）
function runMark(): string {
  return `${test.info().repeatEachIndex}-${test.info().retry}`;
}

// 管理の画面のワークスペースの一覧の行。変更の履歴の節もワークスペースの名前の行を持つので、節で絞る
function workspaceRow(page: Page, name: string) {
  return page.getByRole('region', { name: 'ワークスペース', exact: true }).locator('tbody tr', { hasText: name });
}

const HIBARI_WORKSPACE_ID = '019a0000-0000-7000-8000-000000000402';

test.describe('管理者（あおば開発のミナト）', () => {
  test.use({ timezoneId: 'Asia/Tokyo' });

  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL, 'admin');
  });

  test('組織の管理に、既存のワークスペースの一覧を出し、メニューに組織の管理が入る', async ({ page }) => {
    const collect = await watchViolations(page);
    await page.goto('/aoba');
    await page.getByRole('button', { name: /アカウントのメニュー$/ }).click();
    await page.locator('.account-menu-list').getByRole('link', { name: '組織の管理', exact: true }).click();
    await expect(page).toHaveURL(/\/aoba\/admin$/);
    await expect(page.getByRole('heading', { level: 1, name: '組織の管理' })).toBeVisible();
    // 見出しにフォーカスを置くのはワークスペースの画面だけ。ほかの画面の見出しは、フォーカスを受けない
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveAttribute('tabindex', /.*/);
    // 表の見出しは数だと分かる短い形。名前の列には最小幅を持たせる（ユーザーの節の表が先に並ぶので、ワークスペースの表で絞る）
    const table = page.getByRole('table', { name: 'ワークスペースの一覧' });
    await expect(table.locator('thead th').nth(1)).toHaveText('メンバー数');
    await expect(table.locator('thead th').nth(2)).toHaveText('リーダー数');
    expect(await table.locator('th.is-name').evaluate((th) => getComputedStyle(th).minWidth)).not.toBe('auto');

    const row = workspaceRow(page, '受託開発チーム');
    await expect(row.getByRole('link', { name: '受託開発チーム' })).toHaveAttribute('href', /\/aoba\/w\/019a0000-/);
    // メンバー数（リーダーを含む）、リーダー数、作った日（ワークスペースのタイムゾーン）
    await expect(row.locator('td').nth(1)).toHaveText('2');
    await expect(row.locator('td').nth(2)).toHaveText('1');
    await expect(row.locator('td').nth(3)).toHaveText('2026-10-01');
    // 別の組織のワークスペースは出ない
    await expect(page.getByRole('link', { name: '社内ツール', exact: true })).toHaveCount(0);
    expect(await collect()).toEqual([]);
  });

  test('自分をリーダーに作ると、完了の表示に替わり、「開く」でそのワークスペースの画面へ移る。作成ダイアログに言葉づかいの選択は無い', async ({
    page,
  }) => {
    const collect = await watchViolations(page);
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    // 説明文に、列と決まった欄の名前、換算、週の始まり、このブラウザのタイムゾーンを出す
    await expect(dialog.getByText(/列は「未着手、作業中、レビュー、完了」/)).toBeVisible();
    await expect(dialog.getByText(/決まった欄は「受け入れ基準」/)).toBeVisible();
    await expect(dialog.getByText(/1 ポイント = 4 時間、週の始まりは月曜、タイムゾーンは Asia\/Tokyo/)).toBeVisible();
    // 最初のリーダーの既定は自分。言葉づかいは選べない
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    await expect(dialog.getByRole('combobox').locator('option:checked')).toHaveText('ミナト');
    await expect(dialog.getByRole('radio')).toHaveCount(0);
    await expect(dialog.getByText('言葉づかい')).toHaveCount(0);
    await dialog.getByLabel('名前').fill('  保守チーム  ');
    const createdResponse = page.waitForResponse(
      (response) => new URL(response.url()).pathname === operationPath(workspaceCreate, 'aoba'),
    );
    await dialog.getByRole('button', { name: '作る' }).click();
    const created = await createdResponse;
    expect(created.ok()).toBe(true);
    const createdBody = (await created.json()) as { workspace_id: string };
    expect(createdBody).not.toHaveProperty('vocabulary');
    expect(createdBody.workspace_id).toEqual(expect.any(String));

    // 閉じずに、同じダイアログが完了の表示に替わる。作った名前（前後の空白は除く）が読め、移らない。トーストは出さない
    const done = page.getByRole('dialog', { name: 'ワークスペースを作りました' });
    await expect(done).toBeVisible();
    await expect(done.locator('.callout')).toHaveText('保守チーム');
    await expect(done.getByRole('status')).toHaveText('ワークスペースを作りました');
    await expect(done.getByRole('button', { name: '続けて作る' })).toBeVisible();
    await expect(done.getByRole('button', { name: '開く' })).toBeFocused();
    await expect(done.getByLabel('名前')).toHaveCount(0);
    await expect(page).toHaveURL(/\/aoba\/admin$/);
    await expect(page.locator('.toast')).toHaveCount(0);
    const workspaceResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === operationPath(workspaceInfo, 'aoba') &&
        response.request().method() === 'POST' &&
        response.request().postDataJSON()?.workspace_id === createdBody.workspace_id,
    );
    await done.getByRole('button', { name: '開く' }).click();
    const workspace = await workspaceResponse;
    expect(workspace.ok()).toBe(true);
    // 新規作成の保存値を画面へ渡さず、スクラムの言葉で表示する。
    expect(await workspace.json()).not.toHaveProperty('vocabulary');

    await expect(page).toHaveURL(/\/aoba\/w\/[0-9a-f-]{36}$/);
    await expect(done).toBeHidden();
    // 見出しは画面の名前（バックログ）で、ワークスペースの名前は見出しの上のパンくずに出す
    await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'パンくず' }).getByRole('link', { name: '保守チーム', exact: true }),
    ).toBeVisible();
    // 移った先の見出しにフォーカスが移る
    await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeFocused();
    // 所属しているので、所属していない印は出ない。メニューにワークスペースの節が出る
    await expect(page.getByText(/所属せず/)).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'ワークスペースの一覧' })).toContainText('保守チーム');
    // 761px 以上の左のメニューはワークスペースの見出しと切り替えだけ。機能はタブにあり、「管理」の見出しも出さない（#1514）
    await expect(page.locator('.nav-group')).toHaveText(['ワークスペース']);
    // 完了のダイアログが同じことを伝えるので、トーストは出さない
    await expect(page.getByRole('status').filter({ hasText: 'ワークスペースを作りました' })).toHaveCount(0);
    expect(await collect()).toEqual([]);

    // 一覧に出て、リーダーが1人のメンバーが1人
    await page.goto('/aoba/admin');
    const row = workspaceRow(page, '保守チーム');
    await expect(row.locator('td').nth(1)).toHaveText('1');
    await expect(row.locator('td').nth(2)).toHaveText('1');
  });

  // 自分用の組織の利用中の個数の上限（#771）。サーバーの判定（上限の拒否、終了による枠の再利用、並行操作）は test/workspace-limit.test.ts が確かめる。
  // ここは応答を書き換えて、画面の出し方だけを確かめる（自分用の組織を作ると、作った組織を後で消せないため）
  test('個数の上限で断られると、ダイアログの中に上限と今の個数が出て、閉じずに入力も残り、作った表示にはならない', async ({
    page,
  }) => {
    await failOperation(page, workspaceCreate, { slug: 'aoba' }, 409, 'workspace_limit_reached', {
      details: { used: 3, limit: 3 },
    });
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    await dialog.getByLabel('名前').fill('四つ目の置き場');
    await dialog.getByRole('button', { name: '作る' }).click();

    const alert = dialog.getByRole('alert').filter({ hasText: '自分用' });
    await expect(alert).toHaveText(
      '自分用のワークスペースは、利用中のものを3個まで使えます（今3個）。このダイアログを閉じて、この画面の一覧で今あるワークスペースを終了して枠を空けてください。',
    );
    await expect(alert).toHaveClass(/is-warn/);
    await expect(alert).not.toContainText('{');
    await expect(alert).not.toContainText('アカウントのメニュー');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('名前')).toHaveValue('四つ目の置き場');
    await expect(page.getByRole('dialog', { name: 'ワークスペースを作りました' })).toHaveCount(0);

    // やめるで閉じられる
    await dialog.getByRole('button', { name: 'やめる' }).click();
    await expect(dialog).toBeHidden();
  });

  test('上限の応答に数が無いときは、数を含まない文言を出す', async ({ page }) => {
    await failOperation(page, workspaceCreate, { slug: 'aoba' }, 409, 'workspace_limit_reached');
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    await dialog.getByLabel('名前').fill('四つ目の置き場');
    await dialog.getByRole('button', { name: '作る' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      '自分用のワークスペースは、利用中の個数が上限に達しています。このダイアログを閉じて、この画面の一覧で今あるワークスペースを終了して枠を空けてください。',
    );
  });

  for (const withDetails of [true, false]) {
    test(`今日やることからの上限拒否（件数${withDetails ? 'あり' : 'なし'}）は、閉じてからアカウントのメニューへ進む方法を案内する`, async ({
      page,
    }) => {
      await failOperation(
        page,
        workspaceCreate,
        { slug: 'aoba' },
        409,
        'workspace_limit_reached',
        withDetails ? { details: { used: 3, limit: 3 } } : {},
      );
      await mockOperation(
        page,
        firstSteps,
        { slug: 'aoba' },
        {
          role: 'admin',
          steps: [
            { key: 'became_admin', done: true, optional: false, workspace: null },
            { key: 'create_workspace', done: false, optional: false, workspace: null },
          ],
        },
      );
      await page.goto('/aoba');
      await page
        .getByRole('region', { name: '最初にやること', exact: true })
        .getByRole('button', { name: 'ワークスペースを作る' })
        .click();
      const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
      await expect(dialog.getByRole('combobox')).toBeEnabled();
      await dialog.getByLabel('名前').fill('入れ替える案件');
      await dialog.getByRole('button', { name: '作る' }).click();
      const alert = dialog.getByRole('alert');
      await expect(alert).toContainText(
        withDetails ? '利用中のものを3個まで使えます（今3個）' : '利用中の個数が上限に達しています',
      );
      await expect(alert).toContainText(
        'このダイアログを閉じて、アカウントのメニューの「組織の管理」で今あるワークスペースを終了して枠を空けてください',
      );
      await expect(alert).not.toContainText('この画面の一覧');
      await expect(alert).not.toContainText('{');
      await expect(dialog.getByLabel('名前')).toHaveValue('入れ替える案件');
    });
  }

  test('別の人をリーダーに作ると、所属していない印が出る', async ({ page }) => {
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    await expect(dialog.getByLabel('最初のリーダー')).toBeVisible();
    await expect(dialog.getByText(/列は「未着手、作業中、レビュー、完了」/)).toBeVisible();
    await expect(dialog.getByText(/決まった欄は「受け入れ基準」/)).toBeVisible();
    await expect(dialog.getByText(/1 ポイント = 4 時間/)).toBeVisible();
    await dialog.getByLabel('名前').fill('社内ツール改善');
    await dialog.getByRole('combobox').selectOption({ label: 'ハルカ' });
    await dialog.getByRole('button', { name: '作る' }).click();
    await page
      .getByRole('dialog', { name: 'ワークスペースを作りました' })
      .getByRole('button', { name: '開く' })
      .click();

    await expect(page).toHaveURL(/\/aoba\/w\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'パンくず' }).getByRole('link', { name: '社内ツール改善', exact: true }),
    ).toBeVisible();
    // ワークスペースの中の言葉はスクラム。組織の言葉（管理者）はそのまま
    await expect(page.locator('.nav-group')).toHaveText(['ワークスペース']);
    await expect(page.getByText('まだサブタスクがありません')).toBeVisible();
    // 作った管理者は所属していない。それでも画面に入れて、印が出る
    // 印は上の帯の直接の子。組織の切り替えとアカウントのボタンの中のチップ（招待、管理者）と分けて数える（#1510）
    await expect(page.locator('.topbar > .chip')).toHaveText(['所属せず管理者として開いています']);
    // 所属していない管理者にも、設定を含むすべてのタブを出す（#1514）
    await expect(page.getByRole('navigation', { name: 'ワークスペースの画面' }).getByRole('link')).toHaveText([
      '受信箱',
      'バックログ',
      'ボード',
      '計画',
      'ガント',
      '完了の記録',
      'Wiki',
      '接続',
      'メンバー',
      '設定',
    ]);

    // 画面を読み直さずにワークスペースの外へ移ると、印が消える
    await page.getByRole('button', { name: /アカウントのメニュー$/ }).click();
    await page.locator('.account-menu-list').getByRole('link', { name: '組織の管理', exact: true }).click();
    await expect(page).toHaveURL(/\/aoba\/admin$/);
    await expect(page.getByRole('button', { name: 'ワークスペースを作る' }).first()).toBeVisible();
    await expect(page.locator('.topbar > .chip')).toHaveCount(0);
  });

  test('完了の表示の「続けて作る」で、名前が空でリーダーが自分に戻った作成のフォームになり、名前の欄にフォーカスが移る', async ({
    page,
  }) => {
    const mark = runMark();
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const form = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(form.getByRole('combobox')).toBeEnabled();
    await form.getByLabel('名前').fill(`続けて作る一つ目 ${mark}`);
    await form.getByRole('combobox').selectOption({ label: 'ハルカ' });
    await form.getByRole('button', { name: '作る' }).click();

    const done = page.getByRole('dialog', { name: 'ワークスペースを作りました' });
    await expect(done.locator('.callout')).toHaveText(`続けて作る一つ目 ${mark}`);
    await done.getByRole('button', { name: '続けて作る' }).click();

    // 閉じずに作成のフォームへ戻る。名前は空、リーダーは候補を取り直して自分、フォーカスは名前の欄
    await expect(form).toBeVisible();
    await expect(form.getByLabel('名前')).toHaveValue('');
    await expect(form.getByLabel('名前')).toBeFocused();
    await expect(form.getByRole('combobox')).toBeEnabled();
    await expect(form.getByRole('combobox').locator('option:checked')).toHaveText('ミナト');
    await expect(form.getByRole('alert')).toHaveCount(0);
    await expect(page).toHaveURL(/\/aoba\/admin$/);

    // そのまま2つ目を作れる。作った2つは、閉じた後の一覧に出る
    await form.getByLabel('名前').fill(`続けて作る二つ目 ${mark}`);
    await form.getByRole('button', { name: '作る' }).click();
    await expect(done.locator('.callout')).toHaveText(`続けて作る二つ目 ${mark}`);
    await done.getByRole('button', { name: '閉じる' }).click();
    await expect(done).toBeHidden();
    await expect(workspaceRow(page, `続けて作る一つ目 ${mark}`)).toBeVisible();
    await expect(workspaceRow(page, `続けて作る二つ目 ${mark}`)).toBeVisible();
  });

  test('完了の表示を×、Esc で閉じると、今の画面に残り、作ったワークスペースが一覧に出ている。開き直すと空のフォーム', async ({
    page,
  }) => {
    const mark = runMark();
    await page.goto('/aoba/admin');
    const opener = page.getByRole('button', { name: 'ワークスペースを作る' }).first();
    const done = page.getByRole('dialog', { name: 'ワークスペースを作りました' });
    const form = page.getByRole('dialog', { name: 'ワークスペースを作る' });

    for (const how of ['×', 'Esc']) {
      const name = `閉じて残る${how} ${mark}`;
      await opener.click();
      await expect(form.getByRole('combobox')).toBeEnabled();
      // 2回目は、前に作った名前が残っていない空のフォームから始まる
      await expect(form.getByLabel('名前')).toHaveValue('');
      await form.getByLabel('名前').fill(name);
      await form.getByRole('button', { name: '作る' }).click();
      await expect(done).toBeVisible();
      if (how === '×') await done.getByRole('button', { name: '閉じる' }).click();
      else await page.keyboard.press('Escape');
      await expect(done).toBeHidden();
      await expect(page).toHaveURL(/\/aoba\/admin$/);
      await expectFocusReturned(page, opener);
      // 作ったワークスペースは一覧に出ている
      await expect(workspaceRow(page, name)).toBeVisible();
    }
  });

  test('今日やること（最初にやることの面）から作っても、同じ完了の表示になり、「続けて作る」「開く」が効く', async ({
    page,
  }) => {
    const mark = runMark();
    const admin = (key: FirstStep['key'], done: boolean, optional = false): FirstStep => ({
      key,
      done,
      optional,
      workspace: null,
    });
    await mockOperation(
      page,
      firstSteps,
      { slug: 'aoba' },
      {
        role: 'admin',
        steps: [admin('became_admin', true), admin('create_workspace', false), admin('register_holiday', false, true)],
      },
    );
    await page.goto('/aoba');
    const start = page.getByRole('region', { name: '最初にやること', exact: true });
    await start.getByRole('button', { name: 'ワークスペースを作る' }).click();
    const form = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(form.getByRole('combobox')).toBeEnabled();
    await form.getByLabel('名前').fill(`今日から作る ${mark}`);
    await form.getByRole('button', { name: '作る' }).click();

    const done = page.getByRole('dialog', { name: 'ワークスペースを作りました' });
    await expect(done.locator('.callout')).toHaveText(`今日から作る ${mark}`);
    await expect(page).toHaveURL(/\/aoba$/);
    await done.getByRole('button', { name: '続けて作る' }).click();
    await expect(form.getByLabel('名前')).toHaveValue('');
    await expect(form.getByLabel('名前')).toBeFocused();

    await form.getByLabel('名前').fill(`今日から開く ${mark}`);
    await form.getByRole('button', { name: '作る' }).click();
    await done.getByRole('button', { name: '開く' }).click();
    await expect(page).toHaveURL(/\/aoba\/w\/[0-9a-f-]{36}$/);
    await expect(
      page
        .getByRole('navigation', { name: 'パンくず' })
        .getByRole('link', { name: `今日から開く ${mark}`, exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeFocused();
  });

  test('名前が空か51字以上だと、送らずに知らせる', async ({ page }) => {
    let requests = 0;
    await routeOperation(page, workspaceCreate, { slug: 'aoba' }, (call) => {
      requests++;
      return call.passThrough();
    });
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('combobox')).toBeEnabled();

    await dialog.getByLabel('名前').fill('   ');
    await dialog.getByRole('button', { name: '作る' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('名前を入れてください');
    await expect(dialog.getByLabel('名前')).toBeFocused();

    await dialog.getByLabel('名前').fill('あ'.repeat(51));
    await dialog.getByRole('button', { name: '作る' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('名前は 50 字までです');

    // 直し始めたら、知らせを消す
    await dialog.getByLabel('名前').fill('保守チーム');
    await expect(dialog.getByRole('alert')).toHaveCount(0);

    // 見えない文字（ゼロ幅のスペース）は、サーバーも断る
    await dialog.getByLabel('名前').fill('保守\u{200B}チーム');
    await dialog.getByRole('button', { name: '作る' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      '名前に使えない文字（制御文字、ゼロ幅のスペースなど）が含まれています',
    );
    expect(requests).toBe(0);
  });

  test('送っている間は、「作る」を押しても無視し、ダイアログも閉じられず、状態を読み上げに伝え、1回しか送らない', async ({
    page,
  }) => {
    let requests = 0;
    await routeOperation(page, workspaceCreate, { slug: 'aoba' }, async (call) => {
      requests++;
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await call.passThrough();
    });
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    await dialog.getByLabel('名前').fill('二重送信の確認');
    await dialog.getByRole('button', { name: '作る' }).click();

    // disabled でなく aria-disabled。押しても何も起きない
    const submitting = dialog.getByRole('button', { name: '作っています' });
    await expect(submitting).toHaveAttribute('aria-disabled', 'true');
    await expect(submitting).not.toHaveAttribute('disabled');
    await expect(dialog.getByRole('status')).toHaveText('作っています');
    // aria-disabled のボタンは、Playwright が押せないものとして待つので、force で押す
    await submitting.click({ force: true });
    await submitting.click({ force: true });

    // やめる、×、Esc、背景のどれでも閉じない
    await dialog.getByRole('button', { name: 'やめる' }).click({ force: true });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '閉じる' }).click({ force: true });
    await expect(dialog).toBeVisible();
    // Esc は何回押しても閉じない（Chromium は、1回止めた後の Esc を止められない形で閉じるので、開き直している）
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
    }
    await page.mouse.click(4, 4);
    await expect(dialog).toBeVisible();
    // 欄は変えられず、読み上げの領域は form の外にある
    await expect(dialog.getByLabel('名前')).toBeDisabled();
    await expect(dialog.getByLabel('最初のリーダー')).toBeDisabled();
    await expect(dialog.locator('form [role="status"]')).toHaveCount(0);

    // 送り終えたら完了の表示に替わる。1回しか送っていない
    await expect(page.getByRole('dialog', { name: 'ワークスペースを作りました' })).toBeVisible();
    await expect(page).toHaveURL(/\/aoba\/admin$/);
    expect(requests).toBe(1);
  });

  test('送っている間に別の画面へ移ったら、古い応答では移り直さない', async ({ page }) => {
    await routeOperation(page, workspaceCreate, { slug: 'aoba' }, async (call) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await call.passThrough();
    });
    await page.goto('/aoba');
    await page.getByRole('button', { name: /アカウントのメニュー$/ }).click();
    await page.locator('.account-menu-list').getByRole('link', { name: '組織の管理', exact: true }).click();
    await expect(page).toHaveURL(/\/aoba\/admin$/);
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    await dialog.getByLabel('名前').fill('離れた後の応答');
    await dialog.getByRole('button', { name: '作る' }).click();
    await expect(dialog.getByRole('status')).toHaveText('作っています');

    // 部品が外れる移動（戻る）。ダイアログは閉じられなくても、ブラウザの戻るは効く
    await page.goBack();
    await page.waitForTimeout(1800);
    await expect(page).not.toHaveURL(/\/aoba\/w\//);
  });

  test('候補を読み込めないときは知らせ、「もう一度試す」は読み直している間も残り、直ったら作れる', async ({ page }) => {
    let calls = 0;
    await routeOperation(page, workspaceLeaderCandidates, { slug: 'aoba' }, async (call) => {
      calls++;
      if (calls === 1) return call.fail(500, 'internal', { message: 'x' });
      await new Promise((resolve) => setTimeout(resolve, 600));
      return call.passThrough();
    });
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('alert')).toHaveText('選べる人を読み込めませんでした');
    // 選ぶ欄は常に置き、ラベルがその欄を指す
    await expect(dialog.getByLabel('最初のリーダー')).toBeDisabled();
    await expect(dialog.getByRole('button', { name: '作る' })).toHaveAttribute('aria-disabled', 'true');

    const retry = dialog.getByRole('button', { name: 'もう一度試す' });
    await retry.click();
    // 読み直している間も、ボタンは残り、押せない。欄は読み込み中の表示になる
    const retrying = dialog.getByRole('button', { name: '読み込んでいます' });
    await expect(retrying).toHaveAttribute('aria-disabled', 'true');
    await expect(dialog.getByLabel('最初のリーダー')).toHaveAttribute('aria-busy', 'true');
    await expect(dialog.getByRole('status')).toHaveText('読み込んでいます');

    await expect(dialog.getByRole('combobox')).toBeEnabled();
    await expect(dialog.getByRole('button', { name: '作る' })).toHaveAttribute('aria-disabled', 'false');
    await expect(dialog.getByRole('button', { name: 'もう一度試す' })).toHaveCount(0);
    // 押したボタンが消えるので、選ぶ欄へフォーカスが移る
    await expect(dialog.getByRole('combobox')).toBeFocused();
  });

  test('候補を読み込めないときの欄は、理由の文を二重に出さない', async ({ page }) => {
    await failOperation(page, workspaceLeaderCandidates, { slug: 'aoba' }, 500, 'internal', { message: 'x' });
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('alert')).toHaveText('選べる人を読み込めませんでした');
    await expect(dialog.getByRole('combobox').locator('option')).toHaveText(['—']);
    await expect(dialog.getByText('選べる人を読み込めませんでした')).toHaveCount(1);
  });

  test('完了の表示の間は組織の枠を読み直さず（失敗して選べなくなるのを避ける）、閉じた後に読み直す', async ({
    page,
  }) => {
    let created = false;
    let organizationReads = 0;
    await routeOperation(page, workspaceCreate, { slug: 'aoba' }, async (call) => {
      await call.passThrough();
      created = true;
    });
    await routeOperation(page, organizationInfo, { slug: 'aoba' }, async (call) => {
      if (created) organizationReads++;
      return call.passThrough();
    });
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    // e2e-repeat は同じテストを同じ DB に繰り返すので、名前は実行ごとに変える
    const suffix = Date.now().toString(36);
    const firstName = `読み直し${suffix}`;
    await dialog.getByLabel('名前').fill(firstName);
    await dialog.getByRole('button', { name: '作る' }).click();

    const done = page.getByRole('dialog', { name: 'ワークスペースを作りました' });
    await expect(done).toBeVisible();
    // 一覧だけは作れた時点で読み直す（一覧の行が出たら、作れた直後の読み直しは終わっている）。組織の枠は、完了の表示を閉じるまで読み直さない
    await expect(page.locator('tbody tr', { hasText: firstName })).toHaveCount(1);
    expect(organizationReads).toBe(0);

    // 「続けて作る」で作成のフォームに戻っても、まだ読み直さない。2つ目を作って閉じると、1回だけ読み直す
    await done.getByRole('button', { name: '続けて作る' }).click();
    const again = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(again.getByRole('combobox')).toBeEnabled();
    await again.getByLabel('名前').fill(`${firstName}その2`);
    await again.getByRole('button', { name: '作る' }).click();
    await expect(page.getByRole('dialog', { name: 'ワークスペースを作りました' })).toBeVisible();
    expect(organizationReads).toBe(0);

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect.poll(() => organizationReads).toBe(1);
    // 読み直しが終わっても、元のボタンが残っていればフォーカスは戻したまま、失われていれば見出しにある（body には落ちない）
    await expect(page.locator('body')).not.toBeFocused();
  });

  test('「開く」で作ったワークスペースへ移り、組織の枠も読み直される', async ({ page }) => {
    let created = false;
    let organizationReads = 0;
    await routeOperation(page, workspaceCreate, { slug: 'aoba' }, async (call) => {
      await call.passThrough();
      created = true;
    });
    await routeOperation(page, organizationInfo, { slug: 'aoba' }, async (call) => {
      if (created) organizationReads++;
      return call.passThrough();
    });
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    const openedName = `開く${Date.now().toString(36)}`;
    await dialog.getByLabel('名前').fill(openedName);
    await dialog.getByRole('button', { name: '作る' }).click();
    await page
      .getByRole('dialog', { name: 'ワークスペースを作りました' })
      .getByRole('button', { name: '開く' })
      .click();

    await expect(page).toHaveURL(/\/aoba\/w\/[0-9a-f-]{36}$/);
    await expect(
      page.getByRole('navigation', { name: 'パンくず' }).getByRole('link', { name: openedName, exact: true }),
    ).toBeVisible();
    // 移る動作が組織の枠を読み直す（所属するワークスペースにも入っているので、メニューに出る）
    expect(organizationReads).toBeGreaterThanOrEqual(1);
    await expect(
      page.getByRole('list', { name: 'ワークスペースの一覧' }).getByRole('link', { name: openedName, exact: true }),
    ).toBeVisible();
  });

  test('選んだ最初のリーダーが指せなくなっていて 404 になったら、選び直しを促し、候補を取り直す', async ({ page }) => {
    let candidateCalls = 0;
    await routeOperation(page, workspaceLeaderCandidates, { slug: 'aoba' }, (call) => {
      candidateCalls++;
      return call.passThrough();
    });
    await failOperation(page, workspaceCreate, { slug: 'aoba' }, 404, 'not_found', { message: 'x' });
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    expect(candidateCalls).toBe(1);
    await dialog.getByLabel('名前').fill('選び直し');
    await dialog.getByRole('button', { name: '作る' }).click();

    await expect(dialog.getByText('選び直してください')).toBeVisible();
    await expect.poll(() => candidateCalls).toBe(2);
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    // 作れなかったので、移らず、また送れる
    await expect(page).toHaveURL(/\/aoba\/admin$/);
    await expect(dialog.getByRole('button', { name: '作る' })).toHaveAttribute('aria-disabled', 'false');
  });

  test('ブラウザのタイムゾーンが断られたら、直せない理由を伝える', async ({ page }) => {
    await failOperation(page, workspaceCreate, { slug: 'aoba' }, 400, 'invalid_input', {
      message: 'x',
      details: [{ path: 'timezone', code: 'custom', message: 'x' }],
    });
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    await dialog.getByLabel('名前').fill('タイムゾーン');
    await dialog.getByRole('button', { name: '作る' }).click();
    await expect(dialog.getByText('このブラウザのタイムゾーン（Asia/Tokyo）では作れません')).toBeVisible();
  });

  test('組織の管理の一覧を読むときにセッションが切れていたら（401）、今のパスを return_to に入れてログインへ移す', async ({
    page,
  }) => {
    await failOperation(page, workspaceList, { slug: 'aoba' }, 401, 'unauthenticated', { message: 'x' });
    await page.goto('/aoba/admin');
    await expect(page).toHaveURL(/\/login\?return_to=%2Faoba%2Fadmin$/);
  });

  test('サーバーが名前を断ったら、送り終えて欄が戻った後に、名前の欄へフォーカスを戻す', async ({ page }) => {
    await failOperation(page, workspaceCreate, { slug: 'aoba' }, 400, 'invalid_input', {
      message: 'x',
      details: [{ path: 'name', code: 'custom', message: 'x' }],
    });
    await page.goto('/aoba/admin');
    await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' });
    await expect(dialog.getByRole('combobox')).toBeEnabled();
    const nameField = dialog.getByLabel('名前');
    await nameField.fill('断られる名前');
    await dialog.getByRole('button', { name: '作る' }).click();
    await expect(nameField).toBeEnabled();
    await expect(nameField).toBeFocused();
  });

  test('存在しない ID と別の組織のワークスペースの ID は、同じ「見つからない」', async ({ page }) => {
    for (const id of ['no-such-workspace', HIBARI_WORKSPACE_ID]) {
      await page.goto(`/aoba/w/${id}`);
      await expect(page.getByRole('heading', { level: 1, name: 'ワークスペースが見つかりません' })).toBeVisible();
      await expect(page.getByText('URL が違うか、入れないワークスペースです。')).toBeVisible();
      // 組織の枠は残る
      await expect(page.locator('.nav-item', { hasText: '今日やること' })).toBeVisible();
    }
  });

  test('入れないワークスペース（403）は、「もう一度試す」を出さず、入れない案内と今日やることへ戻るリンクを出す', async ({
    page,
  }) => {
    await failOperation(page, workspaceInfo, { slug: 'aoba' }, 403, 'forbidden', { message: 'x' });
    await page.goto('/aoba/w/019a0000-0000-7000-8000-000000000401');
    await expect(page.getByRole('heading', { level: 1, name: 'ワークスペースが見つかりません' })).toBeVisible();
    await expect(page.getByText('URL が違うか、入れないワークスペースです。')).toBeVisible();
    await expect(page.getByRole('button', { name: 'もう一度試す' })).toHaveCount(0);
    await page.getByRole('link', { name: '今日やることへ' }).click();
    await expect(page).toHaveURL(/\/aoba$/);
  });

  test('応答に vocabulary が混ざっても、最初の描画からスクラムの言葉で出る', async ({ page }) => {
    // 定義に無い vocabulary を意図的に混ぜるため、出力検証を通さず生の route で返す。
    await routeOperation(page, workspaceInfo, { slug: 'aoba' }, async (call) => {
      const body = await call.fetch();
      await call.route.fulfill({ json: { ...body, vocabulary: 'game' } });
    });
    // 描画のたびに、ワークスペースの節の見出しの文字を集める。ゲームの用語（パーティ）が一度も出ない
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { __groupTexts: string[] }).__groupTexts = seen;
      new MutationObserver(() => {
        for (const group of document.querySelectorAll('.nav-group')) seen.push(group.textContent ?? '');
      }).observe(document, { childList: true, subtree: true, characterData: true });
    });
    await page.goto('/aoba/w/019a0000-0000-7000-8000-000000000401');
    await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'パンくず' }).getByRole('link', { name: '受託開発チーム', exact: true }),
    ).toBeVisible();
    const seen = await page.evaluate(() => (window as unknown as { __groupTexts: string[] }).__groupTexts);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain('パーティ');
    expect(seen).toContain('ワークスペース');
  });
});

test.describe('一般のユーザー（あおば開発のハルカ）', () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL, 'member');
  });

  test('メニューに組織の管理が出ず、/aoba/admin は「見つからない」', async ({ page }) => {
    await page.goto('/aoba');
    await expect(page.getByRole('heading', { level: 1, name: '今日やること' })).toBeVisible();
    await page.getByRole('button', { name: /アカウントのメニュー$/ }).click();
    await expect(page.locator('.account-menu-list').getByRole('link', { name: '組織の管理' })).toHaveCount(0);

    await page.goto('/aoba/admin');
    await expect(page.getByRole('heading', { level: 1, name: '画面が見つかりません' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'ワークスペースを作る' })).toHaveCount(0);
  });

  test('所属するワークスペースは開け、所属していないロールの印は出ない', async ({ page }) => {
    await page.goto('/aoba/w/019a0000-0000-7000-8000-000000000401');
    await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'パンくず' }).getByRole('link', { name: '受託開発チーム', exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/所属せず/)).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'ワークスペースの一覧' })).toContainText('受託開発チーム');
  });
});
