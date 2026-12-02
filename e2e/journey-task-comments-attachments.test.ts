import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures.ts';
import { addTaskRow, waitForResponses } from './helpers.ts';
import { journeyTitle, openMemberBacklog } from './task-journey-fixture.ts';

test('コメントを書いてタスクに添付を上げ、読み直して同じファイルを落とす', async ({ page, baseURL }) => {
  await openMemberBacklog(page, baseURL, 'コメントと添付');
  const title = journeyTitle('確認手順を共有する');
  const comment = journeyTitle('添付の手順を確認してください');
  const filename = `${journeyTitle('確認手順')}.txt`;
  const bytes = Buffer.from('注文を開いて、確認メールの送信先を確かめる。');
  await addTaskRow(page, title);
  await page.getByRole('link', { name: title, exact: true }).click();

  const drawer = page.getByRole('dialog', { name: title, exact: true });
  const panel = drawer.getByRole('tabpanel', { name: /^コメント/ });
  await panel.getByRole('textbox', { name: 'コメントを書く' }).fill(comment);
  const posted = waitForResponses(page, '/comment-create');
  await panel.getByRole('button', { name: '送る', exact: true }).click();
  expect((await posted).ok()).toBe(true);
  await expect(panel.getByText(comment, { exact: true })).toBeVisible();

  await drawer.getByRole('button', { name: '本文を書く', exact: true }).click();
  const body = drawer.getByRole('textbox', { name: '本文', exact: true });
  const editor = body.locator('xpath=ancestor::*[@role="group"][1]');
  // アップロードに続く自動保存で、ファイルがタスクにひも付くまで待つ。
  const [uploaded, saved] = await Promise.all([
    waitForResponses(page, '/attachment-upload'),
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith('/task-update') &&
        response.request().postDataJSON()?.attachment_ids?.length > 0,
    ),
    editor.locator('input[type="file"]').setInputFiles({ name: filename, mimeType: 'text/plain', buffer: bytes }),
  ]);
  expect(uploaded.ok()).toBe(true);
  expect(saved.ok()).toBe(true);

  await page.reload();
  await expect(panel.getByText(comment, { exact: true })).toBeVisible();
  const attachments = drawer.getByRole('region', { name: '添付ファイル', exact: true });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    attachments.getByRole('link', { name: filename, exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(filename);
  expect(await readFile(await download.path())).toEqual(bytes);
});
