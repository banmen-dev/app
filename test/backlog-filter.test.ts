// バックログの木の絞り込みと検索（backlog-tree の assignee_user_id、category_id、repository_id、epic_id、query）。
// 当たり方（タスクで決め、親を道筋として残す。区分、エピック、検索は親にも当てる。担当とリポジトリで絞ると空の親を出さない）、
// 集計が全体の値のままであること、担当の選択肢、別の組織と別のワークスペースの ID が何にも当たらないことを確かめる。
// 絞らないときの木の形は test/task.test.ts が確かめる
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import { backlogTree } from '../src/shared/operations/task/index.ts';
import { workspaceIssuePrefixSet } from '../src/shared/operations/workspace/index.ts';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { queryPlanForTest, runStatementsForTest } from '../src/server/db/testing.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import {
  lastPositionStatement,
  openStoryTasksStatement,
  storyTaskCountsStatement,
  rootCompletedCountStatement,
  rootOpenTasksStatement,
  siblingStatements,
} from '../src/server/operations/task.ts';
import { deleteStatements } from '../src/server/operations/tree-delete.ts';
import {
  AT,
  createCategory,
  createConnection,
  createDelegatee,
  createEpic,
  createMembership,
  createRepository,
  createStory,
  createTask,
  createTaskSource,
  createUser,
} from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createTarget, type Person, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);

type Ref = { id: string; name: string } | null;
type TaskRow = {
  id: string;
  title: string;
  assignee: { id: string } | null;
  delegatee: Ref;
  repository: Ref;
  category: Ref;
};
type StoryRow = {
  id: string;
  tasks: TaskRow[];
  completed_task_count: number;
  open_task_count: number;
  points_done: number;
  points_all: number;
};
type TreeBody = {
  epics: { id: string; stories: StoryRow[]; points_done: number; points_all: number }[];
  stories: StoryRow[];
  tasks: TaskRow[];
  completed_count: number | null;
  choices: {
    assignees: { id: string; name: string; current: boolean }[];
    epics: { id: string; title: string; finished: boolean }[];
    stories: { id: string; title: string; epic_id: string | null; category: Ref }[] | null;
  };
};

type Filter = {
  assignee_user_id?: string | null;
  category_id?: string | null;
  repository_id?: string | null;
  epic_id?: string | null;
  delegatee_id?: string | null;
  query?: string;
};

async function tree(target: Target, filter: Filter = {}, person: Person = target.member) {
  return post(app, backlogTree, {
    slug: target.slug,
    token: person.token,
    body: { workspace_id: target.workspace.id, ...filter },
  });
}

async function treeBody(target: Target, filter: Filter = {}, person?: Person): Promise<TreeBody> {
  const res = await tree(target, filter, person);
  expect(res.status).toBe(200);
  return (await res.json()) as TreeBody;
}

// 木の形を、エピック > ストーリー > タスクの ID の入れ子で見る
function shape(body: TreeBody) {
  const storyShape = (story: StoryRow) => ({ [story.id]: story.tasks.map((task) => task.id) });
  return {
    epics: body.epics.map((epic) => ({ [epic.id]: epic.stories.map(storyShape) })),
    stories: body.stories.map(storyShape),
    tasks: body.tasks.map((task) => task.id),
  };
}

// 2つのエピック（区分ありとなし）、エピックの下と親のないストーリー（空のものも）、親のないタスクのあるワークスペース
async function world() {
  const target = await createTarget();
  const { organization } = target;
  const workspaceId = target.workspace.id;
  const adminId = target.admin.userId!;
  const leaderId = target.leader.userId!;
  const memberId = target.member.userId!;
  const upkeep = await createCategory(organization, workspaceId, { name: '保守', position: 'a0' });
  const extra = await createCategory(organization, workspaceId, { name: '追加案件', position: 'a1' });
  const shopApi = await createRepository(organization, workspaceId, { name: 'shop-api', position: 'a0' });
  const shopWeb = await createRepository(organization, workspaceId, { name: 'shop-web', position: 'a1' });
  const points = await createEpic(organization, workspaceId, adminId, {
    title: '会員ポイント制度を公開する',
    category_id: upkeep.id,
    position: 'a0',
  });
  const payment = await createEpic(organization, workspaceId, adminId, {
    title: '決済まわりの障害を減らす',
    position: 'a1',
  });
  const memberScreen = await createStory(organization, workspaceId, adminId, {
    title: '会員画面を作る',
    epic_id: points.id,
    position: 'a0',
    // ポイントはストーリーに付ける（#1933）
    points: 8,
  });
  const emptyUnderPoints = await createStory(organization, workspaceId, adminId, {
    title: '告知の段取り',
    epic_id: points.id,
    position: 'a1',
    points: 2,
  });
  const refund = await createStory(organization, workspaceId, adminId, {
    title: '返金の流れを直す',
    epic_id: payment.id,
    position: 'a0',
  });
  const logs = await createStory(organization, workspaceId, adminId, {
    title: 'ログを整える',
    category_id: extra.id,
    position: 'a0',
  });
  const emptyRoot = await createStory(organization, workspaceId, adminId, {
    title: '空の目標',
    category_id: extra.id,
    position: 'a1',
  });
  const pointsApi = await createTask(organization, workspaceId, adminId, {
    title: 'ポイント表示の API',
    story_id: memberScreen.id,
    assignee_user_id: leaderId,
    repository_id: shopApi.id,
    points: 3,
    position: 'a0',
  });
  const wording = await createTask(organization, workspaceId, adminId, {
    title: '画面の文言',
    story_id: memberScreen.id,
    assignee_user_id: memberId,
    points: 2,
    position: 'a1',
  });
  // 完了したタスクは行を返さず、絞っても件数とポイントの合計に入る
  await createTask(organization, workspaceId, adminId, {
    title: 'ポイントの計算',
    story_id: memberScreen.id,
    assignee_user_id: leaderId,
    points: 5,
    completed_at: AT,
    completed_by: adminId,
    position: 'a2',
  });
  const refundApi = await createTask(organization, workspaceId, adminId, {
    title: '返金の API を直す',
    story_id: refund.id,
    repository_id: shopWeb.id,
    points: 8,
    position: 'a0',
  });
  const logStore = await createTask(organization, workspaceId, adminId, {
    title: 'ログの保存先',
    story_id: logs.id,
    assignee_user_id: leaderId,
    position: 'a0',
  });
  const mail = await createTask(organization, workspaceId, adminId, {
    title: 'メールの文面',
    category_id: upkeep.id,
    assignee_user_id: memberId,
    repository_id: shopApi.id,
    position: 'a0',
  });
  const percent = await createTask(organization, workspaceId, adminId, {
    title: '100% 対応_確認',
    position: 'a1',
  });
  await createTask(organization, workspaceId, adminId, {
    title: '親のない完了',
    completed_at: AT,
    completed_by: adminId,
    position: 'a2',
  });
  return {
    target,
    upkeep,
    extra,
    shopApi,
    shopWeb,
    points,
    payment,
    memberScreen,
    emptyUnderPoints,
    refund,
    logs,
    emptyRoot,
    pointsApi,
    wording,
    refundApi,
    logStore,
    mail,
    percent,
  };
}

