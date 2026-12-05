import { env } from 'cloudflare:workers';
import { expect, test } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import type { AnyOperationDefinition } from '../src/shared/operations/define.ts';
import { userTimeOffDelete, userTimeOffList, userTimeOffSet } from '../src/shared/operations/organization/index.ts';
import { USER_TIME_OFF_PAGE_SIZE } from '../src/shared/operations/organization/user-time-off.ts';
import { membershipLeave } from '../src/shared/operations/workspace/index.ts';
import { afterFirstQuery } from './auth/helpers.ts';
import { AT } from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createTarget, testEnv, type Person, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);
const full = { off_on: '2026-12-14', kind: 'full' };
const half = { off_on: '2026-12-15', kind: 'half' };

function call(target: Target, operation: AnyOperationDefinition, body: unknown = {}, caller: Person = target.member) {
  return post(app, operation, { slug: target.slug, token: caller.token, body });
}

async function ok(response: Promise<Response>) {
  const result = await response;
  expect(result.status).toBe(200);
  return result.json();
}

test('本人が終日と半日の休みを登録し、同日の区分を更新してから削除できる', async () => {
  const target = await createTarget();
  expect(await ok(call(target, userTimeOffList))).toEqual({ time_off: [] });
  expect(await ok(call(target, userTimeOffSet, full))).toEqual(full);
  expect(await ok(call(target, userTimeOffSet, half))).toEqual(half);
  expect(await ok(call(target, userTimeOffList))).toEqual({ time_off: [half, full] });

  const revised = { ...full, kind: 'half' };
  expect(await ok(call(target, userTimeOffSet, revised))).toEqual(revised);
  expect(await ok(call(target, userTimeOffList))).toEqual({ time_off: [half, revised] });
  const deletion = { off_on: full.off_on };
  expect(await ok(call(target, userTimeOffDelete, deletion))).toEqual(deletion);
  expect(await ok(call(target, userTimeOffDelete, deletion))).toEqual(deletion);
  expect(await ok(call(target, userTimeOffList))).toEqual({ time_off: [half] });
});

test('管理者は同じ組織の本人の一覧を読み書きでき、一般メンバーはほかの人に対して404になる', async () => {
  const target = await createTarget();
  const input = { user_id: target.member.userId };
  expect(await ok(call(target, userTimeOffSet, { ...input, ...full }, target.admin))).toEqual(full);
  expect(await ok(call(target, userTimeOffList, input, target.admin))).toEqual({ time_off: [full] });
  expect(await ok(call(target, userTimeOffList))).toEqual({ time_off: [full] });

  const admin = { user_id: target.admin.userId, ...half };
  for (const operation of [userTimeOffList, userTimeOffSet, userTimeOffDelete]) {
    const response = await call(target, operation, admin);
    expect(response.status).toBe(404);
    expect(await errorCodeOf(response)).toBe('not_found');
  }

  const deletion = { off_on: full.off_on };
  expect(await ok(call(target, userTimeOffDelete, { ...input, ...deletion }, target.admin))).toEqual(deletion);
  expect(await ok(call(target, userTimeOffList))).toEqual({ time_off: [] });
});

test('別の組織にある利用者の休みを管理者が操作しても404になり、元の休みは残る', async () => {
  const target = await createTarget();
  const other = await createTarget();
  await ok(call(other, userTimeOffSet, full));
  const input = { ...full, user_id: other.member.userId };

  for (const operation of [userTimeOffList, userTimeOffSet, userTimeOffDelete]) {
    const response = await call(target, operation, input, target.admin);
    expect(response.status).toBe(404);
    expect(await errorCodeOf(response)).toBe('not_found');
  }
  expect(await ok(call(other, userTimeOffList))).toEqual({ time_off: [full] });
});

test('日付の新しい順に50件ずつ読み、境目の休みを消しても続きが読める', async () => {
  const target = await createTarget();
  const db = orgDb(env, target.organization.verified);
  const userId = target.member.userId!;
  const dates = Array.from({ length: USER_TIME_OFF_PAGE_SIZE + 1 }, (_, index) =>
    new Date(Date.UTC(2030, 0, index + 1)).toISOString().slice(0, 10),
  );
  await db.batch(
    dates.map((off_on) =>
      db.statement((q) =>
        q.insertInto('user_time_off').values({ user_id: userId, off_on, kind: 'full', created_at: AT }),
      ),
    ),
  );

  const first = userTimeOffList.output.parse(await ok(call(target, userTimeOffList)));
  expect(first.time_off.map((row) => row.off_on)).toEqual(dates.slice(1).reverse());
  expect(first.next_before).toBe(dates[1]);
  const readNext = () => ok(call(target, userTimeOffList, { before: first.next_before }));
  const expected = { time_off: [{ off_on: dates[0], kind: 'full' }] };
  expect(await readNext()).toEqual(expected);
  await ok(call(target, userTimeOffDelete, { off_on: first.next_before }));
  expect(await readNext()).toEqual(expected);
});

test('入口を通った後で最後の所属を失った本人の書き込みを断る', async () => {
  const target = await createTarget();
  const userId = target.member.userId!;
  let departed = false;
  const racing = afterFirstQuery(
    testEnv,
    (sql) => sql.includes('from "memberships" as "m"'),
    async () => {
      await ok(call(target, membershipLeave, { workspace_id: target.workspace.id, user_id: userId }, target.admin));
      departed = true;
    },
  );

  const response = await post(app, userTimeOffSet, {
    slug: target.slug,
    token: target.member.token,
    body: full,
    env: racing,
  });
  expect(departed).toBe(true);
  expect(response.status).toBe(404);
  expect(await errorCodeOf(response)).toBe('not_found');
  expect(await ok(call(target, userTimeOffList, { user_id: userId }, target.admin))).toEqual({ time_off: [] });
});
