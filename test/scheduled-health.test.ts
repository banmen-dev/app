import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, test, vi } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { envWithD1Hooks } from '../src/server/db/testing.ts';
import { runScheduled } from '../src/server/scheduled/index.ts';

const EVERY_MINUTE = '* * * * *';
const EVERY_QUARTER_HOUR = '*/15 * * * *';
const EVERY_HOUR = '0 * * * *';
const CRONS = [EVERY_MINUTE, EVERY_QUARTER_HOUR, EVERY_HOUR] as const;
const ISO_UTC_MILLISECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const app = createApp();

async function readSuccessTimes() {
  const response = await app.request('/api/health', {}, env);
  expect(response.status).toBe(200);
  const body = await response.json<Record<string, unknown>>();
  // 認証情報や組織の情報は、認証なしで読めるこの応答に含めない。
  expect(body).toEqual({
    status: 'ok',
    database: 'ok',
    credentialKeys: 'ok',
    version: 'dev',
    lastScheduledSuccess: expect.any(Object),
  });
  const times = body.lastScheduledSuccess as Record<(typeof CRONS)[number], string | null>;
  expect(Object.keys(times).sort()).toEqual([...CRONS].sort());
  return times;
}

function tick(cron: string, scheduledTime: number, target: Env = env) {
  return runScheduled(createScheduledController({ cron, scheduledTime }), target);
}

test('成功した式の時刻だけが進み、式の中の仕事が失敗した回は前回の時刻を保つ', async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const minute = 60_000;
    const scheduledTime = Math.floor(Date.now() / (60 * minute)) * (60 * minute) - 60 * minute;
    let before = await readSuccessTimes();
    expect(before).toEqual({ [EVERY_MINUTE]: null, [EVERY_QUARTER_HOUR]: null, [EVERY_HOUR]: null });

    for (const cron of CRONS) {
      const startedAt = Date.now();
      await tick(cron, scheduledTime);
      const after = await readSuccessTimes();
      expect(after).toEqual({ ...before, [cron]: expect.stringMatching(ISO_UTC_MILLISECONDS) });
      expect(Date.parse(after[cron]!)).toBeGreaterThanOrEqual(startedAt);
      expect(Date.parse(after[cron]!)).toBeLessThanOrEqual(Date.now());
      before = after;
    }

    const lastMinuteSuccess = Date.parse(before[EVERY_MINUTE]!);
    await expect.poll(() => Date.now()).toBeGreaterThan(lastMinuteSuccess);
    await tick(EVERY_MINUTE, scheduledTime + minute);
    const afterNextMinute = await readSuccessTimes();
    expect(afterNextMinute).toEqual({ ...before, [EVERY_MINUTE]: expect.stringMatching(ISO_UTC_MILLISECONDS) });
    expect(Date.parse(afterNextMinute[EVERY_MINUTE]!)).toBeGreaterThan(lastMinuteSuccess);

    const failing = envWithD1Hooks(env, {
      beforeBatch(sqls) {
        if (sqls.some((sql) => sql.startsWith('delete from "sessions"'))) throw new Error('架空のセッション掃除の失敗');
      },
    });
    await expect(tick(EVERY_MINUTE, scheduledTime + 2 * minute, failing)).rejects.toThrow('sessions');
    expect(await readSuccessTimes()).toEqual(afterNextMinute);
  } finally {
    vi.restoreAllMocks();
  }
});
