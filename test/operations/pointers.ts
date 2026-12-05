// 組織の中の操作ごとのテスト用の関数（docs/development.md の「操作の定義」）。操作を src/server/operations/index.ts の一覧に足したら、
// 同じ PR でここに足す。足し忘れると test/operation-registry.test.ts が落ちる。
// キーは操作の名前。値は、対象の組織の行を指す成功する入力を作る関数（別の組織の対象を渡すと 404 になる入力）。
// 組織の外の操作は、入力が必須の項目を持つときだけ足す（運用者の操作は、成功する入力を作る）
import { env } from 'cloudflare:workers';
import { PRIVACY_VERSION, TERMS_VERSION } from '../../src/lib/legal/versions.ts';
import { commonDb, orgDb } from '../../src/server/db/index.ts';
import { encryptCredential } from '../../src/server/crypto/credential.ts';
import { uuidv7 } from '../../src/server/uuid.ts';
import { now } from '../../src/shared/clock.ts';
import { createFakeGithub } from '../auth/fake-github.ts';
import { createFakePatGithub, fakePat, fakeRepos } from '../import/fake-github-pat.ts';
import { githubUser } from '../auth/helpers.ts';
import {
  createAccount,
  createAttachment,
  createBoardColumn,
  createCategory,
  createComment,
  createConnection,
  createDetailField,
  createDelegatee,
  createEpic,
  createInvitation,
  createMembership,
  createOrganization,
  createOrganizationHoliday,
  createRepository,
  createSprint,
  createSprintEntry,
  createStory,
  createTask,
  createTaskSource,
  createUser,
  createWorkspace,
} from '../factories.ts';
import { feedbackImageRef } from '../../src/shared/operations/operator/feedback.ts';
import { storeFeedback } from '../feedback/stored.ts';
import { storeAvatar } from '../me-avatar-helpers.ts';
import { insertApiToken } from './api-token.ts';
import type { Pointers } from './harness.ts';
import { fakeFeedbackGithubResponse } from '../feedback/fake-github-app.ts';
import { SUSPENDED_AT, testEnv, type Person, type Target } from './world.ts';

// 運用者の操作が問い合わせる GitHub。chunks.ts の defineProductionChunk が fetcher を createApp に渡す
export const operatorGithub = createFakeGithub();

// 接続の操作が問い合わせる、PAT で呼ぶ GitHub。PAT（Authorization が `Bearer github_pat_` で始まる呼び出し）だけをこちらに向け、
// ほかはログインの偽物（operatorGithub）に向ける。chunks.ts の defineProductionChunk が registryFetcher を createApp に渡す
export const patGithub = createFakePatGithub();
export const registryFetcher: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  // カスタマーポータルを開く操作（Issue #1903）が呼ぶ Stripe。架空のポータルの URL を返す
  if (request.url === 'https://api.stripe.com/v1/billing_portal/sessions') {
    return Response.json({
      id: 'bps_FAKEregistry',
      object: 'billing_portal.session',
      url: 'https://billing.stripe.com/p/session/test_FAKEregistry',
    });
  }
  // Checkout を作る操作（Issue #1902）が呼ぶ Stripe。架空の Checkout の URL を返す
  if (new URL(request.url).origin === 'https://api.stripe.com') {
    return Response.json({
      id: 'cs_test_FAKEregistry',
      object: 'checkout.session',
      url: 'https://checkout.stripe.com/c/pay/cs_test_FAKEregistry',
    });
  }
  const feedback = fakeFeedbackGithubResponse(request);
  if (feedback !== undefined) return feedback;
  return (request.headers.get('authorization') ?? '').startsWith('Bearer github_pat_')
    ? patGithub.fetcher(input, init)
    : operatorGithub.fetcher(input, init);
};

// 呼ぶ人（対象の組織の人でなければ管理者）が登録した接続を、対象のワークスペースに作る。認証情報は本物の暗号で暗号化して置く。
// 偽の GitHub には、その PAT で候補になるリポジトリ 2 件（ID は 1000 と 1001）を持たせる
async function connectionFor(target: Target, caller: Person) {
  const owner = personOf(target, caller) ?? target.admin;
  await ensureMembership(target, target.workspace.id, owner.userId!);
  const pat = fakePat(crypto.randomUUID());
  patGithub.addAccount(pat, { type: 'User', id: 7_000_001, login: 'guild-fake' }, fakeRepos(2));
  const id = uuidv7();
  const sealed = await encryptCredential(env, pat, id);
  return createConnection(target.organization, target.workspace.id, owner.userId!, {
    id,
    credential_ciphertext: sealed.ciphertext,
    credential_key_version: sealed.keyVersion,
    credential_last4: pat.slice(-4),
  });
}

// そのワークスペースに今の所属が無ければ、一般のメンバーとして作る
async function ensureMembership(target: Target, workspaceId: string, userId: string): Promise<void> {
  const db = orgDb(env, target.organization.verified);
  const current = await db.first(
    db.statement((q) =>
      q
        .selectFrom('memberships')
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .where('user_id', '=', userId)
        .where('left_at', 'is', null),
    ),
  );
  if (current === undefined) await createMembership(target.organization, workspaceId, userId, { role: 'member' });
}

// 対象のワークスペースのタスクに、呼ぶ人が書いたコメントを作る。呼ぶ人が対象の組織の人でなければ（別の組織の対象を指すとき）、
// 対象の組織の管理者が書いたコメントにする
async function commentFor(target: Target, caller: Person) {
  const people = [target.admin, target.leader, target.member, target.bystander];
  const author = people.find((person) => person.userId !== null && person.userId === caller.userId) ?? target.admin;
  const task = await createTask(target.organization, target.workspace.id, target.admin.userId!);
  return createComment(target.organization, target.workspace.id, task.id, author.userId!);
}

// 呼ぶ人が対象の組織の人なら、その人を返す（別の組織の対象を指すときは undefined）
function personOf(target: Target, caller: Person): Person | undefined {
  const people = [target.admin, target.leader, target.member, target.bystander];
  return people.find((person) => person.userId !== null && person.userId === caller.userId);
}

// 進行中のスプリントは1つなので、新しく始める入力を作る前に、前の呼び出しで始めたものを終了にして空ける
async function closeActiveSprints(target: Target): Promise<void> {
  const db = orgDb(env, target.organization.verified);
  await db.run(
    db.statement((q) =>
      q
        .updateTable('sprints')
        .set({ status: 'closed' })
        .where('workspace_id', '=', target.workspace.id)
        .where('status', '=', 'active'),
    ),
  );
}

// 個人のアカウントの GitHub のユーザーを足して返す。呼ぶたびに別の人
function newGithubUser() {
  const user = githubUser(`pointer-${crypto.randomUUID().slice(0, 8)}`);
  operatorGithub.addUser(user);
  return user;
}

async function wikiFor(target: Target, organization = false, author = target.member) {
  const id = crypto.randomUUID();
  const db = orgDb(env, target.organization.verified);
  const stamp = '2026-11-03T00:00:00.000Z';
  await db.batch([
    db.statement((q) =>
      q.insertInto('wiki_pages').values({
        id,
        organization_id: organization ? target.organization.id : null,
        workspace_id: organization ? null : target.workspace.id,
        parent_id: null,
        title: '手順',
        body_md: '本文',
        version: 1,
        position: 'a0',
        created_by: author.userId!,
        updated_by: author.userId!,
        created_at: stamp,
        updated_at: stamp,
        deleted_at: null,
        deleted_by: null,
      }),
    ),
    db.statement((q) =>
      q.insertInto('wiki_page_revisions').values({
        page_id: id,
        version: 1,
        title: '手順',
        body_md: '本文',
        saved_by: author.userId!,
        saved_at: stamp,
      }),
    ),
  ]);
  return id;
}

