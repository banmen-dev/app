import { now } from '../../shared/clock.ts';
import { myOrganizations, organizationInfo } from '../../shared/operations/organization/index.ts';
import { themeOf } from '../../shared/theme.ts';
import { ApiError } from '../errors.ts';
import { readOrganizationStorageUsage, seatHoldersOf } from '../db/index.ts';
import { implement } from './implement.ts';
import { contractOf } from './organization-contract.ts';

// users.last_seen_at を書き直す間隔。組織の枠を開くたびに書かないための上限
const LAST_SEEN_INTERVAL_MS = 60 * 60 * 1000;

export const myOrganizationsOperation = implement(myOrganizations, async ({ account }) => {
  const { organizations, invitations, suspended } = await account.organizations();
  return {
    organizations: [...organizations],
    invitations: [...invitations],
    suspended: [...suspended],
    operator: await account.isOperator(),
  };
});

export const organizationInfoOperation = implement(
  organizationInfo,
  async ({ db, actor, organization, defer, tools, input }) => {
    // permission: 'organization' は users の行がある人だけを通す。型の上の null を 404 で閉じる
    const userId = actor.userId;
    if (userId === null) throw new ApiError(404, 'not_found');
    const at = now();
    const staleBefore = new Date(at.getTime() - LAST_SEEN_INTERVAL_MS).toISOString();

    // 画面に返す値を読む。書き込みは混ぜず、書き込みが失敗しても画面は開く
    // アバターは共通の表（account_logins）も引くので、組織の中の表の batch とは別の問い合わせにして、並べて待つ
    const [[userResult, workspaceResult, anyWorkspaceResult], avatars] = await Promise.all([
      db.batch([
        db.statement((q) =>
          q
            .selectFrom('users')
            .select(['id', 'name', 'theme'])
            .where('id', '=', userId)
            .where('organization_id', '=', db.organizationId),
        ),
        db.statement((q) =>
          q
            .selectFrom('memberships as m')
            .innerJoin('workspaces as w', 'w.id', 'm.workspace_id')
            .select(['w.id', 'w.name', 'w.closed_at', 'm.role'])
            .where('w.deleted_at', 'is', null)
            .where('m.user_id', '=', userId)
            .where('m.left_at', 'is', null)
            .where('w.organization_id', '=', db.organizationId)
            .orderBy('w.name')
            .orderBy('w.id'),
        ),
        db.statement((q) =>
          q
            .selectFrom('workspaces')
            .select('id')
            .where('organization_id', '=', db.organizationId)
            .where('deleted_at', 'is', null)
            .limit(1),
        ),
      ] as const),
      tools.avatarsOf([userId]),
    ]);

    const user = userResult.rows[0];
    if (user === undefined) throw new ApiError(404, 'not_found');

    // 1時間に1回までの書き込み。応答を待たせない。条件は書く文の WHERE に入れ、並行した呼び出しの片方だけが書き、日時が巻き戻らない
    defer(() =>
      db.batch([
        db.statement((q) =>
          q
            .updateTable('users')
            .set({ last_seen_at: at.toISOString() })
            .where('id', '=', userId)
            .where('organization_id', '=', db.organizationId)
            .where((eb) => eb.or([eb('last_seen_at', 'is', null), eb('last_seen_at', '<=', staleBefore)])),
        ),
      ]),
    );

    const storage =
      actor.isAdmin && input.include_storage === true
        ? {
            ...(await readOrganizationStorageUsage(db)),
            quota_bytes: (await tools.readOrganization()).attachmentQuotaBytes,
          }
        : null;

    // 契約は、管理画面のプランの節が明示した管理者の呼び出しでだけ読む。組織の枠とメンバーの呼び出しでは契約の表を引かない
    // 今の人数は組織の中の表だけを読む（共通の表と結合しない）
    const [planRow, seats, portalState] =
      actor.isAdmin && input.include_plan === true
        ? await Promise.all([tools.readOrganizationPlan(), seatHoldersOf(db, at), tools.readPortalState()])
        : [null, null, null];
    const plan =
      planRow === null || seats === null || portalState === null
        ? null
        : {
            contract: contractOf(planRow),
            member_limit: planRow.member_limit,
            attachment_quota_bytes: planRow.attachment_quota_bytes,
            seats_used: seats.size,
            // プランの変更を Stripe Checkout で行うか（請求のフラグがオンで、キーと Price の対応が揃っているとき。Issue #1902）
            checkout_enabled: tools.checkoutEnabled(),
            // カスタマーポータルの入口（Issue #1903）。共通の表の stripe_customers だけを別の文で読み、組織の中の表とは結合しない
            // 個別の契約と自分用の組織は、ポータルでプランを変えても契約に反映されないので開かない
            portal: portalState.portal && organization.kind === 'team' && contractOf(planRow)?.plan !== 'custom',
            subscribed: portalState.subscribed,
          };

    return {
      storage,
      plan,
      organization: {
        name: organization.name,
        kind: organization.kind,
        has_workspaces: anyWorkspaceResult.rows.length > 0,
      },
      me: {
        id: user.id,
        name: user.name,
        is_admin: actor.isAdmin,
        theme: themeOf(user.theme),
        avatar_url: avatars.get(userId) ?? null,
      },
      trial:
        actor.isAdmin && organization.trial_ends_on !== null
          ? {
              ends_on: organization.trial_ends_on,
              days_left:
                (Date.parse(organization.trial_ends_on) - Date.parse(at.toISOString().slice(0, 10))) / 86_400_000,
            }
          : null,
      workspaces: workspaceResult.rows.map((row) => ({
        id: row.id,
        name: row.name,
        role: row.role === 'leader' ? ('leader' as const) : ('member' as const),
        closed_at: row.closed_at,
      })),
    };
  },
);
