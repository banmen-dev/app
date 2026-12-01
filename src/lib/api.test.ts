// 画面から操作を呼ぶ口（src/lib/api.ts の callOperation）の、応答が返らないときの打ち切り（#1039）。
// 読み取りは上限で通信の失敗（status 0）にし、書き込みは打ち切らない
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { READ_TIMEOUT_MS, callOperation } from './api.ts';
import { get } from 'svelte/store';
import { APP_VERSION_HEADER } from '../shared/app-version.ts';
import { appVersionMismatch, initAppVersion } from './app-version.ts';
import { connectionScopeCandidates } from '../shared/operations/connection/connection-scope-candidates.ts';
import { defineOperation } from '../shared/operations/define.ts';
import { resolveGithubUser } from '../shared/operations/operator/resolve-github-user.ts';
import { inviteeResolve } from '../shared/operations/workspace/invitee-resolve.ts';

const readOperation = defineOperation({
  name: 'timeout-read',
  description: '打ち切りを確かめる読み取り',
  mode: 'read',
  permission: 'organization',
  input: z.object({}),
  output: z.object({ value: z.string() }),
});

const longReadOperation = defineOperation({
  name: 'timeout-long-read',
  description: '長い上限を持つ読み取り',
  mode: 'read',
  permission: 'organization',
  clientTimeoutMs: 30_000,
  input: z.object({}),
  output: z.object({ value: z.string() }),
});

const writeOperation = defineOperation({
  name: 'timeout-write',
  description: '打ち切らない書き込み',
  mode: 'write',
  permission: 'organization',
  input: z.object({}),
  output: z.object({ value: z.string() }),
});

const scope = { slug: 'aoba' };

describe('API と画面の版', () => {
  afterEach(() => initAppVersion('dev'));

  async function read(apiVersion: string | null, status = 200) {
    const fetcher = async () =>
      Response.json(
        { value: '応答' },
        { status, headers: apiVersion === null ? undefined : { [APP_VERSION_HEADER]: apiVersion } },
      );
    return callOperation(readOperation, {}, { ...scope, fetcher });
  }

  test.each<[string, string | null]>([
    ['v1', 'v1'],
    ['v1', null],
    ['v1', 'dev'],
    ['dev', 'v2'],
  ])('画面が %s、API が %s のときは案内を出さない', async (pageVersion, apiVersion) => {
    initAppVersion(pageVersion);
    expect(await read(apiVersion)).toEqual({ ok: true, data: { value: '応答' } });
    expect(get(appVersionMismatch)).toBe(false);
  });

  test('失敗の応答でも違う版を検知し、その後に同じ版が届いても案内を残す', async () => {
    initAppVersion('v1');
    expect(await read('v2', 404)).toEqual({ ok: false, status: 404, error: null });
    expect(get(appVersionMismatch)).toBe(true);
    await read('v1');
    expect(get(appVersionMismatch)).toBe(true);
  });
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

// signal が中断されるまで返らない fetch。signal が渡らなければ永遠に返らない
function hangingFetch(): typeof fetch {
  return ((_path: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    })) as typeof fetch;
}

// 頭（status）は返すが、本文が signal の中断まで届かない fetch
function stalledBodyFetch(): typeof fetch {
  return ((_path: string | URL | Request, init?: RequestInit) => {
    const stream = new ReadableStream<Uint8Array>({
      start(stream) {
        init?.signal?.addEventListener('abort', () => stream.error(init.signal?.reason));
      },
    });
    return Promise.resolve(new Response(stream, { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }) as typeof fetch;
}

// 結果が出たかを、待たずに覗く
function track<T>(promise: Promise<T>): { settled: () => boolean; result: Promise<T> } {
  let settled = false;
  void promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  return { settled: () => settled, result: promise };
}

describe('読み取りの打ち切り', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('既定の上限（10 秒）を過ぎても返らなければ、通信の失敗（status 0）にする', async () => {
    const call = track(callOperation(readOperation, {}, { ...scope, fetcher: hangingFetch() }));
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1);
    expect(call.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(call.result).resolves.toEqual({ ok: false, status: 0, error: null });
  });

  test('頭は返っても本文が届かなければ、応答の status ではなく通信の失敗にする', async () => {
    const call = track(callOperation(readOperation, {}, { ...scope, fetcher: stalledBodyFetch() }));
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    await expect(call.result).resolves.toEqual({ ok: false, status: 0, error: null });
  });

  test('定義に長い上限があれば、既定の 10 秒では切らず、その上限で切る', async () => {
    const call = track(callOperation(longReadOperation, {}, { ...scope, fetcher: hangingFetch() }));
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    expect(call.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000 - READ_TIMEOUT_MS);
    await expect(call.result).resolves.toEqual({ ok: false, status: 0, error: null });
  });

  test('上限の内に返った応答は、そのまま返し、後でタイマーが切れても変わらない', async () => {
    const fetcher = vi.fn(async () => jsonResponse({ value: '届いた' }));
    const result = await callOperation(readOperation, {}, { ...scope, fetcher });
    expect(result).toEqual({ ok: true, data: { value: '届いた' } });
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 2);
    expect(init.signal?.aborted).toBe(false);
  });
});

describe('書き込みは打ち切らない', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('10 秒を大きく過ぎても待ち続け、遅れて返った応答をそのまま返す', async () => {
    let respond: (res: Response) => void = () => {};
    // 呼び出しの引数（中断の口が渡らないこと）は mock.calls で確かめる
    const fetcher = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          respond = resolve;
        }),
    );
    const call = track(callOperation(writeOperation, {}, { ...scope, fetcher }));
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 6);
    expect(call.settled()).toBe(false);
    // 中断の口を渡さない
    expect(fetcher.mock.calls[0]?.[1]?.signal).toBeUndefined();
    respond(jsonResponse({ value: '保存した' }));
    await expect(call.result).resolves.toEqual({ ok: true, data: { value: '保存した' } });
  });
});

