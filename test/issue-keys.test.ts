import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/server/app.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { defineOperation, type AnyOperationDefinition } from '../src/shared/operations/define.ts';
import { epicCreate, epicGet } from '../src/shared/operations/epic/index.ts';
import { storyConvert, storyCreate, storyGet } from '../src/shared/operations/story/index.ts';
import {
  backlogTree,
  inboxList,
  taskConvert,
  taskCreate,
  taskDelete,
  taskDetail,
} from '../src/shared/operations/task/index.ts';
import { workspaceInfo } from '../src/shared/operations/workspace/index.ts';
import { createConnection, createEpic, createStory, createTask, createTaskSource } from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createTarget, type Person, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);

// このテストは、実装を登録する前から公開 API の呼び口を使う。
const setPrefixOperation = defineOperation({
  name: 'workspace-issue-prefix-set',
  description: 'ワークスペースに課題 ID の接頭辞を設定する',
  mode: 'write',
  permission: 'leader',
  workspace: true,
  input: z.object({ workspace_id: z.string(), issue_prefix: z.string() }),
  output: z.object({ issue_prefix: z.string() }),
});

function call(
  target: Target,
  operation: AnyOperationDefinition,
  fields: Record<string, unknown> = {},
  person: Person = target.member,
) {
  return post(app, operation, {
    slug: target.slug,
    token: person.token,
    body: { workspace_id: target.workspace.id, ...fields },
  });
}

function setPrefix(target: Target, prefix: string, person = target.leader, workspaceId = target.workspace.id) {
  return call(target, setPrefixOperation, { workspace_id: workspaceId, issue_prefix: prefix }, person);
}

async function success<T>(pending: Promise<Response>): Promise<T> {
  const response = await pending;
  const body = await response.text();
  expect(response.status, body).toBe(200);
  return JSON.parse(body) as T;
}

type Kind = 'epic' | 'story' | 'task';
type Issue = { id: string; issue_key: string | null };

const createOperation = { epic: epicCreate, story: storyCreate, task: taskCreate };
const detailOperation = { epic: epicGet, story: storyGet, task: taskDetail };

async function createIssue(target: Target, kind: Kind, title: string, fields: Record<string, unknown> = {}) {
  const body = await success<Record<Kind, Issue>>(call(target, createOperation[kind], { title, ...fields }));
  const { id, issue_key } = body[kind];
  return { id, issue_key };
}

async function getIssue(target: Target, kind: Kind, id: string) {
  const body = await success<Record<Kind, Issue>>(call(target, detailOperation[kind], { [`${kind}_id`]: id }));
  return body[kind];
}

function workspace(target: Target, workspaceId = target.workspace.id, person = target.member) {
  return success<{ issue_prefix: string | null }>(call(target, workspaceInfo, { workspace_id: workspaceId }, person));
}

async function expectError(pending: Promise<Response>, status: number, code: string) {
  const response = await pending;
  expect(response.status).toBe(status);
  expect(await errorCodeOf(response)).toBe(code);
}

