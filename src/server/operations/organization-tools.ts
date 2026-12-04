// 組織の中の操作の処理に渡す道具。運用者の道具（operator-tools.ts）と同じく、env を処理に渡さず、決まった呼び出しだけを渡す。
// 組織の中の処理は共通の入口を持たないので、共通の表（組織の行、アカウントのログイン、セッション）と、ログインの手段に触れるのはここだけ。
// 登録の関数が、組織に入れると確かめた後に、その組織の入口（OrganizationDb）に結んで作る。どの道具も組織の ID を引数に取らず、
// 組織の行は確かめた組織の ID で、組織の中の表は organization_id で絞る。共通の表と組織の中の表は別の問い合わせで引き、1回の batch() に混ぜない。
// 道具は権限ごとに分けず、組織の中のすべての操作に渡す。道具の中で入った人（actor）を確かめ、承諾待ちの招待だけの人の操作からは
// 自分のログインの読み取り（myLogins）のほかの道具を使えない。応答の保存設定の道具は管理者だけが使える。
// 当たらない呼び出しは処理の誤りなので、投げて 500 にする
import { now } from '../../shared/clock.ts';
import { isLoopbackHttpOrigin } from '../../shared/session-cookie.ts';
import { reconcileAttachmentQuotaAfterSave } from '../storage/quota-warning.ts';
import type { Defer } from './implement.ts';
import { INVITE_PATH } from '../../shared/claim-token.ts';
import type { InviteeResolver } from '../auth/login-method.ts';
import { decryptCredential, encryptCredential, type EncryptedCredential } from '../crypto/credential.ts';
import {
  importSourceOf,
  type CredentialOwner,
  type ImportSource,
  type ImportSourceKind,
  type ScopeCandidate,
} from '../import/index.ts';
import { syncConnection, type SyncResult } from '../import/sync.ts';
import { ApiError } from '../errors.ts';
import {
  stripeBillingEnabled,
  stripeCheckoutEnabled,
  stripePortalAdminConfiguration,
} from '../billing/stripe-config.ts';
import { startCheckout } from './checkout-start.ts';
import { startPortal } from './portal-start.ts';
import {
  readOrganizationWithContract,
  writeOrganizationPlan,
  type ExpectedContract,
  type PlanWriteResult,
} from './organization-plan-write.ts';
import type { SelfServePlan } from '../../shared/operations/organization/organization-plan-change.ts';
import type { BillingInterval } from '../../shared/organization-plan.ts';
import {
  commonDb,
  markAttachmentQuotaCheck,
  readOrganizationPlanRow,
  readOrganizationRow,
  stripeCustomerOf,
  userAvatarsOf,
  type OrganizationPlanRow,
  type OrganizationActor,
  type OrganizationDb,
  type OrganizationRow,
} from '../db/index.ts';