// 外（GitHub）に問い合わせる読み取りは、サーバーが自分の上限で 503 を返すまで画面が待つ。
// 画面が先に切ると、GitHub に届かないのに「サーバーに届かない」と出るため
describe('外に問い合わせる読み取りの上限', () => {
  test('リポジトリの候補は、サーバーの締め切り（60 秒）と 1 回分の問い合わせ（10 秒）より長く待つ', () => {
    expect(connectionScopeCandidates.clientTimeoutMs).toBeGreaterThan(60_000 + 10_000);
  });

  test.each([
    ['招待する人の確認', inviteeResolve],
    ['運用者の GitHub ユーザーの確認', resolveGithubUser],
  ])('%sは、サーバーの GitHub への問い合わせの上限（10 秒）より長く待つ', (_label, definition) => {
    expect(definition.clientTimeoutMs).toBeGreaterThan(10_000);
  });
});

describe('定義の上限の欄', () => {
  test('write の操作には付けられない', () => {
    expect(() =>
      defineOperation({
        name: 'timeout-write-with-limit',
        description: '書き込みに上限を付けた',
        mode: 'write',
        permission: 'organization',
        clientTimeoutMs: 30_000,
        input: z.object({}),
        output: z.object({}),
      }),
    ).toThrow(/clientTimeoutMs/);
  });

  test('setTimeout が受け付ける最大（2^31 - 1 ミリ秒）を超える値は付けられない（超えると即座に切れるため）', () => {
    expect(() =>
      defineOperation({
        name: 'timeout-overflow',
        description: '上限がタイマーの最大を超える',
        mode: 'read',
        permission: 'organization',
        clientTimeoutMs: 2_147_483_648,
        input: z.object({}),
        output: z.object({}),
      }),
    ).toThrow(/clientTimeoutMs/);
  });

  test.each([0, -1, 1.5])('正の整数でない値（%s）は付けられない', (value) => {
    expect(() =>
      defineOperation({
        name: 'timeout-bad-limit',
        description: '上限が正の整数でない',
        mode: 'read',
        permission: 'organization',
        clientTimeoutMs: value,
        input: z.object({}),
        output: z.object({}),
      }),
    ).toThrow(/clientTimeoutMs/);
  });
});

test('成功した組織内の書き込みだけを通知し、読み取り・失敗や通知先の例外で保存結果を変えない', async () => {
  const { onOperationWrite } = await import('./operation-events.ts');
  const listener = vi.fn();
  const stop = onOperationWrite(listener);
  const stopThrowing = onOperationWrite(() => {
    throw new Error('架空の購読側の失敗');
  });
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ value: 'ok' }));
  try {
    expect(await callOperation(writeOperation, {}, { slug: 'aoba', fetcher })).toEqual({
      ok: true,
      data: { value: 'ok' },
    });
    expect(listener).toHaveBeenCalledExactlyOnceWith({ name: 'timeout-write', slug: 'aoba' });
    fetcher.mockResolvedValue(jsonResponse({ value: 'read' }));
    await callOperation(readOperation, {}, { slug: 'aoba', fetcher });
    fetcher.mockResolvedValue(new Response('{}', { status: 500 }));
    await callOperation(writeOperation, {}, { slug: 'aoba', fetcher });
    expect(listener).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    stopThrowing();
  }
});

describe('multipart の送信', () => {
  const multipartOperation = defineOperation({
    name: 'multipart-write',
    description: '文とファイルを送る書き込み',
    mode: 'write',
    permission: 'login',
    maxBodyBytes: 1024,
    rateLimit: { max: 1000, windowSeconds: 600 },
    body: 'multipart',
    input: z.object({ text: z.string() }),
    output: z.object({}),
  });

  test('入力の JSON を input の部分、ファイルを file の部分に入れ、Content-Type はブラウザに任せる', async () => {
    const fetcher = vi.fn(async () => jsonResponse({}));
    const file = new File(['png'], 'shot.png', { type: 'image/png' });
    const result = await callOperation(multipartOperation, { text: '押せない' }, { fetcher, files: [file] });
    expect(result).toEqual({ ok: true, data: {} });
    const [path, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/api/multipart-write');
    expect(init.method).toBe('POST');
    expect(init.headers).toBeUndefined();
    const form = init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(await (form.get('input') as Blob).text()).toBe(JSON.stringify({ text: '押せない' }));
    const sent = form.getAll('file');
    expect(sent).toHaveLength(1);
    expect((sent[0] as File).name).toBe('shot.png');
  });

  test('ファイルが無ければ input の部分だけを送る', async () => {
    const fetcher = vi.fn(async () => jsonResponse({}));
    await callOperation(multipartOperation, { text: 'a' }, { fetcher });
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect([...(init.body as FormData).keys()]).toEqual(['input']);
  });
});
