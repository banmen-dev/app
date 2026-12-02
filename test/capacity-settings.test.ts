import { afterEach, describe, expect, test } from 'vitest';
import { setFixedNow } from '../src/shared/clock.ts';
import type { AnyOperationDefinition } from '../src/shared/operations/define.ts';
import {
  capacityOverrideDelete,
  capacityOverrideSet,
  capacityPeriodUpdate,
  capacitySettings,
  capacitySettingsUpdate,
} from '../src/shared/operations/organization/index.ts';
import { createApp } from '../src/server/app.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { createUser } from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createTarget, testEnv, type Person, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);
const DECEMBER = '2025-12-31T23:59:59Z';
const JANUARY = '2026-01-01T00:00:00Z';
const FEBRUARY = '2026-02-01T00:00:00Z';
const defaults = { daily_hours: 8, tolerance_percent: 12.5, working_weekdays: 62 };
const januarySettings = {
  effective_month: '2026-01',
  daily_hours: 6.5,
  tolerance_percent: 15,
  working_weekdays: 42,
};
const period = { work_start_on: '2025-12-14', work_end_on: '2026-09-30' };

afterEach(() => setFixedNow(undefined));

function call(
  target: Target,
  operation: AnyOperationDefinition,
  body: unknown = {},
  caller: Person = target.member,
  at: string = DECEMBER,
) {
  const env = { ...testEnv, PUBLIC_ORIGIN: 'http://localhost:8787', DEV_NOW: at };
  return post(app, operation, { slug: target.slug, token: caller.token, body, env });
}

async function expectOk(response: Promise<Response>) {
  const result = await response;
  expect(result.status).toBe(200);
  return result.json();
}

async function expectError(response: Promise<Response>, status: number, code: string) {
  const result = await response;
  expect(result.status).toBe(status);
  expect(await errorCodeOf(result)).toBe(code);
}

describe('積載量の基準', () => {
  test('設定が無い本人には既定の時間、許容幅、曜日と未設定の期間を返す', async () => {
    const target = await createTarget();
    expect(await expectOk(call(target, capacitySettings))).toEqual({
      current_month: '2025-12',
      next_month: '2026-01',
      current: defaults,
      next: defaults,
      history: [],
      work_start_on: null,
      work_end_on: null,
      overrides: [],
    });
  });

  test('同じ月に再度保存すると翌月の設定だけが更新され、翌月になってから適用される', async () => {
    const target = await createTarget();
    const revised = { ...januarySettings, daily_hours: 7 };
    expect(await expectOk(call(target, capacitySettingsUpdate, januarySettings))).toEqual(januarySettings);
    expect(await expectOk(call(target, capacitySettingsUpdate, revised))).toEqual(revised);
    const { effective_month: _month, ...activeSettings } = revised;
    expect(await expectOk(call(target, capacitySettings))).toMatchObject({
      current: defaults,
      next: activeSettings,
      history: [revised],
    });
    expect(await expectOk(call(target, capacitySettings, {}, target.member, JANUARY))).toMatchObject({
      current_month: '2026-01',
      next_month: '2026-02',
      current: activeSettings,
      next: activeSettings,
    });
  });

  test('月をまたいで保存しても適用済みの基準を保持し、翌月以外への書き込みを断る', async () => {
    const target = await createTarget();
    const februarySettings = { ...januarySettings, effective_month: '2026-02', daily_hours: 3 };
    const { effective_month: _january, ...januaryValues } = januarySettings;
    const { effective_month: _february, ...februaryValues } = februarySettings;
    await expectOk(call(target, capacitySettingsUpdate, januarySettings));
    await expectError(call(target, capacitySettingsUpdate, februarySettings), 409, 'conflict');
    await expectOk(call(target, capacitySettingsUpdate, februarySettings, target.member, JANUARY));
    await expectError(
      call(target, capacitySettingsUpdate, { ...januarySettings, daily_hours: 2 }, target.member, JANUARY),
      409,
      'conflict',
    );
    const state = capacitySettings.output.parse(
      await expectOk(call(target, capacitySettings, {}, target.member, FEBRUARY)),
    );
    expect(state.current).toEqual(februaryValues);
    expect(state.next).toEqual(februaryValues);
    expect(state.history).toHaveLength(2);
    expect(state.history).toEqual(expect.arrayContaining([januarySettings, februarySettings]));
    expect(await expectOk(call(target, capacitySettings, {}, target.member, JANUARY))).toMatchObject({
      current: januaryValues,
      next: februaryValues,
    });
  });

  test.each([
    { daily_hours: -0.1 },
    { daily_hours: 24.1 },
    { tolerance_percent: -0.1 },
    { tolerance_percent: 100.1 },
    { working_weekdays: 0 },
    { working_weekdays: 128 },
    { working_weekdays: 1.5 },
    { effective_month: '2026-13' },
  ])('範囲・形式に反する基準 %j は 400', async (invalid) => {
    const target = await createTarget();
    await expectError(call(target, capacitySettingsUpdate, { ...januarySettings, ...invalid }), 400, 'invalid_input');
  });
});

