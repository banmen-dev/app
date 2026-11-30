import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

type Load = typeof import('../routes/[slug]/gantt/+page.ts').load;

beforeEach(() => vi.resetModules());
afterEach(() => vi.restoreAllMocks());

const listing = (name: string) =>
  Response.json({
    workspaces: [{ id: 'workspace', name, tasks: [] }],
    holidays: [],
    undated_count: 0,
    has_tasks: true,
  });
const failure = (status: number) => Response.json({ error: { code: 'internal' } }, { status });

function event(
  response: () => Response | Promise<Response>,
  query = '?week=2026-11-09&scale=week',
  slug = 'aoba',
): Parameters<Load>[0] {
  return {
    params: { slug },
    url: new URL(`https://example.test/${slug}/gantt${query}`),
    fetch: async () => response(),
    depends: () => {},
  } as unknown as Parameters<Load>[0];
}

test('一時的な失敗で前回の表を保つのは、同じ組織・週・目盛りだけ', async () => {
  const { load } = await import('../routes/[slug]/gantt/+page.ts');
  const answer = await load(event(() => listing('前回の一覧')));
  expect(await load(event(() => failure(500)))).toEqual({ ...answer, ganttStale: true });
  for (const [query, slug] of [
    ['?week=2026-11-09&scale=day', 'aoba'],
    ['?week=2026-11-16&scale=week', 'aoba'],
    ['?week=2026-11-09&scale=week', 'hibari'],
  ] as const) {
    expect(await load(event(() => failure(500), query, slug))).toEqual({ gantt: null, ganttStale: false });
  }
});

test.each([403, 404])(
  '組織の読み取りが %i で断られたら、以後の一時的な失敗では前回の表を表示しない',
  async (status) => {
    const { load } = await import('../routes/[slug]/gantt/+page.ts');
    await load(event(() => listing('前回の一覧')));
    expect(await load(event(() => failure(status)))).toEqual({ gantt: null, ganttStale: false });
    expect(await load(event(() => failure(500)))).toEqual({ gantt: null, ganttStale: false });
  },
);

test('先に始めた読み取りの成功が遅れて届いても、直近の表を上書きしない', async () => {
  const { load } = await import('../routes/[slug]/gantt/+page.ts');
  const delayed = Promise.withResolvers<Response>();
  vi.spyOn(performance, 'now').mockReturnValueOnce(10).mockReturnValueOnce(20);
  const old = load(event(() => delayed.promise));
  const current = await load(event(() => listing('新しい一覧')));
  delayed.resolve(listing('古い一覧'));
  await old;

  expect(await load(event(() => failure(500)))).toEqual({ ...current, ganttStale: true });
});