// 依頼先の書き込みは自分用だけ。権限を網羅するfixtureの人はそのままに、
// この操作で使う組織だけを自分用にする（製品からは本人1人で作られる）。
async function prepareDelegatees(target: Target): Promise<void> {
  const db = commonDb(env);
  await db.run(
    db.statement((q) =>
      q
        .updateTable('organizations')
        .set({ kind: 'personal', created_by_account_id: target.admin.accountId })
        .where('id', '=', target.organization.id),
    ),
  );
}

// 組織に架空の Stripe の顧客（と、subscribed ならサブスクリプション）を結ぶ。同じ組織に2回呼んでも1行のまま（Issue #1903）
async function linkStripeCustomer(organizationId: string, subscribed: boolean): Promise<void> {
  const db = commonDb(env);
  const suffix = organizationId.replaceAll('-', '');
  await db.batch([
    db.statement((q) =>
      q
        .insertInto('stripe_customers')
        .values({
          organization_id: organizationId,
          stripe_customer_id: `cus_FAKEregistry${suffix}`,
          stripe_subscription_id: subscribed ? `sub_FAKEregistry${suffix}` : null,
          created_at: '2026-11-01T00:00:00.000Z',
          updated_at: '2026-11-01T00:00:00.000Z',
        })
        .onConflict((conflict) => conflict.column('organization_id').doNothing()),
    ),
  ]);
}

// 請求の組織外操作用に、呼ぶ本人へ独立した請求権限だけを用意する。
async function billingFor(caller: Person, status: 'active' | 'pending' = 'active') {
  const organization = await createOrganization();
  const db = commonDb(env);
  const id = uuidv7();
  await db.batch([
    db.statement((q) =>
      q.insertInto('billing_administrators').values({
        id,
        organization_id: organization.id,
        account_id: caller.accountId,
        status,
        invited_by: caller.accountId,
        is_bootstrap: status === 'pending' ? 1 : 0,
        created_at: '2026-11-01T00:00:00.000Z',
        updated_at: '2026-11-01T00:00:00.000Z',
      }),
    ),
  ]);
  return { organization, id };
}