describe('課題 ID', () => {
  test('リーダーだけが英大文字 2〜10 字の接頭辞を設定でき、別の接頭辞への変更はできない', async () => {
    const target = await createTarget();
    expect(await workspace(target)).toMatchObject({ issue_prefix: null });
    await expectError(setPrefix(target, 'SCRUM', target.member), 403, 'forbidden');
    for (const invalid of ['', 'A', 'ABCDEFGHIJK', 'Ab', 'AB1', 'AB-', 'ＡＢ', ' AB', 'AB\n']) {
      await expectError(setPrefix(target, invalid), 400, 'invalid_input');
    }
    expect(await workspace(target)).toMatchObject({ issue_prefix: null });
    expect(await success(setPrefix(target, 'AB'))).toEqual({ issue_prefix: 'AB' });
    await expectError(setPrefix(target, 'CD'), 409, 'conflict');
    expect(await workspace(target)).toMatchObject({ issue_prefix: 'AB' });
    expect(await success(setPrefix(target, 'ABCDEFGHIJ', target.admin, target.otherWorkspace.id))).toEqual({
      issue_prefix: 'ABCDEFGHIJ',
    });
  });

  test('同じ組織で接頭辞を重複できず、別の組織では同じ接頭辞を使える', async () => {
    const [target, other] = await Promise.all([createTarget(), createTarget()]);
    const attempts = await Promise.all([
      setPrefix(target, 'SCRUM', target.admin),
      setPrefix(target, 'SCRUM', target.admin, target.otherWorkspace.id),
    ]);
    expect(attempts.map(({ status }) => status).sort()).toEqual([200, 409]);
    const first = await workspace(target, target.workspace.id, target.admin);
    const second = await workspace(target, target.otherWorkspace.id, target.admin);
    expect([first.issue_prefix, second.issue_prefix]).toContain(null);
    expect([first.issue_prefix, second.issue_prefix]).toContain('SCRUM');

    await expectError(setPrefix(target, 'PRIVATE', target.admin, other.workspace.id), 404, 'not_found');
    expect(await workspace(other)).toMatchObject({ issue_prefix: null });
    expect(await success(setPrefix(other, 'SCRUM'))).toEqual({ issue_prefix: 'SCRUM' });
    expect((await createIssue(other, 'epic', '別の組織のエピック')).issue_key).toBe('SCRUM-1');
  });

  test('接頭辞を設定すると、既存の全種類に作成日時順で番号が付く', async () => {
    const target = await createTarget();
    const creator = target.member.userId!;
    const epic = await createEpic(target.organization, target.workspace.id, creator, {
      created_at: '2026-11-01T00:02:00.000Z',
    });
    const story = await createStory(target.organization, target.workspace.id, creator, {
      created_at: '2026-11-01T00:04:00.000Z',
    });
    const bug = await createStory(target.organization, target.workspace.id, creator, {
      issue_type: 'bug',
      created_at: '2026-11-01T00:01:00.000Z',
    });
    const issueTask = await createStory(target.organization, target.workspace.id, creator, {
      issue_type: 'task',
      created_at: '2026-11-01T00:05:00.000Z',
    });
    const subtask = await createTask(target.organization, target.workspace.id, creator, {
      story_id: bug.id,
      created_at: '2026-11-01T00:03:00.000Z',
    });
    expect((await getIssue(target, 'epic', epic.id)).issue_key).toBeNull();
    await success(setPrefix(target, 'SCRUM'));
    const issues = await Promise.all([
      getIssue(target, 'story', bug.id),
      getIssue(target, 'epic', epic.id),
      getIssue(target, 'task', subtask.id),
      getIssue(target, 'story', story.id),
      getIssue(target, 'story', issueTask.id),
    ]);
    expect(issues.map(({ issue_key }) => issue_key)).toEqual(['SCRUM-1', 'SCRUM-2', 'SCRUM-3', 'SCRUM-4', 'SCRUM-5']);
    expect((await createIssue(target, 'task', '設定後のサブタスク')).issue_key).toBe('SCRUM-6');
  });

  test('別々の種類を同時に作っても、同じワークスペースで番号が重複しない', async () => {
    const target = await createTarget();
    await success(setPrefix(target, 'SCRUM'));
    const issues = await Promise.all([
      createIssue(target, 'epic', 'エピック'),
      createIssue(target, 'story', 'ストーリー'),
      createIssue(target, 'story', 'バグ', { issue_type: 'bug' }),
      createIssue(target, 'story', 'タスク', { issue_type: 'task' }),
      createIssue(target, 'task', 'サブタスク'),
    ]);
    expect(issues.map(({ issue_key }) => issue_key).sort()).toEqual([
      'SCRUM-1',
      'SCRUM-2',
      'SCRUM-3',
      'SCRUM-4',
      'SCRUM-5',
    ]);
  });

  test('接頭辞の設定と課題の作成が重なっても、全課題に番号が付く', async () => {
    const target = await createTarget();
    const [epic, task] = await Promise.all([
      createIssue(target, 'epic', '同時に作ったエピック'),
      createIssue(target, 'task', '同時に作ったサブタスク'),
      success(setPrefix(target, 'SCRUM')),
    ]);
    const persisted = await Promise.all([getIssue(target, 'epic', epic.id), getIssue(target, 'task', task.id)]);
    expect(persisted.map(({ issue_key }) => issue_key).sort()).toEqual(['SCRUM-1', 'SCRUM-2']);
  });

  test('課題を削除しても連番を巻き戻さない', async () => {
    const target = await createTarget();
    await success(setPrefix(target, 'SCRUM'));
    const first = await createIssue(target, 'task', '削除する課題');
    expect(first.issue_key).toBe('SCRUM-1');
    await success(call(target, taskDelete, { task_id: first.id }));
    expect((await createIssue(target, 'story', '削除後に作った課題')).issue_key).toBe('SCRUM-2');
  });

  test('種類を変えても課題 ID を保ち、次の新規課題だけが次の番号を使う', async () => {
    const target = await createTarget();
    await success(setPrefix(target, 'SCRUM'));
    const task = await createIssue(target, 'task', '種類を変える課題');
    expect(task.issue_key).toBe('SCRUM-1');
    const bug = await success<{ id: string }>(call(target, taskConvert, { task_id: task.id, kind: 'bug' }));
    expect((await getIssue(target, 'story', bug.id)).issue_key).toBe('SCRUM-1');
    const issueTask = await success<{ id: string }>(
      call(target, storyConvert, { story_id: bug.id, kind: 'issue_task', expected_issue_type: 'bug' }),
    );
    expect((await getIssue(target, 'story', issueTask.id)).issue_key).toBe('SCRUM-1');
    expect((await createIssue(target, 'epic', '種類変更後に作った課題')).issue_key).toBe('SCRUM-2');
  });

  test('課題 ID の検索で該当する課題が見つかる', async () => {
    const target = await createTarget();
    await success(setPrefix(target, 'SCRUM'));
    const epic = await createIssue(target, 'epic', '商品マスターを公開する');
    const story = await createIssue(target, 'story', '読み込みを短縮する');
    const task = await createIssue(target, 'task', '計測を追加する');
    const expected = [
      { query: 'scrum-1', epics: [epic], stories: [], tasks: [] },
      { query: 'SCRUM-2', epics: [], stories: [story], tasks: [] },
      { query: 'SCRUM-3', epics: [], stories: [], tasks: [task] },
      { query: 'SCRUM-999', epics: [], stories: [], tasks: [] },
    ];
    for (const { query, epics, stories, tasks } of expected) {
      const result = await success<{ epics: Issue[]; stories: Issue[]; tasks: Issue[] }>(
        call(target, backlogTree, { query }),
      );
      expect(result.epics.map(({ id, issue_key }) => ({ id, issue_key }))).toEqual(epics);
      expect(result.stories.map(({ id, issue_key }) => ({ id, issue_key }))).toEqual(stories);
      expect(result.tasks.map(({ id, issue_key }) => ({ id, issue_key }))).toEqual(tasks);
    }
  });

  test('取り込み元のキーと Banmen の課題 ID を別々に返す', async () => {
    const target = await createTarget();
    const creator = target.member.userId!;
    const connection = await createConnection(target.organization, target.workspace.id, creator);
    const task = await createTask(target.organization, target.workspace.id, creator, { is_imported: 1, tray: 'inbox' });
    const source = await createTaskSource(target.organization, target.workspace.id, task.id, connection.id);
    await success(setPrefix(target, 'SCRUM'));
    expect((await getIssue(target, 'task', task.id)).issue_key).toBe('SCRUM-1');
    const inbox = await success<{ tasks: { id: string; source_key: string }[] }>(call(target, inboxList));
    expect(inbox.tasks).toMatchObject([{ id: task.id, source_key: source.source_key }]);
  });
});
