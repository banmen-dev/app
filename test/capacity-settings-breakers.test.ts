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
import { orgDb } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { afterFirstQuery } from './auth/helpers.ts';
import { createMembership, createUser } from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createTarget, testEnv, type Person, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);
const FEBRUARY = '2026-02-14T12:00:00Z';
const MARCH = '2026-03';
const fixedClockEnv: Env = Object.assign({}, testEnv, {
  PUBLIC_ORIGIN: 'http://localhost:8787',
  DEV_NOW: FEBRUARY,
});
const hours = { daily_hours: 6, tolerance_percent: 20, working_weekdays: 62 };

afterEach(() => setFixedNow(undefined));

function call(
  target: Target,
  operation: AnyOperationDefinition,
  body: unknown = {},
  caller: Person = target.member,
  env: Env = fixedClockEnv,
) {
  return post(app, operation, { slug: target.slug, token: caller.token, body, env });
}

async function settings(target: Target, caller?: Person) {
  const response = await call(target, capacitySettings, {}, caller);
  expect(response.status).toBe(200);
  return capacitySettings.output.parse(await response.json());
}

describe('積載量の基準の並行実行と再送', () => {
  test('翌月の設定を同時に保存しても、保存された全項目はどちらか一方の入力と一致する', async () => {
    const target = await createTarget();
    const first = { effective_month: MARCH, ...hours };
    const second = { effective_month: MARCH, daily_hours: 7.5, tolerance_percent: 10, working_weekdays: 42 };
    const replies = await Promise.all([
      call(target, capacitySettingsUpdate, first),
      call(target, capacitySettingsUpdate, { ...second, user_id: target.member.userId }, target.admin),
    ]);
    expect(replies.map((reply) => reply.status)).toEqual([200, 200]);
    expect(await Promise.all(replies.map((reply) => reply.json()))).toEqual([first, second]);
    const saved = await settings(target);
    expect(saved.history).toHaveLength(1);
    expect([first, second]).toContainEqual(saved.history[0]);
    expect(saved.history[0]).toMatchObject(saved.next);
    expect(saved.current).toEqual({ daily_hours: 8, tolerance_percent: 12.5, working_weekdays: 62 });
  });

  test('同じ月の上書きを同時に取り消しても両方成功し、別の月の上書きが残る', async () => {
    const target = await createTarget();
    const retained = { month: '2026-04', hours: 73 };
    for (const override of [{ month: MARCH, hours: 28 }, retained]) {
      expect((await call(target, capacityOverrideSet, override)).status).toBe(200);
    }
    const remove = { month: MARCH };
    const replies = await Promise.all([
      call(target, capacityOverrideDelete, remove),
      call(target, capacityOverrideDelete, { ...remove, user_id: target.member.userId }, target.admin),
    ]);
    expect(replies.map((reply) => reply.status)).toEqual([200, 200]);
    expect(await Promise.all(replies.map((reply) => reply.json()))).toEqual([remove, remove]);
    expect((await settings(target)).overrides).toEqual([retained]);
  });
});

describe('積載量の基準の権限をデータの読み書き時点で確認する', () => {
  test.each([
    { operation: capacitySettings, input: {} },
    { operation: capacitySettingsUpdate, input: { ...hours, effective_month: MARCH } },
    { operation: capacityPeriodUpdate, input: { work_start_on: '2026-03-01', work_end_on: null } },
    { operation: capacityOverrideSet, input: { month: MARCH, hours: 90 } },
    { operation: capacityOverrideDelete, input: { month: MARCH } },
  ])('$operation.name は入場時の権限確認の直後に管理者権限を外されると 404', async ({ operation, input }) => {
    const target = await createTarget();
    expect((await call(target, capacityOverrideSet, { month: MARCH, hours: 60 })).status).toBe(200);
    const before = await settings(target);
    const db = orgDb(testEnv, target.organization.verified);
    let demoted = false;
    const env = afterFirstQuery(
      fixedClockEnv,
      (sql) => sql.startsWith('select "id", "is_admin", "disabled_at", "credentials_not_before" from "users"'),
      async () => {
        await db.batch([
          db.statement((q) =>
            q
              .updateTable('users')
              .set({ is_admin: 0 })
              .where('id', '=', target.admin.userId!)
              .where('organization_id', '=', target.organization.id),
          ),
        ]);
        demoted = true;
      },
    );
    const reply = await call(target, operation, { ...input, user_id: target.member.userId }, target.admin, env);
    expect(demoted).toBe(true);
    expect(reply.status).toBe(404);
    expect(await errorCodeOf(reply)).toBe('not_found');
    expect(await settings(target)).toEqual(before);
  });

  test('同じアカウントが2つの組織に属しても、月の上書きは組織ごとのユーザーに分かれる', async () => {
    const a = await createTarget();
    const b = await createTarget();
    const account = a.member;
    const userInB = await createUser(b.organization, {
      account_id: account.accountId,
      login_provider: account.login.provider,
      login_subject: account.login.subject,
    });
    await createMembership(b.organization, b.workspace.id, userInB.id, { role: 'member' });
    const memberInB = { ...account, userId: userInB.id };

    const overrideA = { month: MARCH, hours: 44 };
    const overrideB = { month: MARCH, hours: 66 };
    expect((await call(a, capacityOverrideSet, overrideA, account)).status).toBe(200);
    expect((await call(b, capacityOverrideSet, overrideB, memberInB)).status).toBe(200);

    const wrongOrganization = await call(b, capacitySettings, { user_id: account.userId }, memberInB);
    expect(wrongOrganization.status).toBe(404);
    expect(await errorCodeOf(wrongOrganization)).toBe('not_found');
    expect((await settings(a, account)).overrides).toEqual([overrideA]);
    expect((await settings(b, memberInB)).overrides).toEqual([overrideB]);
  });
});