export const pointers: Pointers = {
  'feedback-submit': async () => ({
    text: '画面についての感想です',
    route_id: '/',
    url: new URL('/', testEnv.PUBLIC_ORIGIN).href,
  }),
  'billing-admin-list': async (_target, caller) => ({ slug: (await billingFor(caller)).organization.slug }),
  'billing-organization-summary': async (_target, caller) => ({
    slug: (await billingFor(caller)).organization.slug,
  }),
  'billing-plan-change': async (_target, caller) => ({
    slug: (await billingFor(caller)).organization.slug,
    plan: 'team',
    billing_interval: 'monthly',
    expected: null,
  }),
  // 請求のフラグをオンにした env で呼ぶ（chunks.ts の envFor）。未契約の担当組織に Checkout を作る
  'billing-checkout-start': async (_target, caller) => ({
    slug: (await billingFor(caller)).organization.slug,
    plan: 'team',
    billing_interval: 'monthly',
  }),
  // 請求のフラグをオンにした env で呼ぶ（chunks.ts の envFor）。Stripe の顧客を結んだ担当組織のポータルを開く
  'billing-portal-start': async (_target, caller) => {
    const { organization } = await billingFor(caller);
    await linkStripeCustomer(organization.id, false);
    return { slug: organization.slug };
  },
  'billing-admin-invite': async (_target, caller) => ({
    slug: (await billingFor(caller)).organization.slug,
    account_id: (await createAccount()).id,
  }),
  'billing-invitation-respond': async (_target, caller) => ({
    invitation_id: (await billingFor(caller, 'pending')).id,
    accept: true,
  }),
  'billing-admin-remove': async (_target, caller) => {
    const fixture = await billingFor(caller);
    return { slug: fixture.organization.slug, administrator_id: fixture.id };
  },
  'operator-billing-admin-invite': async () => ({
    slug: (await createOrganization()).slug,
    account_id: (await createAccount()).id,
  }),

  // 送られたフィードバックを R2 に置き、その ID を指す（運用者だけが見る。組織の外の操作）
  'operator-feedback': async () => ({ id: (await storeFeedback()).feedbackId }),
  'operator-feedback-image': async () => {
    const stored = await storeFeedback();
    return { id: feedbackImageRef(stored.feedbackId, stored.imageIds[0]!) };
  },

  'delegatee-list': { noReference: {} },
  'delegatee-create': {
    noReference: { name: '白川 葵' },
    prepare: async (target) => {
      await prepareDelegatees(target);
      // 同じfixtureへの複数の成功呼び出しで、同名の拒否に当たらないよう準備する。
      const db = orgDb(env, target.organization.verified);
      await db.run(
        db.statement((q) =>
          q
            .updateTable('delegatees')
            .set({ deleted_at: '2026-11-10T00:00:00.000Z', updated_at: '2026-11-10T00:00:00.000Z' })
            .where('organization_id', '=', target.organization.id)
            .where('name', '=', '白川 葵')
            .where('deleted_at', 'is', null),
        ),
      );
    },
  },
  'delegatee-update': async (target) => {
    await prepareDelegatees(target);
    const delegatee = await createDelegatee(target.organization);
    return { delegatee_id: delegatee.id, name: `依頼先-${delegatee.id}` };
  },
  'delegatee-delete': async (target) => {
    await prepareDelegatees(target);
    return { delegatee_id: (await createDelegatee(target.organization)).id };
  },
  'task-delegate': async (target) => {
    await prepareDelegatees(target);
    const task = await createTask(target.organization, target.workspace.id, target.admin.userId!, {
      assignee_user_id: target.admin.userId!,
    });
    return {
      workspace_id: target.workspace.id,
      task_id: task.id,
      delegatee_id: (await createDelegatee(target.organization)).id,
    };
  },
  'attachment-list': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
  }),
  'attachment-delete': async (target, caller) => {
    const owner = personOf(target, caller) ?? target.admin;
    const task = await createTask(target.organization, target.workspace.id, target.admin.userId!);
    const row = await createAttachment(target.organization, target.workspace.id, owner.userId!, {
      task_id: task.id,
      attached_at: '2026-11-03T00:00:00.000Z',
    });
    await env.ATTACHMENTS.put(row.object_key, 'x');
    return { workspace_id: target.workspace.id, task_id: task.id, attachment_id: row.id };
  },

  'favorite-list': { noReference: {} },
  'favorite-set': async (target) => ({
    target_type: 'wiki_page',
    target_id: await wikiFor(target, true),
    is_favorite: true,
  }),
  'org-wiki-delete': async (target, caller) => ({
    page_id: await wikiFor(target, true, personOf(target, caller) ?? target.admin),
  }),
  'workspace-wiki-delete': async (target, caller) => ({
    workspace_id: target.workspace.id,
    page_id: await wikiFor(target, false, personOf(target, caller) ?? target.admin),
  }),
  attachments: async (target, caller) => {
    const person = personOf(target, caller) ?? target.admin;
    const workspaceId = person.userId === target.bystander.userId ? target.otherWorkspace.id : target.workspace.id;
    const row = await createAttachment(target.organization, workspaceId, person.userId!);
    await env.ATTACHMENTS.put(row.object_key, 'x');
    return { id: row.id };
  },
  'workspace-wiki-revisions': async (target) => ({ workspace_id: target.workspace.id, page_id: await wikiFor(target) }),
  'org-wiki-revisions': async (target) => ({ page_id: await wikiFor(target, true) }),
  'org-wiki-search': { noReference: { query: '手順' } },
  'workspace-wiki-search': async (target) => ({ workspace_id: target.workspace.id, query: '手順' }),
  'org-wiki-move': async (target) => ({ page_id: await wikiFor(target, true), parent_id: null }),
  'workspace-wiki-move': async (target) => ({
    workspace_id: target.workspace.id,
    page_id: await wikiFor(target),
    parent_id: null,
  }),
  'org-wiki-tree': { noReference: {} },
  'org-wiki-create': async (target) => ({ parent_id: await wikiFor(target, true), title: '手順', body_md: '本文' }),
  'org-wiki-upload': async (target) => ({
    parent_id: await wikiFor(target, true),
    files: [{ file_name: '手順.md', body_md: '本文' }],
  }),
  'workspace-wiki-upload': async (target) => ({
    workspace_id: target.workspace.id,
    parent_id: await wikiFor(target),
    files: [{ file_name: '手順.md', body_md: '本文' }],
  }),
  'org-wiki-page': async (target) => ({ page_id: await wikiFor(target, true) }),
  'org-wiki-update': async (target) => ({
    page_id: await wikiFor(target, true),
    read_version: 1,
    title: '新しい手順',
    body_md: '直した本文',
  }),
  'workspace-wiki-tree': async (target) => ({ workspace_id: target.workspace.id }),
  'workspace-wiki-create': async (target) => ({ workspace_id: target.workspace.id, title: '手順', body_md: '本文' }),
  'workspace-wiki-page': async (target) => ({ workspace_id: target.workspace.id, page_id: await wikiFor(target) }),
  'workspace-wiki-update': async (target) => ({
    workspace_id: target.workspace.id,
    page_id: await wikiFor(target),
    read_version: 1,
    title: '新しい手順',
    body_md: '直した本文',
  }),
  // 入力は空。組織は URL の slug で決まる
  organization: { noReference: {} },
  'notification-list': { noReference: {} },
  'notification-unread-count': { noReference: {} },
  'notification-read-all': { noReference: {} },
  'notification-read': async (target, caller) => {
    const db = orgDb(env, target.organization.verified);
    const id = uuidv7();
    await db.batch([
      db.statement((q) =>
        q.insertInto('notifications').values({
          id,
          user_id: (personOf(target, caller) ?? target.admin).userId!,
          kind: 'attachment_quota_warning',
          payload_json: JSON.stringify({ used_bytes: 81, quota_bytes: 100 }),
          created_at: '2026-11-10T00:00:00.000Z',
        }),
      ),
    ]);
    return { id };
  },
  today: { noReference: {} },
  'my-gantt': { noReference: { from: '2026-11-01', to: '2026-11-30' } },
  'recent-activity': { noReference: {} },
  'first-steps': { noReference: {} },
  // 最初のリーダーに、対象の組織の管理者を指す。別の組織の管理者を指すと 404
  'onboarding-workspace-prepare': {
    noReference: { timezone: 'Asia/Tokyo' },
    // 入力は行を指さないが、再利用できる管理者自身のリーダー所属を準備する。
    // closed用のfixtureでもotherWorkspaceは開いている。
    prepare: async (target) => {
      const db = orgDb(env, target.organization.verified);
      const existing = await db.first(
        db.statement((q) =>
          q
            .selectFrom('memberships')
            .select('id')
            .where('workspace_id', '=', target.otherWorkspace.id)
            .where('user_id', '=', target.admin.userId!)
            .where('left_at', 'is', null),
        ),
      );
      if (!existing)
        await createMembership(target.organization, target.otherWorkspace.id, target.admin.userId!, { role: 'leader' });
    },
  },
  'workspace-create': async (target) => ({
    name: '保守チーム',
    timezone: 'Asia/Tokyo',
    leader_user_id: target.admin.userId,
  }),
  // 呼んだ人自身の users.theme を書く。入力は組織の中の行を指さない（人は ID でなく呼んだ人で決まる）
  'me-theme-update': { noReference: { theme: 'simple_dark' } },
  'capacity-settings': async (target, caller) => ({ user_id: (personOf(target, caller) ?? target.member).userId }),
  'capacity-settings-update': async (target, caller) => {
    const at = now();
    const next = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
    return {
      user_id: (personOf(target, caller) ?? target.member).userId,
      effective_month: next.toISOString().slice(0, 7),
      daily_hours: 6,
      tolerance_percent: 12.5,
      working_weekdays: 62,
    };
  },
  'capacity-period-update': async (target, caller) => ({
    user_id: (personOf(target, caller) ?? target.member).userId,
    work_start_on: '2026-11-03',
    work_end_on: null,
  }),
  'capacity-override-set': async (target, caller) => ({
    user_id: (personOf(target, caller) ?? target.member).userId,
    month: now().toISOString().slice(0, 7),
    hours: 64,
  }),
  'capacity-override-delete': async (target, caller) => ({
    user_id: (personOf(target, caller) ?? target.member).userId,
    month: now().toISOString().slice(0, 7),
  }),
  'user-time-off-list': async (target, caller) => ({ user_id: (personOf(target, caller) ?? target.member).userId }),
  'user-time-off-set': async (target, caller) => ({
    user_id: (personOf(target, caller) ?? target.member).userId,
    off_on: '2026-12-02',
    kind: 'full',
  }),
  'user-time-off-delete': async (target, caller) => ({
    user_id: (personOf(target, caller) ?? target.member).userId,
    off_on: '2026-12-02',
  }),
  // 自分のプロフィール画像（Issue #1265）。上げる・外す操作は入力に人の ID を持たず、呼んだ人の行だけを触る。
  // 上げる本文は一覧の検査の SMALL_FILE（1×1 の PNG）。外す操作は画像が無くても成功する
  'me-avatar-upload': { noReference: {} },
  'me-avatar-delete': { noReference: {} },
  // 呼ぶたびに、対象の組織に別の人を作り、その人の画像の行と R2 のファイルを置く（1人1行なので人を分ける）。
  // 別の組織の対象を渡すと、その組織の画像の ID になり、自分の組織では 404
  'user-avatar': async (target) => {
    const user = await createUser(target.organization);
    return { id: (await storeAvatar(target.organization, user.id)).id };
  },
  'organization-holiday-list': { noReference: {} },
  // 日付は組織の中の行を指さない（登録済みなら飛ばすだけで成功する）
  'organization-holiday-add': { noReference: { holidays: [{ holiday_on: '2026-11-03', name: '文化の日' }] } },
  // 呼ぶたびに、対象の組織に別の日付の休日を作る（消した日付は続けて消せないため）。
  // 別の組織の対象を渡すと、その組織にだけある日付になり、自分の組織では 404
  'organization-holiday-delete': async (target) => ({
    holiday_on: (await createOrganizationHoliday(target.organization, target.admin.userId!)).holiday_on,
  }),
  // カーソルを渡さなければ最新から読む。組織は URL の slug で決まる
  'organization-history': { noReference: {} },
  'source-payload-setting': { noReference: {} },
  'source-payload-setting-update': { noReference: { stores_source_payload: true } },
  // 組織の契約は URL の slug の組織で決まる。未契約の組織に定額プランを付ける
  'organization-plan-change': { noReference: { plan: 'team', billing_interval: 'monthly', expected: null } },
  // 請求のフラグをオンにした env で呼ぶ（chunks.ts の envFor）。URL の slug の組織に Checkout を作る
  'organization-checkout-start': { noReference: { plan: 'team', billing_interval: 'monthly' } },
  // 請求のフラグと組織の管理者用のポータルの設定を置いた env で呼ぶ（chunks.ts の envFor）。URL の slug の組織に
  // Stripe の顧客とサブスクリプションを結んでおき、その組織のポータルを開く
  'organization-portal-start': {
    noReference: {},
    prepare: async (target) => linkStripeCustomer(target.organization.id, true),
  },
  // 組織のユーザーの管理。呼ぶたびに対象の組織に別の人を作る（別の組織の対象を渡すと、その組織の人を指して 404）
  'user-list': { noReference: {} },
  'user-admin-update': async (target) => ({
    user_id: (await createUser(target.organization)).id,
    is_admin: true,
  }),
  'user-disable': async (target) => {
    const user = await createUser(target.organization);
    await createMembership(target.organization, target.workspace.id, user.id);
    return { user_id: user.id };
  },
  'user-enable': async (target) => ({
    user_id: (await createUser(target.organization, { disabled_at: '2026-10-21T00:00:00.000Z' })).id,
  }),
  'workspace-list': { noReference: {} },
  'workspace-leader-candidates': { noReference: {} },
  workspace: async (target) => ({ workspace_id: target.workspace.id }),
  'member-list': async (target) => ({ workspace_id: target.workspace.id }),
  // 同じ値を続けて送っても、書かずに成功する
  'workspace-sprint-naming-update': async (target) => ({
    workspace_id: target.workspace.id,
    sprint_name_template: 'スプリント{n}',
    sprint_number_next: 1,
  }),
  'workspace-issue-prefix-set': async (target) => ({
    workspace_id: target.workspace.id,
    issue_prefix: 'SCRUM',
  }),
  'workspace-point-rate-list': async (target) => ({ workspace_id: target.workspace.id }),
  'workspace-point-rate-set': async (target) => ({
    workspace_id: target.workspace.id,
    effective_month: '2099-01',
    hours_per_point: 6,
  }),
  'workspace-dod-update': async (target) => ({
    workspace_id: target.workspace.id,
    definition_of_done_md: '- レビューを通した',
  }),
  // 成功すると状態が変わるので、呼ぶたびに別のワークスペースを作る（続けて呼ぶと 409 になるため）。
  // 閉じた対象（createTarget({ closed: true })）では閉じたワークスペースそのものを指し、閉じたものへの書き込みが 409 になることを見る
  'workspace-close': async (target) => ({
    workspace_id:
      target.workspace.closed_at == null
        ? (await createWorkspace(target.organization, target.admin.userId!)).id
        : target.workspace.id,
  }),
  // 呼ぶたびに閉じたワークスペースを作る
  'workspace-reopen': async (target) => ({
    workspace_id: (
      await createWorkspace(target.organization, target.admin.userId!, { closed_at: '2026-10-22T00:00:00.000Z' })
    ).id,
  }),
  'workspace-delete': async (target) => {
    const workspace = await createWorkspace(target.organization, target.admin.userId!, {
      closed_at: '2026-10-22T00:00:00.000Z',
    });
    return { workspace_id: workspace.id, confirm_name: workspace.name };
  },
  'invitee-resolve': async (target) => ({
    workspace_id: target.workspace.id,
    provider: 'github',
    username: newGithubUser().login,
  }),
  // 呼ぶたびに別の人を招待する（同じ人を続けて招待すると 409 になるため）
  'invitation-create': async (target) => {
    const user = newGithubUser();
    return {
      workspace_id: target.workspace.id,
      provider: 'github',
      username: user.login,
      login_subject: String(user.id),
      role: 'member',
    };
  },
  // 呼ぶたびに承諾待ちの招待を作る（取り消した招待を続けて取り消すと 409 になるため）
  'invitation-revoke': async (target) => ({
    workspace_id: target.workspace.id,
    invitation_id: (
      await createInvitation(target.organization, target.workspace.id, target.admin.userId!, {
        provider: 'github',
        subject: `pointer-${crypto.randomUUID()}`,
      })
    ).id,
  }),
  // 呼ぶたびに、一般のメンバーを1人足して、その人をリーダーにする（同じ人を続けてリーダーにすると、2回目は何も書かないため。
  // 対象の一般のメンバー（target.member）を指すと、リーダーになって権限の検査の「一般のメンバーは 403」が崩れる）
  'membership-role-update': async (target) => {
    const user = await createUser(target.organization, { name: '朝霧 律' });
    await createMembership(target.organization, target.workspace.id, user.id, { role: 'member' });
    return { workspace_id: target.workspace.id, user_id: user.id, role: 'leader' };
  },
  // 対象の一般のメンバー（target.member）を指す。一般のメンバーは自分なら抜けられ、リーダーと管理者は外せるので、どの呼ぶ人でも通る。
  // 抜けた所属は続けて抜けられないので、呼ぶたびに今の所属を作り直す。別のワークスペース（otherWorkspace）にも所属させ、
  // 抜けても入れる組織を失わない（同じ describe の後の検査が、入れる組織を持つ人で動くようにするため）
  'membership-leave': async (target) => {
    const userId = target.member.userId!;
    await ensureMembership(target, target.workspace.id, userId);
    await ensureMembership(target, target.otherWorkspace.id, userId);
    return { workspace_id: target.workspace.id, user_id: userId };
  },
  // 入力は空。呼んだ人のログインに当たる、この組織の招待を返す
  'invitation-list': { noReference: {} },
  // 呼ぶたびに対象の組織に新しいワークスペースを作り、呼ぶ人を招待する（承諾すると所属するので、同じワークスペースには続けて承諾できない）。
  // 別の組織の対象を渡すと、招待はその組織の行なので、自分の組織の slug では 404
  'invitation-accept': async (target, caller) => {
    const workspace = await createWorkspace(target.organization, target.admin.userId!);
    return {
      invitation_id: (await createInvitation(target.organization, workspace.id, target.admin.userId!, caller.login)).id,
    };
  },
  // 呼ぶたびに対象の組織に新しいワークスペースを作り、呼ぶ人を招待する（辞退した招待は続けて辞退できない）
  'invitation-decline': async (target, caller) => {
    const workspace = await createWorkspace(target.organization, target.admin.userId!);
    return {
      invitation_id: (await createInvitation(target.organization, workspace.id, target.admin.userId!, caller.login)).id,
    };
  },
  'password-change': {
    noReference: { current_password: 'guild-password-before', new_password: 'guild-password-after' },
  },
  'token-create': { noReference: { name: '分離の検査', scope: 'read' } },
  'consent-record': { noReference: { terms_version: TERMS_VERSION, privacy_version: PRIVACY_VERSION } },
  // 呼ぶ人の行を指す。取消は二度目も成功するので、呼ぶたびに作らなくてよいが、作り直して他の検査と独立にする
  'token-notice-seen': { noReference: { created_at: '2026-01-01T00:00:00.000Z' } },
  'token-revoke': async (_target, caller) => ({ id: (await insertApiToken(caller.accountId)).hash }),
  'resolve-github-user': async () => ({ username: newGithubUser().login }),
  // slug は呼ぶたびに別の値にする（重なると 409 になる）
  'create-organization': async () => {
    const user = newGithubUser();
    return {
      slug: `pointer-${crypto.randomUUID().slice(0, 8)}`,
      name: '分離の検査の組織',
      admin: { provider: 'github', username: user.login, login_subject: String(user.id) },
    };
  },
  // お試し中の組織は1アカウントにつき1つまでなので、同じ運用者が一覧の検査で何度も成功させられるよう、
  // 呼ぶ前にその人が作った組織のお試しを終えた状態（trial_ends_on が NULL）にして、slug は呼ぶたびに別の値にする
  'create-my-organization': async (_target, caller) => {
    const db = commonDb(env);
    await db.run(
      db.statement((q) =>
        q
          .updateTable('organizations')
          .set({ trial_ends_on: null })
          .where('created_by_account_id', '=', caller.accountId),
      ),
    );
    return { slug: `mine-${crypto.randomUUID().slice(0, 8)}`, name: '分離の検査の組織' };
  },
  // 自分用は1アカウントに1つ（部分 UNIQUE 索引）なので、同じ運用者が一覧の検査で何度も成功させられるよう、
  // 呼ぶ前にその人が作った組織の作成者を外す（NULL は索引で重ならない）。slug は呼ぶたびに別の値にする
  'account-profile-save': { noReference: { name: '分離の検査の名前', title: '' } },
  'create-personal-organization': async (_target, caller) => {
    const db = commonDb(env);
    await db.run(
      db.statement((q) =>
        q
          .updateTable('organizations')
          .set({ created_by_account_id: null })
          .where('created_by_account_id', '=', caller.accountId),
      ),
    );
    return { slug: `mine-${crypto.randomUUID().slice(0, 8)}` };
  },
  // 停止と再開は、呼ぶたびに別の組織を作る（対象の組織を停止すると、同じ describe の運用者でない人の検査が、組織の停止の 403 や 404 になるため。
  // 停止済みの組織を停止する、停止していない組織を再開するのは 409 になる）
  'organization-suspend': async () => ({ slug: (await createOrganization()).slug, kind: 'temporary' }),
  'organization-suspension-update': async () => ({
    slug: (await createOrganization({ suspended_at: SUSPENDED_AT })).slug,
    kind: 'cancellation',
  }),
  'organization-resume': async () => ({
    // 消す予定日は遠い先にする（過ぎると 409 の purge_due で再開できないため）
    slug: (await createOrganization({ suspended_at: SUSPENDED_AT, purge_on: '2999-12-31' })).slug,
  }),
  // 上限の変更は、呼ぶたびに別の組織を作る（同じ値への変更は何も書かないので、既定の小さい組織から標準へ変える）
  'organization-quota-update': async () => ({
    slug: (await createOrganization()).slug,
    member_limit: 50,
    attachment_quota_bytes: 100 * 1024 ** 3,
    expected: { member_limit: 15, attachment_quota_bytes: 30 * 1024 ** 3 },
  }),
  // 契約の変更は、呼ぶたびに別の未契約の組織を作る（同じ契約への変更は何も書かないため）
  'organization-storage-update': async () => ({
    slug: (await createOrganization({ kind: 'personal', member_limit: 1, attachment_quota_bytes: 1024 ** 3 })).slug,
    billing_interval: 'monthly',
    extra_10gb_units: 1,
    extra_50gb_units: 0,
    expected: null,
  }),
  'organization-plan-update': async () => ({
    slug: (await createOrganization()).slug,
    plan: 'small',
    billing_interval: 'yearly',
    expected: null,
  }),
  // 管理者の指名し直しは、呼ぶたびに別の組織を作り、別の人を指名する（対象の組織の users を消すと、同じ describe の検査が崩れるため）
  'organization-admin-reassign': async () => {
    const user = newGithubUser();
    return {
      slug: (await createOrganization()).slug,
      admin: { provider: 'github', username: user.login, login_subject: String(user.id) },
    };
  },
  'task-create': async (target) => ({ workspace_id: target.workspace.id, title: '見積もりを送る', points: 3 }),
  // 絞り込みの値も、対象の組織の行を指す（別の組織を指したときの当たり方は test/backlog-filter.test.ts）
  'gantt-view': async (target) => ({ workspace_id: target.workspace.id, from: '2026-11-01', to: '2026-11-30' }),
  'completion-list': async (target) => ({ workspace_id: target.workspace.id }),
  'backlog-completed-tasks': async (target) => ({ workspace_id: target.workspace.id, story_id: null }),
  'backlog-tree': async (target) => {
    const category = await createCategory(target.organization, target.workspace.id);
    const repository = await createRepository(target.organization, target.workspace.id);
    const epic = await createEpic(target.organization, target.workspace.id, target.admin.userId!);
    return {
      workspace_id: target.workspace.id,
      assignee_user_id: target.member.userId,
      category_id: category.id,
      repository_id: repository.id,
      epic_id: epic.id,
      query: '見積もり',
    };
  },
  'story-create': async (target) => ({ workspace_id: target.workspace.id, title: '見積もりを整える' }),
  'story-choices': async (target) => ({ workspace_id: target.workspace.id }),
  'story-get': async (target) => ({
    workspace_id: target.workspace.id,
    story_id: (await createStory(target.organization, target.workspace.id, target.admin.userId!)).id,
  }),
  // 呼ぶたびにストーリーを作る（変える欄が同じだと、2回目は何も書かないため）
  'story-update': async (target) => ({
    workspace_id: target.workspace.id,
    story_id: (await createStory(target.organization, target.workspace.id, target.admin.userId!)).id,
    title: `見直した ${crypto.randomUUID().slice(0, 8)}`,
  }),
  // 呼ぶたびに配下の無いストーリーを作る（完了にすると、2回目は 409 になるため）
  'story-complete': async (target) => ({
    workspace_id: target.workspace.id,
    story_id: (await createStory(target.organization, target.workspace.id, target.admin.userId!)).id,
  }),
  // 呼ぶたびに完了したストーリーを作る
  'story-reopen': async (target) => ({
    workspace_id: target.workspace.id,
    story_id: (
      await createStory(target.organization, target.workspace.id, target.admin.userId!, {
        completed_at: '2026-10-22T00:00:00.000Z',
        completed_by: target.admin.userId!,
      })
    ).id,
  }),
  'epic-create': async (target) => ({ workspace_id: target.workspace.id, title: '会員ランクを公開する' }),
  'epic-get': async (target) => ({
    workspace_id: target.workspace.id,
    epic_id: (await createEpic(target.organization, target.workspace.id, target.admin.userId!)).id,
  }),
  'epic-detail': async (target) => ({
    workspace_id: target.workspace.id,
    epic_id: (await createEpic(target.organization, target.workspace.id, target.admin.userId!)).id,
  }),
  // 呼ぶたびにエピックを作る（変える欄が同じだと、2回目は何も書かないため）
  'epic-update': async (target) => ({
    workspace_id: target.workspace.id,
    epic_id: (await createEpic(target.organization, target.workspace.id, target.admin.userId!)).id,
    title: `見直した ${crypto.randomUUID().slice(0, 8)}`,
  }),
  // 呼ぶたびに、配下が完了したストーリーを持つエピックを作る（クリアすると2回目は 409 になるため）。依頼主は呼ぶ人
  'epic-complete': async (target, caller) => {
    const requester = personOf(target, caller) ?? target.admin;
    const epic = await createEpic(target.organization, target.workspace.id, target.admin.userId!, {
      requester_user_id: requester.userId!,
    });
    await createStory(target.organization, target.workspace.id, target.admin.userId!, {
      epic_id: epic.id,
      completed_at: '2026-10-22T00:00:00.000Z',
      completed_by: target.admin.userId!,
    });
    return { workspace_id: target.workspace.id, epic_id: epic.id };
  },
  // 呼ぶたびにクリア済みのエピックを作る。依頼主は呼ぶ人
  'epic-reopen': async (target, caller) => {
    const requester = personOf(target, caller) ?? target.admin;
    const epic = await createEpic(target.organization, target.workspace.id, target.admin.userId!, {
      requester_user_id: requester.userId!,
      completed_at: '2026-10-22T00:00:00.000Z',
      completed_by: target.admin.userId!,
    });
    return { workspace_id: target.workspace.id, epic_id: epic.id };
  },
  // 呼ぶたびにエピックを作る（削除すると2回目は 404 になるため）。作った人は一般のメンバー（作った人なら削除できる）
  'epic-delete': async (target) => ({
    workspace_id: target.workspace.id,
    epic_id: (await createEpic(target.organization, target.workspace.id, target.member.userId!)).id,
    children: 'keep',
  }),
  // 呼ぶたびにストーリーを作る。作った人は一般のメンバー
  'story-delete': async (target) => ({
    workspace_id: target.workspace.id,
    story_id: (await createStory(target.organization, target.workspace.id, target.member.userId!)).id,
    children: 'delete',
  }),
  // 呼ぶたびにストーリーとタスクを作り、タスクをそのストーリーの下へ移す
  'task-move': async (target) => {
    const adminId = target.admin.userId!;
    const story = await createStory(target.organization, target.workspace.id, adminId);
    const task = await createTask(target.organization, target.workspace.id, adminId);
    return { workspace_id: target.workspace.id, task_id: task.id, story_id: story.id };
  },
  'story-move': async (target) => {
    const adminId = target.admin.userId!;
    const story = await createStory(target.organization, target.workspace.id, adminId);
    return { workspace_id: target.workspace.id, story_id: story.id, epic_id: null, after_story_id: null };
  },
  // 呼ぶたびに完了にしていないタスクを作る（同じタスクを続けて完了にすると 409 になるため）
  'task-complete': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!, { points: 2 })).id,
  }),
  // 呼ぶたびにスプリントの外で完了したタスクを作る（同じタスクを続けて戻すと 409 になるため）
  'task-reopen': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (
      await createTask(target.organization, target.workspace.id, target.admin.userId!, {
        completed_at: '2026-10-22T00:00:00.000Z',
        completed_by: target.admin.userId!,
      })
    ).id,
  }),
  'task-dependency-add': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
    prerequisite_task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
  }),
  'task-dependency-remove': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
    prerequisite_task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
  }),
  'task-dependency-candidates': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
    query: '',
  }),
  'task-detail': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
  }),
  // 呼ぶたびにタスクを作る（変える欄が同じだと、2回目は何も書かないため）
  'task-update': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
    title: `見直した ${crypto.randomUUID().slice(0, 8)}`,
  }),
  // 呼ぶたびに担当のいないタスクを作り、ワークスペースに今所属している一般のメンバーを担当にする（同じ担当だと、2回目は何も書かないため）。
  // 別の組織の対象を渡すと、タスクも担当も別の組織の行なので 404
  'task-assign': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
    assignee_user_id: target.member.userId,
  }),
  // 呼ぶたびに、呼ぶ人が担当する未完了のタスクを作り、印を付ける（印を付けられるのは担当者本人だけ）。
  // 呼ぶ人が対象の組織の人でなければ（別の組織の対象を指すとき）、対象の組織の管理者が担当するタスクにする
  'task-today-mark': async (target, caller) => ({
    workspace_id: target.workspace.id,
    task_id: (
      await createTask(target.organization, target.workspace.id, target.admin.userId!, {
        assignee_user_id: (personOf(target, caller) ?? target.admin).userId,
      })
    ).id,
    marked: true,
  }),
  'inbox-list': async (target) => ({ workspace_id: target.workspace.id }),
  // 呼ぶたびに、取り込み元に結んだ受信箱のタスクを作り、バックログへ入れる（入れたタスクは続けて入れられない）
  'inbox-to-backlog': async (target) => {
    const connection = await createConnection(target.organization, target.workspace.id, target.admin.userId!);
    const task = await createTask(target.organization, target.workspace.id, target.admin.userId!, {
      tray: 'inbox',
      is_imported: 1,
    });
    await createTaskSource(target.organization, target.workspace.id, task.id, connection.id);
    return { workspace_id: target.workspace.id, items: [{ task_id: task.id }] };
  },
  'archive-list': async (target) => ({ workspace_id: target.workspace.id }),
  // 呼ぶたびに、取り込み元に結んだバックログの取り込んだタスクを作り、アーカイブする（アーカイブしたタスクは続けてアーカイブできない）
  'task-archive': async (target) => {
    const connection = await createConnection(target.organization, target.workspace.id, target.admin.userId!);
    const task = await createTask(target.organization, target.workspace.id, target.admin.userId!, {
      tray: 'backlog',
      is_imported: 1,
    });
    await createTaskSource(target.organization, target.workspace.id, task.id, connection.id);
    return { workspace_id: target.workspace.id, task_ids: [task.id] };
  },
  // 呼ぶたびに、取り込み元に結んだアーカイブのタスクを作り、受信箱へ戻す（戻したタスクは続けて戻せない）
  'archive-to-inbox': async (target) => {
    const connection = await createConnection(target.organization, target.workspace.id, target.admin.userId!);
    const task = await createTask(target.organization, target.workspace.id, target.admin.userId!, {
      tray: 'archive',
      is_imported: 1,
    });
    await createTaskSource(target.organization, target.workspace.id, task.id, connection.id);
    return { workspace_id: target.workspace.id, task_ids: [task.id] };
  },
  'task-history': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
  }),
  // 呼ぶたびに、一般のメンバーが作ったタスクを作る（削除できるのは作った人とリーダーなので、メンバーも通る。削除したタスクは続けて削除できない）
  'task-delete': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.member.userId!)).id,
  }),
  // 呼ぶたびに、一般のメンバーが作ったタスクを作る（変えられるのは作った人とリーダーなので、メンバーも通る。変えたタスクは続けて変えられない）
  'task-convert': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.member.userId!)).id,
    kind: 'story',
  }),
  // 呼ぶたびに、一般のメンバーが作ったストーリーを作る（変えられるのは作った人とリーダーなので、メンバーも通る。変えたストーリーは続けて変えられない）
  'story-convert': async (target) => ({
    workspace_id: target.workspace.id,
    story_id: (await createStory(target.organization, target.workspace.id, target.member.userId!)).id,
    kind: 'task',
  }),
  // 呼ぶたびに、一般のメンバーが作ったエピックを作る（同じく、変えたエピックは続けて変えられない）
  'epic-convert': async (target) => ({
    workspace_id: target.workspace.id,
    epic_id: (await createEpic(target.organization, target.workspace.id, target.member.userId!)).id,
    kind: 'story',
  }),
  // 呼ぶたびに、一般のメンバーが作って削除したタスクを作る（戻せるのは作った人とリーダーなので、メンバーも通る。戻したタスクは続けて戻せない）
  'task-restore': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (
      await createTask(target.organization, target.workspace.id, target.member.userId!, {
        deleted_at: '2026-10-21T00:00:00.000Z',
      })
    ).id,
  }),
  // 本文のファイルは harness の post() が送る（body: 'binary'。入力はヘッダー X-Operation-Input）
  'attachment-upload': async (target) => ({ workspace_id: target.workspace.id, file_name: '画面の案.png' }),
  'comment-list': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
  }),
  'comment-create': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
    body_md: '手順を確かめました。',
  }),
  // 呼ぶたびに、呼ぶ人が書いたコメントを作る（直せるのは書いた本人だけ。呼ぶ人が対象の組織にいなければ管理者のコメント）。
  // 本文を毎回変える（同じ本文だと何も書かないため）
  'comment-update': async (target, caller) => ({
    workspace_id: target.workspace.id,
    comment_id: (await commentFor(target, caller)).id,
    body_md: `手順を直しました ${crypto.randomUUID().slice(0, 8)}`,
  }),
  // 呼ぶたびに、呼ぶ人が書いたコメントを作る（消したコメントは続けて消せない）
  'comment-delete': async (target, caller) => ({
    workspace_id: target.workspace.id,
    comment_id: (await commentFor(target, caller)).id,
  }),
  'sprint-list': async (target) => ({ workspace_id: target.workspace.id }),
  'plan-summary': async (target) => ({ workspace_id: target.workspace.id }),
  // 呼ぶたびに、前の呼び出しと重ならない期間を指す（同じワークスペースに続けて作ると、2回目は 409 の overlap になるため）
  'sprint-create': async (target) => ({
    workspace_id: target.workspace.id,
    start_on: nextSprintStart(),
    length: 14,
  }),
  // 呼ぶたびに先のスプリントを作る（変える欄が同じだと、2回目は何も書かないため）
  'sprint-update': async (target) => ({
    workspace_id: target.workspace.id,
    sprint_id: (await createSprint(target.organization, target.workspace.id)).id,
    name: `見直した ${crypto.randomUUID().slice(0, 8)}`,
  }),
  // 呼ぶたびに先のスプリントを作る（削除したスプリントは続けて削除できない）
  'sprint-delete': async (target) => ({
    workspace_id: target.workspace.id,
    sprint_id: (await createSprint(target.organization, target.workspace.id)).id,
  }),
  // 呼ぶたびに、先頭の列、先のスプリント、入れるタスクを作る（入れたタスクは同じスプリントへ2回目は入らないため）
  'sprint-task-add': async (target) => {
    await createBoardColumn(target.organization, target.workspace.id);
    const sprint = await createSprint(target.organization, target.workspace.id);
    const task = await createTask(target.organization, target.workspace.id, target.admin.userId!);
    return { workspace_id: target.workspace.id, sprint_id: sprint.id, task_ids: [task.id] };
  },
  // 呼ぶたびに、先のスプリントと、そこに入ったタスクを作る（外したタスクは続けて外せない）
  'sprint-task-remove': async (target) => {
    const column = await createBoardColumn(target.organization, target.workspace.id);
    const sprint = await createSprint(target.organization, target.workspace.id);
    const task = await createTask(target.organization, target.workspace.id, target.admin.userId!, {
      sprint_id: sprint.id,
      column_id: column.id,
      column_position: 'a0',
    });
    await createSprintEntry(target.organization, target.workspace.id, sprint.id, task.id, target.admin.userId!);
    return { workspace_id: target.workspace.id, sprint_id: sprint.id, task_id: task.id };
  },
  // 呼ぶたびに、進行中のスプリントを閉じ、先のスプリントを作る（進行中が既にあると始められず、始めたスプリントは続けて始められないため）
  'sprint-start': async (target) => {
    await closeActiveSprints(target);
    // 最終日が今日より前のスプリントは始められないので、遠い先の期間を指す
    const startOn = nextSprintStart();
    const endOn = new Date(Date.parse(startOn) + 13 * 86_400_000).toISOString().slice(0, 10);
    const sprint = await createSprint(target.organization, target.workspace.id, { start_on: startOn, end_on: endOn });
    return { workspace_id: target.workspace.id, sprint_id: sprint.id, goal: '新しい依頼を3件受ける' };
  },
  // 呼ぶたびに、前の呼び出しの進行中のスプリントを閉じ、重ならない先の期間で進行中のスプリントを作る
  // （進行中は1つで、延ばした最終日が前に閉じたスプリントと重なると断られるため）
  'sprint-extend': async (target) => {
    await closeActiveSprints(target);
    const startOn = nextSprintStart();
    const endOn = new Date(Date.parse(startOn) + 13 * 86_400_000).toISOString().slice(0, 10);
    const sprint = await createSprint(target.organization, target.workspace.id, {
      status: 'active',
      start_on: startOn,
      end_on: endOn,
    });
    return { workspace_id: target.workspace.id, sprint_id: sprint.id, days: 1, end_on: endOn };
  },
  // 呼ぶたびに、前の呼び出しの進行中のスプリントを閉じ、ゴールのない進行中のスプリントを作る（終えたスプリントは続けて終えられないため）
  'sprint-close': async (target) => {
    await closeActiveSprints(target);
    const sprint = await createSprint(target.organization, target.workspace.id, { status: 'active' });
    return { workspace_id: target.workspace.id, sprint_id: sprint.id, carry_sprint_id: null, is_goal_achieved: null };
  },
  'sprint-board': async (target) => ({ workspace_id: target.workspace.id }),
  // 呼ぶたびに、進行中のスプリント、列を2つ、先頭の列のカードを作り、次の列へ移す（移したカードは同じ列への移動になるため）
  'task-column-move': async (target) => {
    await closeActiveSprints(target);
    const sprint = await createSprint(target.organization, target.workspace.id, { status: 'active' });
    const first = await createBoardColumn(target.organization, target.workspace.id, { position: 'a0' });
    const second = await createBoardColumn(target.organization, target.workspace.id, {
      name: '遂行中',
      position: 'a1',
    });
    const task = await createTask(target.organization, target.workspace.id, target.admin.userId!, {
      sprint_id: sprint.id,
      column_id: first.id,
      column_position: 'a0',
    });
    await createSprintEntry(target.organization, target.workspace.id, sprint.id, task.id, target.admin.userId!);
    return { workspace_id: target.workspace.id, task_id: task.id, column_id: second.id, after_task_id: null };
  },
  'category-repository-list': async (target) => ({ workspace_id: target.workspace.id }),
  // 名前は呼ぶたびに変える（同じ名前は 409 になるため）
  'category-create': async (target) => ({ workspace_id: target.workspace.id, name: `保守 ${uniqueSuffix()}` }),
  'category-update': async (target) => ({
    workspace_id: target.workspace.id,
    category_id: (await createCategory(target.organization, target.workspace.id, { name: `保守 ${uniqueSuffix()}` }))
      .id,
    name: `追加案件 ${uniqueSuffix()}`,
  }),
  'category-move': async (target) => ({
    workspace_id: target.workspace.id,
    category_id: (await createCategory(target.organization, target.workspace.id, { name: `保守 ${uniqueSuffix()}` }))
      .id,
    after_category_id: null,
  }),
  // 呼ぶたびに区分を作る（削除した区分は続けて削除できない）
  'category-delete': async (target) => ({
    workspace_id: target.workspace.id,
    category_id: (await createCategory(target.organization, target.workspace.id, { name: `保守 ${uniqueSuffix()}` }))
      .id,
  }),
  'detail-field-list': async (target) => ({ workspace_id: target.workspace.id }),
  // 名前は呼ぶたびに変える（同じ名前は 409 になる。決まった欄は 10 件までなので、呼ぶたびに作る操作は欄を足したら消す）
  'detail-field-create': async (target) => {
    const db = orgDb(env, target.organization.verified);
    // 10 件に達さないよう、足す前に削除していない欄を空ける
    await db.run(
      db.statement((q) =>
        q
          .updateTable('detail_fields')
          .set({ deleted_at: '2026-10-01T00:00:00.000Z' })
          .where('workspace_id', '=', target.workspace.id)
          .where('deleted_at', 'is', null),
      ),
    );
    return { workspace_id: target.workspace.id, name: `完了の条件 ${uniqueSuffix()}` };
  },
  'detail-field-update': async (target) => ({
    workspace_id: target.workspace.id,
    field_id: (await createDetailField(target.organization, target.workspace.id, { name: `影響 ${uniqueSuffix()}` }))
      .id,
    name: `影響範囲 ${uniqueSuffix()}`,
  }),
  'detail-field-move': async (target) => ({
    workspace_id: target.workspace.id,
    field_id: (await createDetailField(target.organization, target.workspace.id, { name: `影響 ${uniqueSuffix()}` }))
      .id,
    after_field_id: null,
  }),
  // 呼ぶたびに欄を作る（削除した欄は続けて削除できない）
  'detail-field-delete': async (target) => ({
    workspace_id: target.workspace.id,
    field_id: (await createDetailField(target.organization, target.workspace.id, { name: `影響 ${uniqueSuffix()}` }))
      .id,
  }),
  // 呼ぶたびにタスクと欄を作り、行が無い欄に値を書く。別の組織の対象を渡すと、タスクも欄も別の組織の行なので 404
  'task-field-set': async (target) => ({
    workspace_id: target.workspace.id,
    task_id: (await createTask(target.organization, target.workspace.id, target.admin.userId!)).id,
    field_id: (await createDetailField(target.organization, target.workspace.id, { name: `影響 ${uniqueSuffix()}` }))
      .id,
    value_md: '- 影響する画面を挙げてある',
    read_md: null,
  }),
  'repository-create': async (target) => ({ workspace_id: target.workspace.id, name: `shop-api-${uniqueSuffix()}` }),
  'repository-update': async (target) => ({
    workspace_id: target.workspace.id,
    repository_id: (
      await createRepository(target.organization, target.workspace.id, { name: `shop-api-${uniqueSuffix()}` })
    ).id,
    name: `shop-web-${uniqueSuffix()}`,
  }),
  'repository-move': async (target) => ({
    workspace_id: target.workspace.id,
    repository_id: (
      await createRepository(target.organization, target.workspace.id, { name: `shop-api-${uniqueSuffix()}` })
    ).id,
    after_repository_id: null,
  }),
  'repository-delete': async (target) => ({
    workspace_id: target.workspace.id,
    repository_id: (
      await createRepository(target.organization, target.workspace.id, { name: `shop-api-${uniqueSuffix()}` })
    ).id,
  }),
  'connection-list': async (target) => ({ workspace_id: target.workspace.id }),
  'connection-create': async (target) => {
    const pat = fakePat(crypto.randomUUID());
    patGithub.addAccount(pat, { type: 'User', id: 7_000_002, login: 'guild-fake' }, []);
    return { workspace_id: target.workspace.id, provider: 'github', name: 'あおばの GitHub', credential: pat };
  },
  'connection-update': async (target, caller) => ({
    workspace_id: target.workspace.id,
    connection_id: (await connectionFor(target, caller)).id,
    name: '取り込みの接続',
  }),
  'connection-scope-candidates': async (target, caller) => ({
    workspace_id: target.workspace.id,
    connection_id: (await connectionFor(target, caller)).id,
  }),
  'connection-scopes-save': async (target, caller) => ({
    workspace_id: target.workspace.id,
    connection_id: (await connectionFor(target, caller)).id,
    source_ids: ['1000'],
  }),
  'connection-mapping-save': async (target, caller) => ({
    workspace_id: target.workspace.id,
    connection_id: (await connectionFor(target, caller)).id,
    mappings: [],
    ignore_source_due: false,
  }),
  'connection-sync': async (target, caller) => ({
    workspace_id: target.workspace.id,
    connection_id: (await connectionFor(target, caller)).id,
  }),
  'connection-stop': async (target, caller) => ({
    workspace_id: target.workspace.id,
    connection_id: (await connectionFor(target, caller)).id,
  }),
  'connection-delete': async (target, caller) => ({
    workspace_id: target.workspace.id,
    connection_id: (await connectionFor(target, caller)).id,
  }),
  'column-list': async (target) => ({ workspace_id: target.workspace.id }),
  // 名前は呼ぶたびに変える（同じ名前は 409 になるため）
  'column-create': async (target) => ({ workspace_id: target.workspace.id, name: `検証 ${uniqueSuffix()}` }),
  'column-update': async (target) => ({
    workspace_id: target.workspace.id,
    column_id: (await createBoardColumn(target.organization, target.workspace.id, { name: `検証 ${uniqueSuffix()}` }))
      .id,
    name: `確認 ${uniqueSuffix()}`,
  }),
  // 動かす列と、直前の列（同じワークスペースの別の列）の2つを作る
  'column-move': async (target) => {
    const moving = await createBoardColumn(target.organization, target.workspace.id, {
      name: `検証 ${uniqueSuffix()}`,
    });
    const before = await createBoardColumn(target.organization, target.workspace.id, {
      name: `直前 ${uniqueSuffix()}`,
      position: 'a1',
    });
    return { workspace_id: target.workspace.id, column_id: moving.id, after_column_id: before.id };
  },
  // 呼ぶたびに列を2つ作って、1つ目を消し、2つ目を移し先に指す（削除した列は続けて削除できず、最後の1つの列は削除できないため）
  'column-delete': async (target) => {
    const doomed = await createBoardColumn(target.organization, target.workspace.id, {
      name: `検証 ${uniqueSuffix()}`,
    });
    const destination = await createBoardColumn(target.organization, target.workspace.id, {
      name: `残る ${uniqueSuffix()}`,
      position: 'a1',
    });
    return {
      workspace_id: target.workspace.id,
      column_id: doomed.id,
      target_column_id: destination.id,
    };
  },
  'epic-move': async (target) => ({
    workspace_id: target.workspace.id,
    epic_id: (await createEpic(target.organization, target.workspace.id, target.admin.userId!)).id,
    after_epic_id: null,
  }),
};

// 区分とリポジトリの名前を、呼ぶたびに変える
function uniqueSuffix(): string {
  return crypto.randomUUID().slice(0, 8);
}

// sprint-create の開始日。2030-01-07 から 28 日ずつ進める
let sprintStarts = 0;
function nextSprintStart(): string {
  const at = new Date(Date.UTC(2030, 0, 7) + sprintStarts++ * 28 * 86_400_000);
  return at.toISOString().slice(0, 10);
}
