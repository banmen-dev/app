import { env } from 'cloudflare:workers';
import { expect, test } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { capacityPeriodUpdate, capacitySettings } from '../src/shared/operations/organization/index.ts';
import { AT } from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createTarget } from './operations/world.ts';

const app = createApp(implementedOperations);

test('月の上書きは新しい順に50件ずつ読み、削除済みのカーソルからも月で続けられる', async () => {
  const target = await createTarget();
  const db = orgDb(env, target.organization.verified);
  const userId = target.member.userId!;
  const months = Array.from({ length: 51 }, (_, index) => new Date(Date.UTC(2030, index, 1)).toISOString().slice(0, 7));
  await db.batch(
    months.map((month) =>
      db.statement((q) =>
        q
          .insertInto('user_monthly_overrides')
          .values({ user_id: userId, month, hours: 40, created_at: AT, updated_at: AT }),
      ),
    ),
  );
  const read = async (overrides_before?: string) => {
    const result = await post(app, capacitySettings, {
      slug: target.slug,
      token: target.member.token,
      body: { overrides_before },
    });
    expect(result.status).toBe(200);
    return capacitySettings.output.parse(await result.json());
  };

  const first = await read();
  expect(first.overrides.map((row) => row.month)).toEqual(months.slice(1).reverse());
  expect(first.next_overrides_before).toBe(months[1]);
  await db.batch([
    db.statement((q) =>
      q.deleteFrom('user_monthly_overrides').where('user_id', '=', userId).where('month', '=', months[1]!),
    ),
  ]);
  const second = await read(first.next_overrides_before);
  expect(second.overrides).toEqual([{ month: months[0], hours: 40 }]);
  expect(second).not.toHaveProperty('next_overrides_before');
  expect(await read()).not.toHaveProperty('next_overrides_before');
});

test('西暦0年は稼働期間の新しい入力で断り、既存の日付はそのまま読める', async () => {
  const target = await createTarget();
  const db = orgDb(env, target.organization.verified);
  const date = '0000-12-31';
  const rejected = await post(app, capacityPeriodUpdate, {
    slug: target.slug,
    token: target.member.token,
    body: { work_start_on: date, work_end_on: null },
  });
  expect(rejected.status).toBe(400);
  expect(await errorCodeOf(rejected)).toBe('invalid_input');

  await db.batch([
    db.statement((q) =>
      q
        .updateTable('users')
        .set({ work_start_on: date })
        .where('id', '=', target.member.userId!)
        .where('organization_id', '=', db.organizationId),
    ),
  ]);
  const result = await post(app, capacitySettings, { slug: target.slug, token: target.member.token });
  expect(result.status).toBe(200);
  expect(capacitySettings.output.parse(await result.json()).work_start_on).toBe(date);
});
