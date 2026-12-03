import { env } from 'cloudflare:workers';
import { afterEach, expect, test, vi } from 'vitest';
import { monthIn, startOfDayIn } from '../src/shared/clock.ts';
import {
  workspaceClose,
  workspacePointRateList,
  workspacePointRateSet,
} from '../src/shared/operations/workspace/index.ts';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { envWithD1Hooks } from '../src/server/db/testing.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { createWorkspacePointRate } from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, type Target, testEnv, withNewSession } from './operations/world.ts';

const app = createApp(implementedOperations);
const initial = { effective_month: '2026-10', hours_per_point: 4 };
let requestEnv = testEnv;

afterEach(() => {
  requestEnv = testEnv;
  vi.useRealTimers();
});

function setTime(iso: string) {
  vi.setSystemTime(new Date(iso));
  requestEnv = Object.assign({}, testEnv, { PUBLIC_ORIGIN: 'http://localhost:8787', DEV_NOW: iso });
}

async function setup() {
  const target = await createTarget();
  await createWorkspacePointRate(target.organization, target.workspace.id, initial);
  vi.useFakeTimers({ toFake: ['Date'] });
  setTime('2026-11-30T14:59:59Z');
  return target;
}

function read(target: Target, token = target.leader.token) {
  return post(app, workspacePointRateList, {
    slug: target.slug,
    token,
    env: requestEnv,
    body: { workspace_id: target.workspace.id },
  });
}

function save(target: Target, month: string, hours: number, options: { token?: string; env?: Env } = {}) {
  return post(app, workspacePointRateSet, {
    slug: target.slug,
    token: target.leader.token,
    env: requestEnv,
    body: { workspace_id: target.workspace.id, effective_month: month, hours_per_point: hours },
    ...options,
  });
}

async function logs(target: Target) {
  const db = orgDb(env, target.organization.verified);
  return db.rows(
    db.statement((q) =>
      q
        .selectFrom('change_logs')
        .select(['actor_user_id', 'changes_json'])
        .where('organization_id', '=', db.organizationId)
        .where('workspace_id', '=', target.workspace.id)
        .where('entity_type', '=', 'workspace')
        .where('action', '=', 'update')
        .orderBy('created_at'),
    ),
  );
}

test('リーダーが予約した比率はワークスペースの月初に適用され、以前の比率は履歴に残る', async () => {
  const target = await setup();
  const december = { effective_month: '2026-12', hours_per_point: 2.5 };
  const january = { effective_month: '2027-01', hours_per_point: 7 };
  expect((await save(target, december.effective_month, december.hours_per_point)).status).toBe(200);
  expect(
    (await save(target, january.effective_month, january.hours_per_point, { token: target.admin.token })).status,
  ).toBe(200);

  expect(await (await read(target)).json()).toEqual({
    current_month: '2026-11',
    next_month: '2026-12',
    current: initial,
    history: [january, december, initial],
  });

  setTime('2026-11-30T15:00:00Z');
  expect(await (await read(target)).json()).toEqual({
    current_month: '2026-12',
    next_month: '2027-01',
    current: december,
    history: [january, december, initial],
  });
  for (const month of ['2026-10', '2026-11', '2026-12']) {
    const response = await save(target, month, 10);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { details: { reason: 'point_rate_month_started' } } });
  }

  setTime('2026-12-31T15:00:00Z');
  const renewed = await withNewSession(target.leader);
  expect(await (await read(target, renewed.token)).json()).toMatchObject({
    current: january,
    history: [january, december, initial],
  });
  expect(await logs(target)).toHaveLength(2);
});

test('未来の同じ月は更新でき、同じ値の再送は変更の履歴を増やさない', async () => {
  const target = await setup();
  const month = '2026-12';
  expect((await save(target, month, 5)).status).toBe(200);
  setTime('2026-11-30T14:59:59.500Z');
  expect((await save(target, month, 5.5)).status).toBe(200);
  expect((await save(target, month, 5.5)).status).toBe(200);
  const audit = await logs(target);
  const first = { effective_month: month, hours_per_point: 5 };
  const last = { effective_month: month, hours_per_point: 5.5 };
  expect(audit.map((row) => [row.actor_user_id, JSON.parse(row.changes_json!)])).toEqual([
    [target.leader.userId, { point_rate: [null, first] }],
    [target.leader.userId, { point_rate: [first, last] }],
  ]);
  expect(await (await read(target)).json()).toMatchObject({ history: [last, initial] });
});

test('別の書き込みが読み取り直後に同じ月を変えた場合は二重に記録しない', async () => {
  const target = await setup();
  const racing = envWithD1Hooks(requestEnv, {
    afterQuery: async (sql) => {
      if (!sql.includes('left join "workspace_point_rates"')) return;
      expect((await save(target, '2026-12', 6)).status).toBe(200);
    },
  });
  expect((await save(target, '2026-12', 8, { env: racing })).status).toBe(409);
  expect(await (await read(target)).json()).toMatchObject({
    history: [{ effective_month: '2026-12', hours_per_point: 6 }, initial],
  });
  expect(await logs(target)).toHaveLength(1);
});

test('存在しない月や正でない時間を受け付けない', async () => {
  const target = await setup();
  expect((await save(target, '2026-13', 4)).status).toBe(400);
  expect((await save(target, '2026-12', 0)).status).toBe(400);
  expect((await save(target, '2026-12', -2)).status).toBe(400);
  expect(await logs(target)).toEqual([]);
});

test('アプリ側の読み取りから D1 が書く間に適用が始まった月には書けない', async () => {
  const target = await createTarget();
  const timezone = 'Asia/Tokyo';
  const month = monthIn(timezone, new Date());
  const startsAt = startOfDayIn(timezone, `${month}-01`);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(startsAt.getTime() - 1);

  expect((await save(target, month, 6)).status).toBe(409);
  expect(await (await read(target)).json()).toMatchObject({ history: [] });
  expect(await logs(target)).toEqual([]);
});

test('書く前に終了したワークスペースは、履歴を読めるが比率は変更できない', async () => {
  const target = await setup();
  const racing = envWithD1Hooks(requestEnv, {
    afterQuery: async (sql) => {
      if (!sql.includes('left join "workspace_point_rates"')) return;
      const closed = await post(app, workspaceClose, {
        slug: target.slug,
        token: target.admin.token,
        env: requestEnv,
        body: { workspace_id: target.workspace.id },
      });
      expect(closed.status).toBe(200);
    },
  });
  for (const env of [racing, requestEnv]) {
    const response = await save(target, '2026-12', 6, { env });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'workspace_closed' } });
  }
  const response = await read(target);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ current: initial, history: [initial] });
  expect(await logs(target)).toEqual([]);
});
