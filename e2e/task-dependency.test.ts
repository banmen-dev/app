import { expect, test } from './fixtures.ts';
import { addTaskRow, createWorkspace, signIn } from './helpers.ts';

test('引き出しで先に終えるタスクを付け外しし、相手側の表示と輪のエラーを読む', async ({ context, baseURL, page }) => {
  await signIn(context, baseURL, 'admin');
  await createWorkspace(page, '依存関係のワークスペース');
  await addTaskRow(page, '履歴を読む API を先に作る');
  await addTaskRow(page, '履歴を一覧にする');
  await addTaskRow(page, '履歴を確かめる');

  async function openTask(title: string) {
    await page.getByRole('link', { name: title, exact: true }).click();
    return page.getByRole('dialog', { name: title, exact: true });
  }
  async function choose(title: string, query = title) {
    await page.getByRole('button', { name: '先に終えるサブタスクを選ぶ' }).click();
    const picker = page.getByRole('dialog', { name: '先に終えるサブタスクを選ぶ', exact: true });
    await picker.getByLabel('サブタスクの題', { exact: true }).fill(query);
    await picker.getByRole('button', { name: '探す', exact: true }).click();
    await picker.getByLabel('候補', { exact: true }).selectOption({ label: `${title}（未完了）` });
    await picker.getByRole('button', { name: '付ける', exact: true }).click();
    return picker;
  }

  const waiting = await openTask('履歴を一覧にする');
  const dependencies = waiting.getByRole('region', { name: 'サブタスクの前後関係' });
  const picker = await choose('履歴を読む API を先に作る');
  await expect(picker).toBeHidden();
  await expect(dependencies.getByRole('listitem').filter({ hasText: '履歴を読む API を先に作る' })).toBeVisible();

  await waiting.getByRole('button', { name: '閉じる', exact: true }).click();
  const prior = await openTask('履歴を読む API を先に作る');
  const reverse = prior.getByRole('region', { name: 'サブタスクの前後関係' });
  await expect(reverse.getByRole('listitem').filter({ hasText: '履歴を一覧にする' })).toBeVisible();

  await choose('履歴を一覧にする', '履歴');
  await expect(picker.getByRole('alert')).toContainText('互いの完了を待つ');
  await picker.getByLabel('候補', { exact: true }).selectOption({ label: '履歴を確かめる（未完了）' });
  await expect(picker.getByRole('alert')).toHaveCount(0);
  await picker.getByRole('button', { name: 'やめる', exact: true }).click();
  await reverse.getByRole('button', { name: '「履歴を一覧にする」との関係を外す' }).click();
  await expect(reverse.getByRole('listitem').filter({ hasText: '履歴を一覧にする' })).toHaveCount(0);
});
