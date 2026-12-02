import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';
import { resetAobaMemberCapacity } from './local-d1.ts';

test('マイプロフィールから翌月の基準、稼働期間、月の上書きを保存して見直せる', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  await resetAobaMemberCapacity();
  try {
    await page.goto('/aoba/me');
    const daily = page.getByRole('region', { name: '1日の基準' });
    const period = page.getByRole('region', { name: '稼働期間' });
    const override = page.getByRole('region', { name: '月の基準の上書き' });
    const nextMonthInput = daily.getByLabel('適用を始める月（UTC）');
    await expect(nextMonthInput).toHaveValue(/^[0-9]{4}-[0-9]{2}$/);
    const nextMonth = await nextMonthInput.inputValue();
    const activeHours = /の基準は1日 8 時間/;
    await expect(daily).toContainText(activeHours);

    await daily.getByLabel('1日の時間').fill('6.5');
    await daily.getByLabel('許容幅（±%）').fill('15');
    await daily.getByRole('checkbox', { name: '金曜日', exact: true }).uncheck();
    await daily.getByRole('button', { name: '保存する' }).click();
    await expect(daily.getByRole('status')).toHaveText('保存しました。');
    const history = daily.getByRole('table', { name: '1日の基準の履歴' });
    const entry = history.getByRole('row').filter({ hasText: nextMonth });
    await expect(entry).toContainText('6.5 時間');
    await expect(entry).toContainText('±15%');
    await expect(entry).toContainText('月・火・水・木');
    await expect(daily).toContainText(activeHours);

    await period.getByLabel('稼働開始日').fill('2026-01-01');
    await period.getByLabel('稼働終了日').fill('2027-12-31');
    await period.getByRole('button', { name: '保存する' }).click();
    await expect(period.getByRole('status')).toHaveText('保存しました。');

    await override.getByLabel('月', { exact: true }).fill(nextMonth);
    await override.getByLabel('時間', { exact: true }).fill('72.5');
    await override.getByRole('button', { name: '上書きする' }).click();
    await expect(override.getByRole('listitem')).toContainText('72.5 時間');

    await page.reload();
    await expect(daily.getByLabel('1日の時間')).toHaveValue('6.5');
    await expect(daily.getByRole('checkbox', { name: '金曜日', exact: true })).not.toBeChecked();
    await expect(daily).toContainText(activeHours);
    await expect(period.getByLabel('稼働開始日')).toHaveValue('2026-01-01');
    await expect(period.getByLabel('稼働終了日')).toHaveValue('2027-12-31');
    await expect(override.getByRole('listitem')).toContainText('72.5 時間');
    await override.getByRole('button', { name: `${nextMonth}の上書きを取り消す` }).click();
    await expect(override.getByRole('status')).toHaveText('上書きを取り消しました。');
    await expect(override.getByRole('listitem')).toHaveCount(0);
  } finally {
    await resetAobaMemberCapacity();
  }
});