export type OrganizationTools = {
  // 招待する人の解決器。持つ手段（GitHub）だけ。資格情報が未設定の手段と、解決器を持たない手段は undefined
  inviteeResolver(provider: string): InviteeResolver | undefined;
  // 招待の URL（<公開 URL のオリジン>/invite#<秘密>）。Google の招待（invitation-create）が作る。秘密は応答の本文にだけ入れる
  // （運用者の道具の inviteUrl と同じ式）
  inviteUrl(claimToken: string): string;
  // 自分の組織の行のうち、入るときに引かない値（人数の上限）
  readOrganization(): Promise<OrganizationRow>;
  // 削除済みを除外する版を先に出せるよう、公開側では明示的な有効化が要る。
  workspaceDeleteEnabled(): boolean;
  // 自分の組織の契約と、今効いている人数と添付ファイルの上限（組織の管理の画面のプランの節）
  readOrganizationPlan(): Promise<OrganizationPlanRow>;
  // 管理者が自分の組織の契約を定額プランと支払いの周期に変える（共通の表の organization_contracts と organizations）。
  // 書く規則は運用者の契約の変更と同じ（organization-plan-write.ts）。個別の契約の組織は 409 の conflict（reason: custom_contract）。
  // 履歴は返した changes を、処理が組織の change_logs に書く
  changeOrganizationPlan(
    terms: { plan: SelfServePlan; billing_interval: BillingInterval },
    expected: ExpectedContract,
    at: Date,
  ): Promise<PlanWriteResult>;
  // プランの変更を Stripe Checkout で行うか（請求のフラグがオンで、キーと Price の対応が揃っているとき true。Issue #1902）
  checkoutEnabled(): boolean;
  // 管理者の画面がカスタマーポータルの入口を出すか（Issue #1903）。portal は checkoutEnabled が真で、組織の管理者用のポータルの設定があり、
  // Stripe のサブスクリプションの記録がある。subscribed は記録があるか（checkoutEnabled が偽なら false。Stripe の記録は読まない）
  readPortalState(): Promise<{ portal: boolean; subscribed: boolean }>;
  // 管理者が自分の組織の Checkout を作り、移る先の URL を返す（Stripe の呼び出しは env のキーで行い、契約は書かない）。
  // 請求のフラグがオフなら 404。停止中は 403、自分用、個別の契約、サブスクリプションを持つ組織は 409 の conflict
  startCheckout(input: { plan: SelfServePlan; billing_interval: BillingInterval }, at: Date): Promise<{ url: string }>;
  // 管理者が自分の組織の Stripe のカスタマーポータル（プランと支払いの周期の変更、支払い方法の更新）を開き、移る先の URL を返す（Issue #1903）
  startPortal(): Promise<{ url: string }>;
  // 組織の管理者が選ぶ、取り込み元の応答の保存設定
  readSourcePayloadSetting(): Promise<boolean>;
  updateSourcePayloadSetting(stores: boolean): Promise<void>;
  // 成功後は変更待ちの記録だけを待ち、通知をdeferへ渡す。容量拒否時のmarkOnlyは記録だけ行い、cronへ任せる。
  reconcileAttachmentQuota(options?: { markOnly?: boolean }): Promise<void>;
  // 自分の組織の users の ID ごとのアバターの URL。上げた画像があれば配る URL、無ければログインの手段のアイコン。
  // アカウントに結ばれていない人、ログインしたことの無い人、アバターの無い人は null。
  // 別の組織の ID と、存在しない ID はキーを持たない
  avatarsOf(userIds: readonly string[]): Promise<Map<string, string | null>>;
  // 呼んだ人のアカウント（actor.accountId）に結んだログインの手段、ID、ログイン名。届いた招待の一覧、承諾、辞退が、
  // 招待の (login_provider, login_subject) と突き合わせ、承諾で作る users の名前を決めるのに使う。
  // この道具だけは、承諾待ちの招待だけの人の操作からも使える。1回のリクエストで1回だけ引く
  myLogins(): Promise<readonly MyLogin[]>;
  // 取り込み元の型に、取り込み元への通信（fetcher）を結んだもの。処理は env も fetch も受け取らず、確かめと候補の問い合わせはここだけを通る
  importSource(kind: ImportSourceKind): BoundImportSource;
  // 接続を1つ同期する（同期の仕組みを、通信の口を結んで呼ぶ）。結果は件数と止まり方だけで、取り込み元の応答は返さない
  syncConnection(workspaceId: string, connectionId: string): Promise<SyncResult>;
  // 接続の認証情報の暗号化と復号（鍵は env のシークレット）。暗号文は接続の ID に結ぶ。平文と暗号文はエラーにもログにも出さない
  sealCredential(plaintext: string, connectionId: string): Promise<EncryptedCredential>;
  openCredential(stored: EncryptedCredential, connectionId: string): Promise<string>;
};

// 取り込み元の型のうち、登録と範囲の選択が使う部分。通信の口は結んであるので、呼ぶ側は渡さない
export type BoundImportSource = Pick<
  ImportSource,
  'scopeKind' | 'parseSettings' | 'isCredentialShape' | 'credentialLast4'
> & {
  verifyCredential(credential: string): Promise<CredentialOwner>;
  listScopeCandidates(credential: string): Promise<ScopeCandidate[]>;
};