describe('稼働期間と月の基準の上書き', () => {
  test('稼働期間を保存して読み出せる。片端だけを消すこともできる', async () => {
    const target = await createTarget();
    expect(await expectOk(call(target, capacityPeriodUpdate, period))).toEqual(period);
    expect(await expectOk(call(target, capacitySettings))).toMatchObject(period);
    const openPeriod = { ...period, work_end_on: null };
    await expectOk(call(target, capacityPeriodUpdate, openPeriod));
    expect(await expectOk(call(target, capacitySettings))).toMatchObject(openPeriod);
  });

  test('逆順と暦に存在しない日付は 400', async () => {
    const target = await createTarget();
    await expectError(
      call(target, capacityPeriodUpdate, { work_start_on: '2026-02-01', work_end_on: '2026-01-31' }),
      400,
      'invalid_input',
    );
    await expectError(
      call(target, capacityPeriodUpdate, { work_start_on: '2026-02-29', work_end_on: null }),
      400,
      'invalid_input',
    );
  });

  test('当月と将来月を別々に上書きできる。再保存は同じ月だけを書き換え、取消で元の基準に戻る', async () => {
    const target = await createTarget();
    const current = { month: '2025-12', hours: 0 };
    const future = { month: '2026-04', hours: 53.5 };
    expect(await expectOk(call(target, capacityOverrideSet, current))).toEqual(current);
    await expectOk(call(target, capacityOverrideSet, { ...future, hours: 55 }));
    await expectOk(call(target, capacityOverrideSet, future));
    const before = capacitySettings.output.parse(await expectOk(call(target, capacitySettings)));
    expect(before.overrides).toHaveLength(2);
    expect(before.overrides).toEqual(expect.arrayContaining([current, future]));
    expect(await expectOk(call(target, capacityOverrideDelete, { month: future.month }))).toEqual({
      month: future.month,
    });
    expect(await expectOk(call(target, capacitySettings))).toMatchObject({ current: defaults, overrides: [current] });
  });

  test('過去月の上書きは時間を変えることも取り消すこともできない', async () => {
    const target = await createTarget();
    const original = { month: '2025-12', hours: 39 };
    await expectOk(call(target, capacityOverrideSet, original));
    await expectError(
      call(target, capacityOverrideSet, { ...original, hours: 50 }, target.member, JANUARY),
      409,
      'conflict',
    );
    await expectError(
      call(target, capacityOverrideDelete, { month: original.month }, target.member, JANUARY),
      409,
      'conflict',
    );
    expect(await expectOk(call(target, capacitySettings, {}, target.member, JANUARY))).toMatchObject({
      overrides: [original],
    });
  });

  test('上書きの負の時間と存在しない月は 400', async () => {
    const target = await createTarget();
    await expectError(call(target, capacityOverrideSet, { month: '2026-01', hours: -1 }), 400, 'invalid_input');
    await expectError(call(target, capacityOverrideSet, { month: '2026-99', hours: 20 }), 400, 'invalid_input');
  });
});

describe('ユーザーを指定した積載量の操作', () => {
  test('組織の管理者は同じ組織の本人の設定を読み書きでき、その変更は本人に見える', async () => {
    const target = await createTarget();
    const user_id = target.member.userId!;
    const override = { month: '2025-12', hours: 48 };
    await expectOk(call(target, capacitySettingsUpdate, { ...januarySettings, user_id }, target.admin));
    await expectOk(call(target, capacityPeriodUpdate, { ...period, user_id }, target.admin));
    await expectOk(call(target, capacityOverrideSet, { ...override, user_id }, target.admin));
    const expected = { ...period, history: [januarySettings], overrides: [override] };
    expect(await expectOk(call(target, capacitySettings, { user_id }, target.admin))).toMatchObject(expected);
    expect(await expectOk(call(target, capacitySettings, { user_id }))).toMatchObject(expected);
    expect(await expectOk(call(target, capacitySettings, {}, target.admin))).toMatchObject({
      work_start_on: null,
      work_end_on: null,
      next: defaults,
      history: [],
      overrides: [],
    });
    await expectOk(call(target, capacityOverrideDelete, { month: override.month, user_id }, target.admin));
    expect(await expectOk(call(target, capacitySettings))).toMatchObject({ overrides: [] });
  });

  test.each([
    { operation: capacitySettings, body: {} },
    { operation: capacitySettingsUpdate, body: januarySettings },
    { operation: capacityPeriodUpdate, body: period },
    { operation: capacityOverrideSet, body: { month: '2025-12', hours: 48 } },
    { operation: capacityOverrideDelete, body: { month: '2025-12' } },
  ])('$operation.name は本人以外の一般・リーダーや別組織の管理者には 404', async ({ operation, body }) => {
    const target = await createTarget();
    const other = await createTarget();
    await expectError(call(target, operation, { ...body, user_id: target.leader.userId }), 404, 'not_found');
    await expectError(
      call(target, operation, { ...body, user_id: target.member.userId }, target.leader),
      404,
      'not_found',
    );
    await expectError(
      call(target, operation, { ...body, user_id: other.member.userId }, target.admin),
      404,
      'not_found',
    );
    await expectError(
      call(target, operation, { ...body, user_id: crypto.randomUUID() }, target.admin),
      404,
      'not_found',
    );
  });

  test('組織の管理者もアカウントの無いユーザーの設定を作れない', async () => {
    const target = await createTarget();
    const pending = await createUser(target.organization, { account_id: null });
    await expectError(
      call(target, capacitySettingsUpdate, { ...januarySettings, user_id: pending.id }, target.admin),
      404,
      'not_found',
    );
  });
});
