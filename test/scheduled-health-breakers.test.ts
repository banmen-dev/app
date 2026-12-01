import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { runScheduled } from '../src/server/scheduled/index.ts';
import { isHealth } from '../src/shared/health.ts';

const MINUTE = '* * * * *';
const QUARTER_HOUR = '*/15 * * * *';
const MINUTE_MARKER = 'system/scheduled-success/minute';
const SYNC_CURSOR = 'system/sync-imports-cursor';
const INTERNAL_DETAIL = '架空の組織 ID と認証情報を含む R2 のエラー';
const app = createApp();

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

function withR2Failure(operation: 'get' | 'head' | 'put', key: string, base = env): Env {
  const ATTACHMENTS = new Proxy(base.ATTACHMENTS, {
    get(bucket, property) {
      const member: unknown = Reflect.get(bucket, property);
      if (typeof member !== 'function') return member;
      if (property !== operation) return member.bind(bucket);
      return async (objectKey: string, ...args: unknown[]) => {
        if (objectKey === key) throw new Error(INTERNAL_DETAIL);
        return Reflect.apply(member, bucket, [objectKey, ...args]);
      };
    },
  });
  return Object.assign({}, base, { ATTACHMENTS });
}

async function times(target: Env = env) {
  const response = await app.request('/api/health', {}, target);
  expect(response.status).toBe(200);
  const body: unknown = await response.json();
  if (!isHealth(body)) throw new Error('定期処理の成功時刻がある health 応答を返していない');
  expect(JSON.stringify(body)).not.toContain(INTERNAL_DETAIL);
  return body.lastScheduledSuccess;
}

function tick(cron: string, target: Env = env) {
  const controller = createScheduledController({ cron, scheduledTime: Date.now() });
  return runScheduled(controller, target);
}

test('取り込みを同じ式で実行するとき、取り込みだけが失敗した回は成功時刻を保つ', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const combined = Object.assign({}, env, { IMPORT_SYNC_CRON: MINUTE });
  await tick(MINUTE, combined);
  expect(await env.ATTACHMENTS.head(SYNC_CURSOR)).not.toBeNull();
  const previous = await times();
  expect(previous[MINUTE]).toBeTypeOf('string');
  await expect.poll(() => Date.now()).toBeGreaterThan(Date.parse(previous[MINUTE]!));

  await expect(tick(MINUTE, withR2Failure('get', SYNC_CURSOR, combined))).rejects.toThrow(
    '取り込みの定期処理に失敗した',
  );
  expect(await times()).toEqual(previous);
});

test('成功時刻の書き込みに失敗すると定期実行は失敗し、前回の時刻を保つ', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  await tick(MINUTE);
  const previous = await times();
  expect(previous[MINUTE]).toBeTypeOf('string');

  await expect(tick(MINUTE, withR2Failure('put', MINUTE_MARKER))).rejects.toThrow(
    /^定期処理の成功時刻を保存できなかった$/,
  );
  expect(error).toHaveBeenCalledWith(
    JSON.stringify({ level: 'error', job: 'scheduled-success', reason: 'write_failed', cron: MINUTE }),
  );
  expect(error).not.toHaveBeenCalledWith(expect.stringContaining(INTERNAL_DETAIL));
  expect(await times()).toEqual(previous);
});

test('R2 から読めない式は null にし、他の式の時刻を返す', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  await tick(MINUTE);
  await tick(QUARTER_HOUR);
  const previous = await times();
  expect(previous[MINUTE]).toBeTypeOf('string');
  expect(previous[QUARTER_HOUR]).toBeTypeOf('string');

  expect(await times(withR2Failure('head', MINUTE_MARKER))).toEqual({ ...previous, [MINUTE]: null });
  expect(error).toHaveBeenCalledWith(expect.stringContaining('"cron":"* * * * *"'));
  expect(error).not.toHaveBeenCalledWith(expect.stringContaining(INTERNAL_DETAIL));
});

test('R2 の読み取りが終わらない式を待ち切り、他の式の時刻を返す', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await tick(QUARTER_HOUR);
  const previous = await times();
  expect(previous[QUARTER_HOUR]).toBeTypeOf('string');
  const pending = Promise.withResolvers<R2Object | null>();
  const delayed = Object.assign({}, env, {
    ATTACHMENTS: {
      head: (key: string) => (key === MINUTE_MARKER ? pending.promise : env.ATTACHMENTS.head(key)),
    },
  });
  let received: Awaited<ReturnType<typeof times>> | undefined;
  const request = times(delayed).then((value) => {
    received = value;
  });
  try {
    await expect.poll(() => received, { timeout: 2_500 }).toEqual({ ...previous, [MINUTE]: null });
  } finally {
    pending.resolve(null);
    await request;
  }
});
