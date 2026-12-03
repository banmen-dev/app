import { beforeEach, describe, expect, it, vi } from 'vitest';
import { epicCreate, epicGet } from '../shared/operations/epic/index.ts';
import { storyCreate, storyGet } from '../shared/operations/story/index.ts';
import { taskCreate } from '../shared/operations/task/index.ts';
import { createGanttRow, ganttFollowingRowStatus, ganttTitleProblem, type GanttEditing } from './gantt-edit.ts';

const { callOperation } = vi.hoisted(() => ({ callOperation: vi.fn() }));
vi.mock('./api.ts', () => ({ callOperation }));

const edit: GanttEditing = {
  slug: 'aoba',
  workspaceId: 'workspace',
  loadedAt: 0,
  canMove: true,
  stale: false,
  reload: async () => true,
  onstale: () => {},
};
const options = { slug: edit.slug };
const input = { workspace_id: edit.workspaceId, title: '公開の準備' };

beforeEach(() => callOperation.mockReset());

describe('ガントの起票操作', () => {
  it('指定したエピックの直後と期日を作成 API に渡す', async () => {
    await createGanttRow(edit, 'epic', input.title, null, { parentId: null, afterId: 'epic' }, '2026-12-08');
    expect(callOperation).toHaveBeenCalledWith(
      epicCreate,
      { ...input, after_epic_id: 'epic', due_on: '2026-12-08' },
      options,
    );
  });

  it.each([
    ['story', 'story'],
    ['bug', 'bug'],
    ['issueTask', 'task'],
  ] as const)('種類 %s は指定の親の先頭に期日なしで作る', async (kind, issue_type) => {
    await createGanttRow(edit, kind, input.title, null, { parentId: 'epic', afterId: null }, null);
    expect(callOperation).toHaveBeenCalledWith(
      storyCreate,
      { ...input, issue_type, epic_id: 'epic', after_story_id: null, due_on: null },
      options,
    );
  });

  it.each([
    ['epic', epicCreate, { after_epic_id: undefined }],
    ['story', storyCreate, { epic_id: null, after_story_id: undefined, issue_type: 'story' }],
    ['bug', storyCreate, { epic_id: null, after_story_id: undefined, issue_type: 'bug' }],
    ['issueTask', storyCreate, { epic_id: null, after_story_id: undefined, issue_type: 'task' }],
    ['task', taskCreate, { story_id: null }],
  ] as const)('最下段の種類 %s は位置を指定せず期日つきで作る', async (kind, operation, fields) => {
    await createGanttRow(edit, kind, input.title, null, undefined, '2026-12-08');
    expect(callOperation).toHaveBeenCalledWith(operation, { ...input, ...fields, due_on: '2026-12-08' }, options);
  });

  it.each(['bug', 'issueTask'] as const)('種類 %s の題をストーリーと同じ規則で検査する', (kind) => {
    expect(ganttTitleProblem(kind, input.title)).toBeNull();
    const title = '題'.repeat(201);
    expect(ganttTitleProblem(kind, title)).toMatch(/200/);
    expect(ganttTitleProblem(kind, title)).toBe(ganttTitleProblem('story', title));
  });

  it('従来のサブタスク欄は位置と期日を省く', async () => {
    await createGanttRow(edit, 'task', input.title, 'story');
    expect(callOperation).toHaveBeenCalledWith(taskCreate, { ...input, story_id: 'story' }, options);
  });
});

describe('起票前の下側の行の確認', () => {
  it('同じワークスペースの下のエピックを読めたら成功を返す', async () => {
    callOperation.mockResolvedValue({ ok: true, data: { epic: { id: 'epic' } } });
    expect(await ganttFollowingRowStatus(edit, { kind: 'epic', id: 'epic', parentId: null })).toBeNull();
  });

  it('下のエピックを読み、見つからなければ 404 を返す', async () => {
    callOperation.mockResolvedValue({ ok: false, status: 404, error: null });
    expect(await ganttFollowingRowStatus(edit, { kind: 'epic', id: 'epic', parentId: null })).toBe(404);
    expect(callOperation).toHaveBeenCalledWith(epicGet, { workspace_id: edit.workspaceId, epic_id: 'epic' }, options);
  });

  it.each([
    ['epic', null],
    ['moved', 409],
  ])('下の課題の親が %s なら %s を返す', async (epic_id, status) => {
    callOperation.mockResolvedValue({ ok: true, data: { story: { epic_id } } });
    expect(await ganttFollowingRowStatus(edit, { kind: 'story', id: 'story', parentId: 'epic' })).toBe(status);
    expect(callOperation).toHaveBeenCalledWith(
      storyGet,
      { workspace_id: edit.workspaceId, story_id: 'story' },
      options,
    );
  });

  it('HTTP 200 でも読めない応答なら、位置を確認できた扱いにしない', async () => {
    callOperation.mockResolvedValue({ ok: false, status: 200, error: null });
    expect(await ganttFollowingRowStatus(edit, { kind: 'epic', id: 'epic', parentId: null })).toBe(200);
  });
});