// アカウントに結んだログイン。loginName はログインの手段の側の名前（GitHub のユーザー名など）
export type MyLogin = { readonly provider: string; readonly subject: string; readonly loginName: string };

export function organizationTools(
  env: Env,
  db: OrganizationDb,
  actor: OrganizationActor,
  // 入った組織の slug。配る画像の URL（/api/<slug>/user-avatar/<ID>）に入れる
  slug: string,
  inviteeResolver: (provider: string) => InviteeResolver | undefined,
  importFetcher: typeof fetch,
  defer: Defer = (task) => {
    void task();
  },
): OrganizationTools {
  // 承諾待ちの招待だけの人は、組織の中を読む操作に通らない（register.ts の checkOrganizationPermission）。道具もその人には使わせない
  const member = <T>(use: () => T): T => {
    if (actor.invitedOnly) throw new Error('承諾待ちの招待だけの人の操作から、組織の道具を使った');
    return use();
  };
  const admin = <T>(use: () => T): T => {
    if (!actor.isAdmin) throw new Error('管理者ではない人の操作から、管理者の道具を使った');
    return member(use);
  };
  let logins: Promise<readonly MyLogin[]> | undefined;
  return {
    inviteeResolver: (provider) => member(() => inviteeResolver(provider)),
    inviteUrl: (claimToken) => member(() => `${new URL(env.PUBLIC_ORIGIN).origin}${INVITE_PATH}#${claimToken}`),
    readOrganization: () => member(() => readOrganizationRow(env, db)),
    workspaceDeleteEnabled: () => {
      // Wrangler の型は設定の既定値をリテラル型にするが、動作時の値は版ごとの設定を受け取る。
      const configured: unknown = env.WORKSPACE_DELETE_ENABLED;
      return configured === 'true' || isLoopbackHttpOrigin(env.PUBLIC_ORIGIN);
    },
    readOrganizationPlan: () => member(() => readOrganizationPlanRow(env, db)),
    changeOrganizationPlan: (terms, expected, at) =>
      admin(async () => {
        const common = commonDb(env);
        // slug は入った組織のもの。読んだ行が入った組織でなければ（読む間に slug が付け替わった）、存在しないものとして扱う
        const current = await readOrganizationWithContract(common, slug, { kind: 'admin' });
        if (current.id !== db.organizationId) throw new ApiError(404, 'not_found');
        // 停止中の組織には入れない（入口の 403）。入った後に停止された（運用者か、お試しの期限切れの定期処理）ときも、
        // 管理者は変えない（運用者の契約の変更は停止中も書けるので、書く処理ではなくここで断る）
        if (current.suspended_at !== null) throw new ApiError(403, 'organization_suspended');
        if (current.contract?.plan === 'custom') throw new ApiError(409, 'conflict', { reason: 'custom_contract' });
        // 自分用の組織は、請求のフラグに関わらずプランを変えられない理由を先に返す
        if (current.kind === 'personal') throw new ApiError(409, 'conflict', { reason: 'personal_organization' });
        // 請求のフラグがオンの間は、契約を直接書かず Checkout に回す（Issue #1902）
        if (stripeBillingEnabled(env)) throw new ApiError(409, 'conflict', { reason: 'checkout_required' });
        return writeOrganizationPlan(
          common,
          current,
          { ...terms, custom_member_limit: null, custom_attachment_quota_bytes: null },
          expected,
          at,
          { kind: 'admin' },
        );
      }),
    checkoutEnabled: () => admin(() => stripeCheckoutEnabled(env)),
    readPortalState: () =>
      admin(async () => {
        if (!stripeCheckoutEnabled(env)) return { portal: false, subscribed: false };
        const customer = await stripeCustomerOf(env, db.organizationId);
        const subscribed = customer?.subscriptionId != null;
        return { portal: subscribed && stripePortalAdminConfiguration(env) !== null, subscribed };
      }),
    startCheckout: (input, at) =>
      admin(() =>
        startCheckout(env, importFetcher, { slug, ...input }, { kind: 'admin', organizationId: db.organizationId }, at),
      ),
    startPortal: () =>
      admin(() => startPortal(env, importFetcher, { slug }, { kind: 'admin', organizationId: db.organizationId })),
    readSourcePayloadSetting: () =>
      admin(async () => {
        const common = commonDb(env);
        const row = await common.first(
          common.statement((q) =>
            q.selectFrom('organizations').select('stores_source_payload').where('id', '=', db.organizationId),
          ),
        );
        if (row === undefined) throw new Error('入った組織の行が無い');
        return row.stores_source_payload === 1;
      }),
    updateSourcePayloadSetting: (stores) =>
      admin(async () => {
        const common = commonDb(env);
        const value = stores ? 1 : 0;
        // 無効化のトリガーが共通 DB に消去予定を記録する。応答の削除は定期処理が行う。
        await common.batch([
          common.statement((q) =>
            q
              .updateTable('organizations')
              .set({ stores_source_payload: value, updated_at: now().toISOString() })
              .where('id', '=', db.organizationId)
              .where('stores_source_payload', '!=', value),
          ),
        ]);
      }),
    reconcileAttachmentQuota: (options = {}) =>
      member(async () => {
        const logFailure = (error: unknown) =>
          console.error(
            JSON.stringify({
              level: 'error',
              code: 'internal',
              operation: 'attachment-quota-warning',
              reason: '容量の変更待ちの記録または通知処理に失敗した',
              error: error instanceof Error ? error.name : typeof error,
            }),
          );
        const queueCheck = (retryMark: boolean) =>
          defer(async () => {
            try {
              if (retryMark && !(await markAttachmentQuotaCheck(env, db.organizationId, now()))) return;
              await reconcileAttachmentQuotaAfterSave(env, db.organizationId);
            } catch (error) {
              logFailure(error);
            }
          });
        try {
          if (
            !(await markAttachmentQuotaCheck(env, db.organizationId, now(), { onlyIfClean: options.markOnly === true }))
          )
            return;
          if (options.markOnly === true) return;
          queueCheck(false);
        } catch (error) {
          logFailure(error);
          if (options.markOnly === true) return;
          // 印の登録だけが一度失敗しても、保存の応答を待たせず一度だけ登録からやり直す。
          // 共通DBへの印登録が2回とも失敗した場合までは、永続的な配信を保証しない。
          try {
            queueCheck(true);
          } catch (error) {
            logFailure(error);
          }
        }
      }),
    avatarsOf: (userIds) => member(() => userAvatarsOf(env, db, userIds, slug)),
    myLogins: () => (logins ??= readMyLogins(env, actor.accountId)),
    importSource: (kind) =>
      member(() => {
        const source = importSourceOf(kind);
        return {
          scopeKind: source.scopeKind,
          parseSettings: (settings) => source.parseSettings(settings),
          isCredentialShape: (credential) => source.isCredentialShape(credential),
          credentialLast4: (credential) => source.credentialLast4(credential),
          verifyCredential: (credential) => source.verifyCredential(credential, importFetcher),
          listScopeCandidates: (credential) => source.listScopeCandidates(credential, importFetcher),
        };
      }),
    syncConnection: (workspaceId, connectionId) =>
      member(() => syncConnection(env, db, workspaceId, connectionId, { fetcher: importFetcher })),
    sealCredential: (plaintext, connectionId) => member(() => encryptCredential(env, plaintext, connectionId)),
    openCredential: (stored, connectionId) => member(() => decryptCredential(env, stored, connectionId)),
  };
}

// 共通の表（account_logins）だけを、共通の入口から引く。組織の中の表とは別の問い合わせにする
async function readMyLogins(env: Env, accountId: string): Promise<readonly MyLogin[]> {
  const common = commonDb(env);
  const rows = await common.rows(
    common.statement((q) =>
      q
        .selectFrom('account_logins')
        .select(['login_provider', 'login_subject', 'login_name'])
        .where('account_id', '=', accountId)
        .orderBy('login_provider')
        .orderBy('login_subject'),
    ),
  );
  return rows.map((row) => ({ provider: row.login_provider, subject: row.login_subject, loginName: row.login_name }));
}