describe('backlog-tree の絞り込み', () => {
  test('絞り込みを省くと、すべてを返し、親のない完了の件数と担当の選択肢も返す', async () => {
    const w = await world();
    const body = await treeBody(w.target);
    expect(shape(body)).toEqual({
      epics: [
        { [w.points.id]: [{ [w.memberScreen.id]: [w.pointsApi.id, w.wording.id] }, { [w.emptyUnderPoints.id]: [] }] },
        { [w.payment.id]: [{ [w.refund.id]: [w.refundApi.id] }] },
      ],
      stories: [{ [w.logs.id]: [w.logStore.id] }, { [w.emptyRoot.id]: [] }],
      tasks: [w.mail.id, w.percent.id],
    });
    expect(body.completed_count).toBe(1);
    // 絞らなければ、親に選べるストーリーは木から作れるので返さない
    expect(body.choices.stories).toBeNull();
    expect(body.choices.assignees.map((person) => person.id).sort()).toEqual(
      [w.target.leader.userId, w.target.member.userId].sort(),
    );
    expect(body.choices.assignees.every((person) => person.current)).toBe(true);
  });

  test('担当で絞ると、当たるタスクだけを親の下に出し、空の親を出さない。集計は全体の値のまま', async () => {
    const w = await world();
    // 完了したストーリーは、親に選べるストーリーに入れない
    await createStory(w.target.organization, w.target.workspace.id, w.target.admin.userId!, {
      title: '済んだ目標',
      position: 'a2',
      completed_at: AT,
      completed_by: w.target.admin.userId!,
    });
    const body = await treeBody(w.target, { assignee_user_id: w.target.leader.userId });
    expect(shape(body)).toEqual({
      epics: [{ [w.points.id]: [{ [w.memberScreen.id]: [w.pointsApi.id] }] }],
      stories: [{ [w.logs.id]: [w.logStore.id] }],
      tasks: [],
    });
    // 絞っているときは、親のない完了の件数を返さない
    expect(body.completed_count).toBeNull();
    // 件数は、出していないタスクと完了も含む全体の値（完了にできるかの判定に使う）。ポイントはストーリーのもの（#1933）で、
    // エピックの集計は絞って出していないストーリー（告知の段取り 2 pt）も含む全体の値
    expect(body.epics[0]!.stories[0]).toMatchObject({
      completed_task_count: 1,
      open_task_count: 2,
      points_done: 0,
      points_all: 8,
    });
    expect(body.epics[0]).toMatchObject({ points_done: 0, points_all: 10 });
    // エピックの選択肢は、絞って木から消えたエピックも含めて全部返す
    expect(body.choices.epics).toEqual([
      { id: w.points.id, title: '会員ポイント制度を公開する', finished: false },
      { id: w.payment.id, title: '決済まわりの障害を減らす', finished: false },
    ]);
    // 親に選べるストーリーも、絞って木から消えたものを含めて木の順で返す（起票と親を移すダイアログの候補）
    expect(body.choices.stories?.map((story) => [story.id, story.epic_id, story.category?.id ?? null])).toEqual([
      [w.memberScreen.id, w.points.id, w.upkeep.id],
      [w.emptyUnderPoints.id, w.points.id, w.upkeep.id],
      [w.refund.id, w.payment.id, null],
      [w.logs.id, null, w.extra.id],
      [w.emptyRoot.id, null, w.extra.id],
    ]);
  });

  test('担当の「自分」は呼んだ人、null は担当なし', async () => {
    const w = await world();
    const mine = await treeBody(w.target, { assignee_user_id: 'me' }, w.target.leader);
    expect(shape(mine)).toEqual(shape(await treeBody(w.target, { assignee_user_id: w.target.leader.userId })));
    const memberMine = await treeBody(w.target, { assignee_user_id: 'me' }, w.target.member);
    expect(shape(memberMine)).toEqual({
      epics: [{ [w.points.id]: [{ [w.memberScreen.id]: [w.wording.id] }] }],
      stories: [],
      tasks: [w.mail.id],
    });
    const nobody = await treeBody(w.target, { assignee_user_id: null });
    expect(shape(nobody)).toEqual({
      epics: [{ [w.payment.id]: [{ [w.refund.id]: [w.refundApi.id] }] }],
      stories: [],
      tasks: [w.percent.id],
    });
  });

  test('区分で絞ると、引き継ぎを解いた区分で当て、その区分の空のストーリーも出す。区分なしも選べる', async () => {
    const w = await world();
    const upkeep = await treeBody(w.target, { category_id: w.upkeep.id });
    expect(shape(upkeep)).toEqual({
      epics: [
        { [w.points.id]: [{ [w.memberScreen.id]: [w.pointsApi.id, w.wording.id] }, { [w.emptyUnderPoints.id]: [] }] },
      ],
      stories: [],
      tasks: [w.mail.id],
    });
    const extra = await treeBody(w.target, { category_id: w.extra.id });
    expect(shape(extra)).toEqual({
      epics: [],
      stories: [{ [w.logs.id]: [w.logStore.id] }, { [w.emptyRoot.id]: [] }],
      tasks: [],
    });
    const none = await treeBody(w.target, { category_id: null });
    expect(shape(none)).toEqual({
      epics: [{ [w.payment.id]: [{ [w.refund.id]: [w.refundApi.id] }] }],
      stories: [],
      tasks: [w.percent.id],
    });
  });

  test('区分と担当を組み合わせると「かつ」で当て、空のストーリーは出さない', async () => {
    const w = await world();
    const body = await treeBody(w.target, { category_id: w.upkeep.id, assignee_user_id: w.target.member.userId });
    expect(shape(body)).toEqual({
      epics: [{ [w.points.id]: [{ [w.memberScreen.id]: [w.wording.id] }] }],
      stories: [],
      tasks: [w.mail.id],
    });
  });

  test('リポジトリで絞る。リポジトリなしも選べる', async () => {
    const w = await world();
    const api = await treeBody(w.target, { repository_id: w.shopApi.id });
    expect(shape(api)).toEqual({
      epics: [{ [w.points.id]: [{ [w.memberScreen.id]: [w.pointsApi.id] }] }],
      stories: [],
      tasks: [w.mail.id],
    });
    const none = await treeBody(w.target, { repository_id: null });
    expect(shape(none)).toEqual({
      epics: [{ [w.points.id]: [{ [w.memberScreen.id]: [w.wording.id] }] }],
      stories: [{ [w.logs.id]: [w.logStore.id] }],
      tasks: [w.percent.id],
    });
  });

  test('エピックで絞ると、そのエピックの全部（空のストーリーも）を出す。エピックなしは親のないストーリーとタスクだけ', async () => {
    const w = await world();
    const points = await treeBody(w.target, { epic_id: w.points.id });
    expect(shape(points)).toEqual({
      epics: [
        { [w.points.id]: [{ [w.memberScreen.id]: [w.pointsApi.id, w.wording.id] }, { [w.emptyUnderPoints.id]: [] }] },
      ],
      stories: [],
      tasks: [],
    });
    const none = await treeBody(w.target, { epic_id: null });
    expect(shape(none)).toEqual({
      epics: [],
      stories: [{ [w.logs.id]: [w.logStore.id] }, { [w.emptyRoot.id]: [] }],
      tasks: [w.mail.id, w.percent.id],
    });
    // 中身の無いエピックも、そのエピックで絞れば出す
    const lonely = await createEpic(w.target.organization, w.target.workspace.id, w.target.admin.userId!, {
      title: '空のレイド',
      position: 'a2',
    });
    expect(shape(await treeBody(w.target, { epic_id: lonely.id }))).toEqual({
      epics: [{ [lonely.id]: [] }],
      stories: [],
      tasks: [],
    });
  });

  test('検索は空白（半角と全角）で分けた語をすべて含む行に当たり、英字の大文字と小文字を区別しない', async () => {
    const w = await world();
    const api = await treeBody(w.target, { query: '  api  ' });
    expect(shape(api)).toEqual({
      epics: [
        { [w.points.id]: [{ [w.memberScreen.id]: [w.pointsApi.id] }] },
        { [w.payment.id]: [{ [w.refund.id]: [w.refundApi.id] }] },
      ],
      stories: [],
      tasks: [],
    });
    const both = await treeBody(w.target, { query: '返金　API' });
    expect(shape(both)).toEqual({
      epics: [{ [w.payment.id]: [{ [w.refund.id]: [w.refundApi.id] }] }],
      stories: [],
      tasks: [],
    });
    // 語が親と子にまたがってそろっても当てない（「ポイント」はエピックと子のタスク、「返金」は別の枝）
    const across = await treeBody(w.target, { query: 'ポイント 文言' });
    expect(shape(across)).toEqual({ epics: [], stories: [], tasks: [] });
  });

  test('検索はストーリーとエピックの題にも当て、当たった親の配下を全部出す。担当でも絞ると、当たるタスクの無い親は出さない', async () => {
    const w = await world();
    // ストーリーの題に当たれば、配下のタスク（題に語を含まなくても）を出す
    const story = await treeBody(w.target, { query: 'を整える' });
    expect(shape(story)).toEqual({ epics: [], stories: [{ [w.logs.id]: [w.logStore.id] }], tasks: [] });
    // エピックの題に当たれば、配下のストーリーとタスクを全部出す（空のストーリーも）
    const epic = await treeBody(w.target, { query: '会員ポイント' });
    expect(shape(epic)).toEqual({
      epics: [
        { [w.points.id]: [{ [w.memberScreen.id]: [w.pointsApi.id, w.wording.id] }, { [w.emptyUnderPoints.id]: [] }] },
      ],
      stories: [],
      tasks: [],
    });
    const narrowed = await treeBody(w.target, { query: '会員ポイント', assignee_user_id: w.target.member.userId });
    expect(shape(narrowed)).toEqual({
      epics: [{ [w.points.id]: [{ [w.memberScreen.id]: [w.wording.id] }] }],
      stories: [],
      tasks: [],
    });
  });

  test('完全な課題 ID の検索は削除済みや別のワークスペース・組織の課題を返さない', async () => {
    const [target, foreign] = await Promise.all([createTarget(), createTarget()]);
    const own = await createTask(target.organization, target.workspace.id, target.admin.userId!);
    await createTask(target.organization, target.workspace.id, target.admin.userId!, {
      created_at: '2026-10-21T00:00:00.000Z',
      deleted_at: '2026-10-22T00:00:00.000Z',
    });
    await createTask(target.organization, target.otherWorkspace.id, target.admin.userId!);
    for (const title of ['別組織の課題1', '別組織の課題2', '別組織の課題3']) {
      await createTask(foreign.organization, foreign.workspace.id, foreign.admin.userId!, { title });
    }
    for (const [owner, workspace_id, issue_prefix] of [
      [target, target.workspace.id, 'SCRUM'],
      [target, target.otherWorkspace.id, 'TOOLS'],
      [foreign, foreign.workspace.id, 'SCRUM'],
    ] as const) {
      const response = await post(app, workspaceIssuePrefixSet, {
        slug: owner.slug,
        token: owner.admin.token,
        body: { workspace_id, issue_prefix },
      });
      expect(response.status).toBe(200);
    }
    const search = async (query: string) => {
      const response = await tree(target, { query });
      expect(response.status).toBe(200);
      return backlogTree.output.parse(await response.json());
    };
    for (const query of ['SCRUM-1', 'ＳＣＲＵＭ-１']) {
      expect((await search(query)).issue_match?.id).toBe(own.id);
    }
    for (const query of ['SCRUM-2', 'SCRUM-3', 'TOOLS-1']) {
      const result = await search(query);
      expect(result.issue_match).toBeUndefined();
      expect(result.tasks).toEqual([]);
    }
  });

  test('完全な課題 ID で、通常の木に載らない完了済みと受信箱の課題も見つかる', async () => {
    const target = await createTarget();
    const { organization, workspace } = target;
    const author = target.member.userId!;
    const completed = await createTask(organization, workspace.id, author, {
      title: '完了した課題',
      completed_at: AT,
      completed_by: author,
    });
    const inbox = await createTask(organization, workspace.id, author, {
      title: '取り込んだ課題',
      is_imported: 1,
      tray: 'inbox',
      created_at: '2026-10-21T00:00:00.000Z',
    });
    const connection = await createConnection(organization, workspace.id, author);
    const source = await createTaskSource(organization, workspace.id, inbox.id, connection.id, {
      source_key: 'TRACKER-10',
    });
    const db = orgDb(env, organization.verified);
    await db.batch([
      db.statement((q) =>
        q
          .updateTable('workspaces')
          .set({ issue_prefix: 'SCRUM' })
          .where('id', '=', workspace.id)
          .where('organization_id', '=', organization.id),
      ),
    ]);

    const expected = [
      { key: 'SCRUM-1', task: completed, source_key: null },
      { key: 'SCRUM-2', task: inbox, source_key: source.source_key },
    ];
    for (const { key, task, source_key } of expected) {
      const result = await tree(target, { query: key.toLowerCase() });
      expect(result.status).toBe(200);
      const body = backlogTree.output.parse(await result.json());
      expect(body.tasks).toEqual([]);
      expect(body.issue_match).toEqual({
        id: task.id,
        kind: 'task',
        title: task.title,
        issue_key: key,
        source_key,
      });
    }

    const filtered = await tree(target, { query: 'SCRUM-2', assignee_user_id: author });
    expect(filtered.status).toBe(200);
    expect(backlogTree.output.parse(await filtered.json()).issue_match).toMatchObject({
      id: inbox.id,
      issue_key: 'SCRUM-2',
      source_key: source.source_key,
    });

    const result = await tree(target, { query: source.source_key });
    expect(result.status).toBe(200);
    expect(backlogTree.output.parse(await result.json()).issue_match).toBeUndefined();
  });

  test('検索の %、_、\\ は普通の文字として探す', async () => {
    const w = await world();
    const backslash = await createTask(w.target.organization, w.target.workspace.id, w.target.admin.userId!, {
      title: 'C:\\temp の掃除',
      position: 'a3',
    });
    const only = (body: TreeBody) => ({ epics: body.epics.length, stories: body.stories.length, tasks: body.tasks });
    for (const query of ['%', '_', '0% 対応_']) {
      expect(only(await treeBody(w.target, { query })), query).toMatchObject({
        epics: 0,
        stories: 0,
        tasks: [{ id: w.percent.id }],
      });
    }
    expect(only(await treeBody(w.target, { query: '\\' }))).toMatchObject({ tasks: [{ id: backslash.id }] });
  });

  test('全角で 16 字を超える語でも探せる', async () => {
    const w = await world();
    const title = 'メンバー招待のメールが届かない件の調査と再送の手順の整理';
    const long = await createTask(w.target.organization, w.target.workspace.id, w.target.admin.userId!, {
      title,
      position: 'a3',
    });
    const body = await treeBody(w.target, { query: title });
    expect(body.tasks.map((task) => task.id)).toEqual([long.id]);
  });

  test('空白だけの検索は絞らない。長すぎる文字と、多すぎる語は 400', async () => {
    const w = await world();
    const blank = await treeBody(w.target, { query: ' 　 ' });
    expect(blank.completed_count).toBe(1);
    expect(blank.tasks).toHaveLength(2);
    const tooLong = await tree(w.target, { query: 'あ'.repeat(101) });
    expect(tooLong.status).toBe(400);
    expect(await errorCodeOf(tooLong)).toBe('invalid_input');
    const hundred = [...Array(4).fill('a'.repeat(20)), 'a'.repeat(16)].join(' ');
    expect([...hundred]).toHaveLength(100);
    expect((await tree(w.target, { query: hundred })).status).toBe(200);
    expect((await tree(w.target, { query: 'a b c d e f' })).status).toBe(400);
    // 1つの語の長さは、全体の上限のほかに限らない（D1 の LIKE の型の 50 バイトに縛られない）
    expect((await tree(w.target, { query: 'あ'.repeat(100) })).status).toBe(200);
    expect((await tree(w.target, { query: '%'.repeat(100) })).status).toBe(200);
    expect((await tree(w.target, { query: 'a b c d e' })).status).toBe(200);
  });

  test('削除した区分は、区分なしとして扱う', async () => {
    const w = await world();
    const gone = await createCategory(w.target.organization, w.target.workspace.id, {
      name: '廃止',
      position: 'a2',
      deleted_at: AT,
    });
    const orphan = await createTask(w.target.organization, w.target.workspace.id, w.target.admin.userId!, {
      title: '消えた区分のタスク',
      category_id: gone.id,
      position: 'a3',
    });
    expect((await treeBody(w.target, { category_id: gone.id })).tasks).toEqual([]);
    expect((await treeBody(w.target, { category_id: null })).tasks.map((task) => task.id)).toContain(orphan.id);
  });

  test('依頼先で絞ると、その人が付いたタスクと親だけを出す。なしは依頼先の無いタスク。行は依頼先の名前を持つ', async () => {
    const w = await world();
    const { organization } = w.target;
    const workspaceId = w.target.workspace.id;
    const aoi = await createDelegatee(organization, { name: '白川 葵' });
    const ren = await createDelegatee(organization, { name: '高槻 蓮' });
    const db = orgDb(env, organization.verified);
    const setDelegatee = (taskId: string, delegateeId: string) =>
      db.run(
        db.statement((q) =>
          q
            .updateTable('tasks')
            .set({ delegatee_id: delegateeId })
            .where('id', '=', taskId)
            .where('workspace_id', '=', workspaceId),
        ),
      );
    await setDelegatee(w.wording.id, aoi.id);
    await setDelegatee(w.mail.id, aoi.id);
    await setDelegatee(w.refundApi.id, ren.id);
    // 完了したタスクは行を出さないので、依頼先が付いていても絞り込みに当たらない
    await createTask(organization, workspaceId, w.target.admin.userId!, {
      title: '済んだ依頼',
      delegatee_id: aoi.id,
      completed_at: AT,
      completed_by: w.target.admin.userId!,
    });

    const all = await treeBody(w.target);
    const rows = [...all.epics.flatMap((epic) => epic.stories.flatMap((story) => story.tasks)), ...all.tasks];
    expect(rows.find((task) => task.id === w.wording.id)?.delegatee).toEqual({ id: aoi.id, name: '白川 葵' });
    expect(rows.find((task) => task.id === w.refundApi.id)?.delegatee).toEqual({ id: ren.id, name: '高槻 蓮' });
    expect(rows.find((task) => task.id === w.pointsApi.id)?.delegatee).toBeNull();

    const byAoi = await treeBody(w.target, { delegatee_id: aoi.id });
    expect(shape(byAoi)).toEqual({
      epics: [{ [w.points.id]: [{ [w.memberScreen.id]: [w.wording.id] }] }],
      stories: [],
      tasks: [w.mail.id],
    });
    expect(byAoi.completed_count).toBeNull();
    // 集計は全体の値のまま
    expect(byAoi.epics[0]!.stories[0]).toMatchObject({ open_task_count: 2, points_all: 8 });

    const nobody = await treeBody(w.target, { delegatee_id: null });
    expect(shape(nobody)).toEqual({
      epics: [{ [w.points.id]: [{ [w.memberScreen.id]: [w.pointsApi.id] }] }],
      stories: [{ [w.logs.id]: [w.logStore.id] }],
      tasks: [w.percent.id],
    });

    // ほかの絞り込みとは「かつ」で組み合わせる
    expect(shape(await treeBody(w.target, { delegatee_id: aoi.id, epic_id: null }))).toEqual({
      epics: [],
      stories: [],
      tasks: [w.mail.id],
    });
  });

  test('名簿から削除した依頼先の ID で絞っても、未完了のタスクからは外れているので何にも当たらない', async () => {
    const w = await world();
    const { organization } = w.target;
    const gone = await createDelegatee(organization, { name: '削除した人', deleted_at: AT });
    // 完了したタスクにだけ参照が残る（delegatee-delete は未完了のタスクから外す）
    await createTask(organization, w.target.workspace.id, w.target.admin.userId!, {
      delegatee_id: gone.id,
      completed_at: AT,
      completed_by: w.target.admin.userId!,
    });
    expect(shape(await treeBody(w.target, { delegatee_id: gone.id }))).toEqual({ epics: [], stories: [], tasks: [] });
  });

  test('担当の選択肢には、離脱した人のうち未完了のバックログのタスクの担当に残っている人も出す', async () => {
    const w = await world();
    const { organization } = w.target;
    const workspaceId = w.target.workspace.id;
    const adminId = w.target.admin.userId!;
    const left = await createUser(organization, { name: '朝比奈 凪' });
    await createMembership(organization, workspaceId, left.id, { left_at: AT, left_on: '2026-10-10' });
    await createTask(organization, workspaceId, adminId, { title: '残った担当', assignee_user_id: left.id });
    // 離脱して、担当が完了したタスクか、別のワークスペースのタスクにだけ残っている人は出さない
    const finished = await createUser(organization, { name: '桐生 灯' });
    await createMembership(organization, workspaceId, finished.id, { left_at: AT, left_on: '2026-10-10' });
    await createTask(organization, workspaceId, adminId, {
      assignee_user_id: finished.id,
      completed_at: AT,
      completed_by: adminId,
    });
    await createTask(organization, w.target.otherWorkspace.id, adminId, { assignee_user_id: finished.id });

    const body = await treeBody(w.target);
    expect(
      body.choices.assignees
        .filter((person) => person.current)
        .map((person) => person.id)
        .sort(),
    ).toEqual([w.target.leader.userId, w.target.member.userId].sort());
    // 今所属している人の後に並べる
    expect(body.choices.assignees.at(-1)).toEqual({ id: left.id, name: '朝比奈 凪', current: false });
    expect(body.choices.assignees.map((person) => person.id)).not.toContain(finished.id);
    // 離脱した人でも絞れる
    expect((await treeBody(w.target, { assignee_user_id: left.id })).tasks.map((task) => task.title)).toEqual([
      '残った担当',
    ]);
  });
});

