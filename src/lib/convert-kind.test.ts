// 種類の変更の画面側の決まり（src/lib/convert-kind.ts）。変えられる組、先の読み取り、送る前に分かる理由、409 の理由の文
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  blockText,
  carriedText,
  conflictBlockOf,
  convertedHref,
  convertedToOf,
  convertQueryKey,
  convertTargets,
  lostLines,
  readConvertFacts,
  sendConvert,
} from './convert-kind.ts';

function respond(status: number, body: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('変える先', () => {
  test('すべての元の種類で、自分以外の4種類を選べる', () => {
    for (const [source, targets] of Object.entries(convertTargets)) {
      expect([...targets].sort()).toEqual(
        Object.keys(convertTargets)
          .filter((choice) => choice !== source)
          .sort(),
      );
    }
  });

  test('先の項目を開く問い合わせの名前は、引き出しの URL と同じ', () => {
    expect(convertQueryKey).toEqual({ task: 'task', story: 'story', epic: 'epic_id' });
  });

  test('変えた先の画面の URL', () => {
    expect(convertedHref('aoba', 'w1', { kind: 'task', id: 't1' })).toBe('/aoba/w/w1/tasks/t1');
    expect(convertedHref('aoba', 'w1', { kind: 'epic', id: 'e1' })).toBe('/aoba/w/w1/epics/e1');
    expect(convertedHref('aoba', 'w1', { kind: 'story', id: 's 1' })).toBe('/aoba/w/w1?story=s%201');
  });
});

describe('404 の details から先を読む', () => {
  test('種類と ID が揃っていれば先を返す', () => {
    expect(convertedToOf({ converted_to: { kind: 'story', id: 's1' } })).toEqual({ kind: 'story', id: 's1' });
  });

  test.each([
    undefined,
    null,
    {},
    { converted_to: null },
    { converted_to: { kind: 'sprint', id: 's1' } },
    { converted_to: { kind: 'story', id: '' } },
    { converted_to: { kind: 'story', id: 1 } },
  ])('形が合わなければ undefined: %j', (details) => {
    expect(convertedToOf(details)).toBeUndefined();
  });
});

describe('引き継ぎの文', () => {
  test('タスクは、ポイント、担当、依頼先、リポジトリ、今日やるの印が引き継がれない', () => {
    const [line] = lostLines('task', 'story');
    for (const word of ['ポイント', '担当', '依頼先', 'リポジトリ', '今日やる']) expect(line).toContain(word);
    expect(lostLines('task', 'epic')).toHaveLength(1);
  });

  test('ストーリーとエピックは、タスクに変えるときだけ「未着手で担当とポイントは空」を添える', () => {
    expect(lostLines('story', 'epic')).toHaveLength(1);
    expect(lostLines('story', 'task')).toHaveLength(2);
    expect(lostLines('epic', 'story')).toEqual(['報酬の段階と依頼主']);
    expect(lostLines('epic', 'task')).toHaveLength(2);
  });

  test('引き継ぐものを出す', () => {
    expect(carriedText()).toContain('本文');
  });
});

describe('変えられない理由の文', () => {
  test('配下の呼び名は、元がエピックならストーリー、それ以外はタスク', () => {
    expect(blockText('has_children', 'epic')).toContain('ストーリー');
    expect(blockText('has_children', 'story')).toContain('サブタスク');
  });

  test('操作が断る理由のすべてに文がある', () => {
    for (const reason of [
      'completed',
      'has_children',
      'imported',
      'in_sprint',
      'has_comments',
      'has_attachments',
      'has_field_values',
      'parent_completed',
      'too_long',
    ] as const) {
      expect(blockText(reason, 'task')).not.toMatch(/\{\w+\}/);
      expect(blockText(reason, 'task')).not.toBe('');
    }
  });

  test('409 の details.reason を読む。元の種類で使える理由だけ', () => {
    expect(conflictBlockOf('task', { reason: 'has_comments' })).toBe('has_comments');
    expect(conflictBlockOf('story', { reason: 'has_children' })).toBe('has_children');
    expect(conflictBlockOf('epic', { reason: 'changed' })).toBe('changed');
    // タスクにだけある理由は、ストーリーの操作では読まない
    expect(conflictBlockOf('story', { reason: 'has_comments' })).toBeUndefined();
    expect(conflictBlockOf('task', { reason: 'nothing' })).toBeUndefined();
    expect(conflictBlockOf('task', undefined)).toBeUndefined();
  });
});

const taskDetailBody = (overrides: Record<string, unknown> = {}) => ({
  task: {
    id: 't1',
    title: '題',
    body_md: null,
    points: null,
    due_on: null,
    link_url: null,
    assignee: null,
    delegatee: null,
    is_imported: false,
    completed_at: null,
    reopenable: false,
    can_delete: true,
    story_id: null,
    category: null,
    repository: null,
    sprint: null,
    ...overrides,
  },
});

describe('送る前に分かる理由', () => {
  test('完了しているタスクは completed、取り込んだタスクは imported、スプリントに入っているタスクは in_sprint', async () => {
    respond(200, taskDetailBody({ completed_at: '2026-01-01T00:00:00Z' }));
    expect(await readConvertFacts('task', 'aoba', 'w1', 't1')).toEqual({
      ok: true,
      data: { title: '題', allowed: true, block: 'completed' },
    });
    respond(200, taskDetailBody({ is_imported: true }));
    expect(await readConvertFacts('task', 'aoba', 'w1', 't1')).toMatchObject({ data: { block: 'imported' } });
    respond(200, taskDetailBody({ sprint: { id: 'sp1', name: 'S1', state: 'active' } }));
    expect(await readConvertFacts('task', 'aoba', 'w1', 't1')).toMatchObject({ data: { block: 'in_sprint' } });
  });

  test('削除できない人は allowed が偽', async () => {
    respond(200, taskDetailBody({ can_delete: false }));
    expect(await readConvertFacts('task', 'aoba', 'w1', 't1')).toMatchObject({ data: { allowed: false, block: null } });
  });

  test('ストーリーは配下のタスクがあれば has_children、完了していれば completed', async () => {
    const story = { id: 's1', title: 'ス', issue_type: 'bug' };
    respond(200, { story, can_delete: true, children: { tasks: 2 }, completed_at: null });
    expect(await readConvertFacts('story', 'aoba', 'w1', 's1')).toMatchObject({
      data: { block: 'has_children', issueType: 'bug' },
    });
    respond(200, { story, can_delete: true, children: { tasks: 2 }, completed_at: '2026-01-01T00:00:00Z' });
    expect(await readConvertFacts('story', 'aoba', 'w1', 's1')).toMatchObject({ data: { block: 'completed' } });
    respond(200, { story, can_delete: true, children: { tasks: 0 }, completed_at: null });
    expect(await readConvertFacts('story', 'aoba', 'w1', 's1')).toMatchObject({ data: { block: null } });
  });

  test('親のエピックが完了しているストーリーは parent_completed（どの行き先も変えられない）', async () => {
    respond(200, {
      story: { id: 's1', title: 'ス' },
      can_delete: true,
      children: { tasks: 0 },
      completed_at: null,
      parent_finished: true,
    });
    expect(await readConvertFacts('story', 'aoba', 'w1', 's1')).toMatchObject({ data: { block: 'parent_completed' } });
    expect(blockText('parent_completed', 'story')).toContain('親の');
    expect(blockText('parent_completed', 'task')).toContain('置く先');
  });

  test('エピックは配下のストーリーがあれば has_children', async () => {
    const epic = { id: 'e1', title: 'エ' };
    respond(200, { epic, can_delete: true, children: { stories: 1, tasks: 3 }, completed_at: null });
    expect(await readConvertFacts('epic', 'aoba', 'w1', 'e1')).toMatchObject({ data: { block: 'has_children' } });
  });

  test('読めなければ失敗をそのまま返す（404 は details を持つ）', async () => {
    respond(404, {
      error: { code: 'not_found', message: 'x', details: { converted_to: { kind: 'story', id: 's2' } } },
    });
    const result = await readConvertFacts('task', 'aoba', 'w1', 't1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(convertedToOf(result.error?.details)).toEqual({ kind: 'story', id: 's2' });
  });
});

describe('変える', () => {
  test('中段のタスクとサブタスクを別の行き先として送る', async () => {
    respond(200, { story_id: 's1', kind: 'issue_task', id: 's1' });
    expect(await sendConvert('story', 'aoba', 'w1', 's1', 'issueTask', 'bug')).toEqual({
      ok: true,
      data: { kind: 'story', id: 's1', issueType: 'task' },
    });
    const [, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      workspace_id: 'w1',
      story_id: 's1',
      kind: 'issue_task',
      expected_issue_type: 'bug',
    });
  });

  test('元の種類の操作を呼び、先の種類と ID に揃えて返す', async () => {
    respond(200, { task_id: 't1', kind: 'story', id: 's9' });
    expect(await sendConvert('task', 'aoba', 'w1', 't1', 'story')).toEqual({
      ok: true,
      data: { kind: 'story', id: 's9' },
    });
    respond(200, { story_id: 's1', kind: 'epic', id: 'e9' });
    expect(await sendConvert('story', 'aoba', 'w1', 's1', 'epic')).toEqual({
      ok: true,
      data: { kind: 'epic', id: 'e9' },
    });
    respond(200, { epic_id: 'e1', kind: 'task', id: 't9' });
    expect(await sendConvert('epic', 'aoba', 'w1', 'e1', 'task')).toEqual({
      ok: true,
      data: { kind: 'task', id: 't9' },
    });
  });

  test('断られたら status と error を返す', async () => {
    respond(409, { error: { code: 'conflict', message: 'x', details: { reason: 'has_comments' } } });
    const result = await sendConvert('task', 'aoba', 'w1', 't1', 'story');
    expect(result).toMatchObject({ ok: false, status: 409 });
  });
});