describe('実行計画', () => {
  test.each([
    ['絞らない', {}],
    ['担当', { assignee: 'u' }],
    ['担当なし', { assignee: null }],
    ['区分', { category: 'c' }],
    ['リポジトリ', { repository: 'r' }],
    ['エピック', { epic: 'e' }],
    ['依頼先', { delegatee: 'd' }],
    ['依頼先なし', { delegatee: null }],
    ['検索', { words: ['請求'] }],
  ] as const)(
    'ストーリーの下の未完了のタスクは、絞り込み（%s）によらずストーリーごとの未完了行を索引で引く',
    async (_name, filter) => {
      const target = await createTarget();
      const db = orgDb(env, target.organization.verified);
      const plan = (
        await queryPlanForTest(env, openStoryTasksStatement(db, target.workspace.id, { words: [], ...filter }))
      ).join('\n');
      expect(plan).toMatch(/SEARCH stories USING INDEX stories_workspace_(?:epic|fk) \(workspace_id=\?/);
      expect(plan).toMatch(/SEARCH tasks USING INDEX tasks_story_open \(story_id=\?\)/);
      expect(plan).not.toContain('tasks_assignee_user');
      expect(plan).not.toContain('tasks_delegatee_completed');
      expect(plan).not.toMatch(/^\s*SCAN tasks\b/m);
    },
  );

  test('完了件数とポイントはストーリーごとのタスクを索引で集計する', async () => {
    const target = await createTarget();
    const db = orgDb(env, target.organization.verified);
    const plan = (await queryPlanForTest(env, storyTaskCountsStatement(db, target.workspace.id))).join('\n');
    expect(plan).toMatch(/SEARCH tasks USING INDEX tasks_story \(story_id=\?\)/);
  });

  // ANALYZE の後、tasks_story の統計は story_id の NULL を別々の値と数える。ストーリーごとの行が少なく、全組織の親なしの行が多い形にして、
  // 親なしの文が story_id を索引に使わせず tasks_workspace_tray で引くことを確かめる
  describe('ANALYZE の後も、親のないタスクの文は tasks_workspace_tray で引き、tasks_story を使わない', () => {
    async function analyzedWorld() {
      const target = await createTarget();
      const owner = target.admin.userId!;
      const { organization } = target;
      const workspaceId = target.workspace.id;
      const done = { completed_at: AT, completed_by: owner };
      const stories = [];
      for (let i = 0; i < 30; i++) stories.push(await createStory(organization, workspaceId, owner));
      for (let i = 0; i < 30; i++) {
        await createTask(organization, workspaceId, owner, done);
        await createTask(organization, workspaceId, owner);
      }
      for (const parent of stories) {
        await createTask(organization, workspaceId, owner, { ...done, story_id: parent.id });
        await createTask(organization, workspaceId, owner, { story_id: parent.id });
      }
      // 他の組織の親のないタスク（tasks_story はこれも持つ）
      for (let i = 0; i < 2; i++) {
        const other = await createTarget();
        const otherOwner = other.admin.userId!;
        for (let j = 0; j < 40; j++) {
          await createTask(other.organization, other.workspace.id, otherOwner, done);
          await createTask(other.organization, other.workspace.id, otherOwner);
        }
      }
      await runStatementsForTest(env, ['ANALYZE']);
      return {
        target,
        db: orgDb(env, organization.verified),
        workspaceId,
        task: await createTask(organization, workspaceId, owner),
      };
    }

    const planOf = async (statement: Parameters<typeof queryPlanForTest>[1]) =>
      (await queryPlanForTest(env, statement)).join('\n');

    // tasks_story を使わない文（並べ替えの siblings.byId は主キーで引くので、story_id の扱いで計画が変わらず、ここでは確かめない）
    test('木の読み取りの、親のない未完了のタスク', async () => {
      const { db, workspaceId } = await analyzedWorld();
      const plan = await planOf(rootOpenTasksStatement(db, workspaceId, { words: [] }));
      expect(plan).toMatch(/USING INDEX tasks_workspace_tray/);
      expect(plan).not.toContain('tasks_story');
    });

    test.each([
      ['依頼先', 'd'],
      ['依頼先なし', null],
    ] as const)(
      '木の読み取りの、親のない未完了のタスク（%s で絞る）は、依頼先の索引を使わない',
      async (_name, delegatee) => {
        const { db, workspaceId } = await analyzedWorld();
        const plan = await planOf(rootOpenTasksStatement(db, workspaceId, { delegatee, words: [] }));
        expect(plan).toMatch(/USING INDEX tasks_workspace_tray/);
        expect(plan).not.toContain('tasks_delegatee_completed');
        expect(plan).not.toContain('tasks_story');
      },
    );

    test('木の読み取りの、親のない完了の件数', async () => {
      const { db, workspaceId } = await analyzedWorld();
      const plan = await planOf(rootCompletedCountStatement(db, workspaceId));
      expect(plan).toMatch(/USING (COVERING )?INDEX tasks_workspace_tray/);
      expect(plan).not.toContain('tasks_story');
    });

    test('起票で、親のないタスクの末尾の位置を決める文', async () => {
      const { db, workspaceId } = await analyzedWorld();
      const plan = await planOf(lastPositionStatement(db, workspaceId, null));
      expect(plan).toMatch(/USING (COVERING )?INDEX tasks_workspace_tray/);
      expect(plan).not.toContain('tasks_story');
    });

    test.each(['last', 'first', 'next', 'ties'] as const)(
      '並べ替えで、親のないタスクの兄弟を引く文（%s）',
      async (name) => {
        const { db, workspaceId, task } = await analyzedWorld();
        const siblings = siblingStatements(db, workspaceId, null, task.id);
        const after = { id: task.id, position: task.position };
        const plan = await planOf(
          name === 'last'
            ? siblings.last()
            : name === 'first'
              ? siblings.first()
              : name === 'next'
                ? siblings.next(after)
                : siblings.ties(after),
        );
        expect(plan).not.toContain('tasks_story');
        // ties は tasks_workspace_tray を求めないが、全表走査や別の組織の行まで読む計画には揺れない
        expect(plan).not.toMatch(/^\s*SCAN tasks\b/m);
        if (name !== 'ties') expect(plan).toMatch(/USING (COVERING )?INDEX tasks_workspace_tray/);
      },
    );

    // ストーリーの削除（keep）で配下のタスクを親なしの末尾へ移す文。末尾の位置を読む副問い合わせは別名なしの tasks で、
    // 移されるタスク（別名 t）は story_id の索引で引く
    test('ストーリーの削除（keep）で、親のないタスクの末尾の位置を決める文', async () => {
      const { db, workspaceId, target } = await analyzedWorld();
      const owner = target.admin.userId!;
      const story = await createStory(target.organization, workspaceId, owner);
      await createTask(target.organization, workspaceId, owner, { story_id: story.id });
      const context = {
        organizationId: target.organization.id,
        workspaceId,
        actorUserId: owner,
        at: new Date(AT),
        deletedAt: AT,
        ownerOnly: null,
      };
      const { statements, rootIndex } = deleteStatements(db, context, { kind: 'story', id: story.id }, 'keep');
      // 親を外して末尾に振る UPDATE を、位置でなく計画で選ぶ（移す先の末尾の位置を振る副問い合わせ n を持つ UPDATE）
      const plans = await Promise.all(statements.slice(0, rootIndex).map((statement) => planOf(statement)));
      const plan = plans.find((p) => /^MATERIALIZE n\b/.test(p));
      expect(plan).toBeDefined();
      if (plan === undefined) return;
      expect(plan).toMatch(/SEARCH tasks USING (COVERING )?INDEX tasks_workspace_tray/);
      expect(plan).not.toMatch(/\btasks USING (COVERING )?INDEX tasks_story\b/);
      expect(plan).not.toMatch(/SEARCH t USING (?:COVERING )?INDEX tasks_workspace_/);
      // 末尾の検索とは別に、UPDATE は移す行を n.id から主キーで引く。
      expect(plan).toMatch(/SEARCH tasks USING INDEX sqlite_autoindex_tasks_1 \(id=\?\)/);
      expect(plan).toMatch(
        /SEARCH t USING (COVERING )?INDEX tasks_story(?: \(story_id=\?\)|_fk \(story_id=\? AND deleted_at=\?\))/,
      );
    });

    test('並べ替えで、ストーリー配下の兄弟を位置順の索引で引く', async () => {
      const { db, workspaceId, target } = await analyzedWorld();
      const owner = target.admin.userId!;
      const story = await createStory(target.organization, workspaceId, owner);
      const moving = await createTask(target.organization, workspaceId, owner, { story_id: story.id, position: 'a2' });
      const after = await createTask(target.organization, workspaceId, owner, { story_id: story.id, position: 'a0' });
      await createTask(target.organization, workspaceId, owner, { story_id: story.id, position: 'a1' });
      const siblings = siblingStatements(db, workspaceId, story.id, moving.id);

      for (const statement of [siblings.last(), siblings.first(), siblings.next(after)]) {
        const plan = await planOf(statement);
        expect(plan, plan).toMatch(/SEARCH tasks USING INDEX tasks_story \(story_id=\?/);
        // position の順を索引で得る。id が第2ソートキーなので同じ position 内の並べ替えは許容する。
        const sorts = plan.split('\n').filter((detail) => detail.includes('TEMP B-TREE'));
        for (const sort of sorts) {
          expect(sort).toMatch(/FOR (?:RIGHT PART|LAST TERM) OF (?:THE )?ORDER BY/);
        }
      }
      expect(await planOf(siblings.ties(after))).toMatch(/USING INDEX tasks_story \(story_id=\? AND position=\?\)/);
      expect(await planOf(siblings.byId(after.id))).toMatch(/USING INDEX sqlite_autoindex_tasks_1 \(id=\?\)/);
      expect(await db.first(siblings.byId(after.id))).toEqual({ id: after.id, position: after.position });
    });

    test('ストーリー配下の末尾は tasks_story の位置順で引く', async () => {
      const { db, workspaceId, target } = await analyzedWorld();
      const story = await createStory(target.organization, workspaceId, target.admin.userId!);
      const plan = await planOf(lastPositionStatement(db, workspaceId, story.id));
      expect(plan).toMatch(/USING INDEX tasks_story \(story_id=\?\)/);
      expect(plan).not.toMatch(/TEMP B-TREE/);
    });
  });
});

describe('backlog-tree の絞り込みと組織の分離', () => {
  test('別の組織と別のワークスペースの担当、区分、リポジトリ、エピックの ID は、何にも当たらない', async () => {
    const w = await world();
    const other = await createTarget();
    const otherAdmin = other.admin.userId!;
    const otherCategory = await createCategory(other.organization, other.workspace.id);
    const otherRepository = await createRepository(other.organization, other.workspace.id);
    const otherEpic = await createEpic(other.organization, other.workspace.id, otherAdmin);
    const otherStory = await createStory(other.organization, other.workspace.id, otherAdmin, {
      epic_id: otherEpic.id,
      category_id: null,
    });
    await createTask(other.organization, other.workspace.id, otherAdmin, {
      story_id: otherStory.id,
      assignee_user_id: other.member.userId,
      repository_id: otherRepository.id,
    });
    await createTask(other.organization, other.workspace.id, otherAdmin, {
      category_id: otherCategory.id,
      assignee_user_id: other.member.userId,
    });
    // 同じ組織の別のワークスペースの区分、リポジトリ、エピック
    const { organization } = w.target;
    const elsewhere = w.target.otherWorkspace.id;
    const elsewhereCategory = await createCategory(organization, elsewhere);
    const elsewhereRepository = await createRepository(organization, elsewhere);
    const elsewhereEpic = await createEpic(organization, elsewhere, w.target.admin.userId!);
    const elsewhereStory = await createStory(organization, elsewhere, w.target.admin.userId!, {
      epic_id: elsewhereEpic.id,
    });
    await createTask(organization, elsewhere, w.target.admin.userId!, {
      story_id: elsewhereStory.id,
      repository_id: elsewhereRepository.id,
      assignee_user_id: w.target.bystander.userId,
    });
    await createTask(organization, elsewhere, w.target.admin.userId!, { category_id: elsewhereCategory.id });
    // 別の組織の依頼先と、それが付いたタスク
    const otherDelegatee = await createDelegatee(other.organization);
    await createTask(other.organization, other.workspace.id, otherAdmin, { delegatee_id: otherDelegatee.id });
    // 同じ組織の依頼先が、別のワークスペースのタスクにだけ付いている
    const elsewhereDelegatee = await createDelegatee(organization, { name: '別の場所の依頼先' });
    await createTask(organization, elsewhere, w.target.admin.userId!, { delegatee_id: elsewhereDelegatee.id });

    const empty = { epics: [], stories: [], tasks: [] };
    for (const filter of [
      { assignee_user_id: other.member.userId },
      { category_id: otherCategory.id },
      { repository_id: otherRepository.id },
      { epic_id: otherEpic.id },
      { assignee_user_id: w.target.bystander.userId },
      { category_id: elsewhereCategory.id },
      { repository_id: elsewhereRepository.id },
      { epic_id: elsewhereEpic.id },
      { delegatee_id: otherDelegatee.id },
      { delegatee_id: elsewhereDelegatee.id },
    ] satisfies Filter[]) {
      const body = await treeBody(w.target, filter);
      expect(shape(body), JSON.stringify(filter)).toEqual(empty);
      // 選択肢にも、別の組織と別のワークスペースの人は出ない
      expect(body.choices.assignees.map((person) => person.id)).not.toContain(other.member.userId);
      expect(body.choices.assignees.map((person) => person.id)).not.toContain(w.target.bystander.userId);
    }
    // 別の組織のワークスペースは、絞り込みを付けても 404
    const res = await post(app, backlogTree, {
      slug: w.target.slug,
      token: w.target.member.token,
      body: { workspace_id: other.workspace.id, category_id: otherCategory.id, query: 'api' },
    });
    expect(res.status).toBe(404);
  });
});
