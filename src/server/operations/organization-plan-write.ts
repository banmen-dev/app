// 組織の契約（プラン、個別の標準値、支払いの周期）を書く共通の処理（docs/data-model.md の「書き込みの単位」の契約の変更）。
// 運用者の organization-plan-update と、組織の管理者の organization-plan-change と、請求管理者の billing-plan-change と、
// Stripe の webhook（stripe-handlers.ts）が同じ規則で書く。
// 共通の DB の organization_contracts と organizations を1回の batch() で書く（どちらも共通の表）。
// 変更の履歴（組織の DB の change_logs）は、呼び出し側が返した changes を、自分の操作として別の batch() で書く
import { isPurgeDue, utcDateOf } from '../../shared/operations/operator/index.ts';
import { contractLimits, type BillingInterval, type TeamPlan } from '../../shared/organization-plan.ts';
import { autoResumableCauses, isAutoResumableSuspension } from '../../shared/suspension-cause.ts';
import {
  previousStatementChanged,
  purgeDueInDatabase,
  purgeNotDue,
  type CommonDb,
  type CommonTables,
  type ExpressionBuilder,
} from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { contractOf, type Contract } from './organization-contract.ts';

// このアカウントが組織の承諾済みの請求管理者であること（共通の表の billing_administrators）。読む文と書く文の両方に置く
const activeBillingAdmin = (eb: ExpressionBuilder<CommonTables, 'organizations'>, accountId: string) =>
  eb.exists(
    eb
      .selectFrom('billing_administrators')
      .select('billing_administrators.id')
      .whereRef('billing_administrators.organization_id', '=', 'organizations.id')
      .where('billing_administrators.account_id', '=', accountId)
      .where('billing_administrators.status', '=', 'active'),
  );

// 契約を変える人。運用者（停止中も書ける）、組織の管理者、承諾済みの請求管理者（担当を読む文と書く文の両方で確かめる）、
// Stripe の webhook（Issue #1902。支払いが済んだサブスクリプションを契約へ反映する。停止中は書かないが、自動で再開できる停止
// （suspension_cause が trial か billing で、purge_on が空）だけは、契約と一緒に再開する。Issue #1907）。
// 省ける引数にすると、請求管理者の確認の渡し忘れが型で見つからないので、必ず渡させる。
// stripe は、反映する Stripe のイベントの created（ISO）と、その組織に結んだ顧客とサブスクリプションの ID を持つ。書く batch() の先頭で
// stripe_customers の行が同じ顧客と同じサブスクリプションで、subscription_event_at が空かこの値以下のときだけ更新し、
// 更新できたときだけ契約を書く（古いイベントと、記録したものと別のサブスクリプションのイベントで契約を上書きしない）
export type PlanWriter =
  | { kind: 'operator' }
  | { kind: 'admin' }
  | { kind: 'billing'; accountId: string }
  | { kind: 'stripe'; customerId: string; subscriptionId: string; eventAt: string };

// slug の組織と、その契約（無ければ null）。組織が無ければ 404（別の組織と存在しないものを分けない）。
// 誰が変えるか（PlanWriter）は省けない。請求管理者（billing）なら、そのアカウントが承諾済みの担当である組織だけを読む（担当外も同じ 404）。
// purge_on は organizations だけが持つ列なので、purgeDueInDatabase の式は結合した文でも organizations の列を指す
export async function readOrganizationWithContract(db: CommonDb, slug: string, writer: PlanWriter) {
  return readOrganizationRow(db, { slug }, writer);
}

// 組織の ID で読む版。Stripe の webhook が、metadata の組織の ID から読む（slug を持たない）。無ければ 404
export async function readOrganizationWithContractById(db: CommonDb, organizationId: string) {
  return readOrganizationRow(db, { id: organizationId }, undefined);
}

async function readOrganizationRow(
  db: CommonDb,
  by: { slug: string } | { id: string },
  writer: PlanWriter | undefined,
) {
  const row = await db.first(
    db.statement((q) =>
      q
        .selectFrom('organizations')
        .leftJoin('organization_contracts', 'organization_contracts.organization_id', 'organizations.id')
        .select([
          'organizations.id',
          'organizations.kind',
          'organizations.member_limit',
          'organizations.attachment_quota_bytes',
          'organizations.attachment_quota_warned_at',
          'organizations.trial_ends_on',
          'organizations.suspended_at',
          'organizations.purge_on',
          'organizations.suspension_cause',
          purgeDueInDatabase().as('due_in_database'),
          'organization_contracts.plan',
          'organization_contracts.billing_interval',
          'organization_contracts.extra_10gb_units',
          'organization_contracts.extra_50gb_units',
          'organization_contracts.custom_member_limit',
          'organization_contracts.custom_attachment_quota_bytes',
        ])
        .where((eb) => ('slug' in by ? eb('organizations.slug', '=', by.slug) : eb('organizations.id', '=', by.id)))
        .$if(writer?.kind === 'billing', (query) =>
          query.where((eb) => (writer?.kind === 'billing' ? activeBillingAdmin(eb, writer.accountId) : eb.lit(true))),
        ),
    ),
  );
  if (row === undefined) throw new ApiError(404, 'not_found');
  return { ...row, contract: contractOf(row) };
}

export type OrganizationWithContract = Awaited<ReturnType<typeof readOrganizationWithContract>>;

export type PlanTerms = {
  plan: TeamPlan;
  billing_interval: BillingInterval;
  custom_member_limit: number | null;
  custom_attachment_quota_bytes: number | null;
};

// 画面が見ていた前の契約（未契約なら null）
export type ExpectedContract = Contract | null;

export type PlanWriteResult = {
  contract: Contract;
  member_limit: number;
  attachment_quota_bytes: number;
  trial_ends_on: string | null;
  // 書いたときの変わった列の前後の値。何も書かなかった（今と同じ契約で、上限も契約から決まる値と一致した）ときは null。
  // 停止を解いて書いたとき（resumed）は、契約が今と同じなら空のオブジェクトになりうる
  changes: Record<string, readonly [unknown, unknown]> | null;
  // Stripe の反映で、記録より古いイベントのために書かなかった（Issue #1902）
  stale?: true;
  // Stripe の反映で、停止を解いた（Issue #1907）。前の停止の日時と理由。履歴に再開の行を残すのは呼び出し側
  resumed?: { suspended_at: string; suspension_cause: string };
};

// 順: 1. 解約で消す予定日を過ぎた組織（Worker の now() の UTC の日付か、D1 の date('now') のどちらかで purge_on が今日より前）は
//    409 の purge_due（消している途中で契約の行を足さないため。境目は再開と同じ）。
//    自分用は 409（プランはパーソナルに固定）。今の契約が送った値と同じで、上限が契約から決まる値と一致すれば何も書かずに返す
// 2. 今の契約が画面の見ていた前の契約（expected。未契約なら null）と違えば 409（確認を開いた後に別の人が変えた）
// 3. 共通の DB に1回の batch() で書く
//    - 契約: 未契約なら行を足し（同時に足した別の人が先なら何も足さない）、契約があれば読んだ契約（プラン、支払いの周期、
//      追加容量の口数、個別の人数と標準容量）のままであることを条件に書き換える。どちらも、組織が読んだときの上限のままで、消す予定日を過ぎた解約の停止で
//      ないことを条件にする。追加容量の口数は変えない
//    - organizations: 人数と添付ファイルの上限を契約から決まる値にし、お試しの期限を空にする（プランを決めたらお試しを終える）。
//      この batch() が書いた契約の行（プラン、支払いの周期、更新日時がこの値）があるときだけ書く。契約が書けずに 409 で返すときに、
//      上限だけが変わらないようにするため。添付ファイルの上限を上げたら、容量の通知の日時を空に戻す（80% の通知をやり直す）
//    Stripe の webhook（Issue #1902）は、この batch() の先頭に stripe_customers の順序の記録の条件付きの UPDATE を足し、契約の文と
//    organizations の文は、直前の文が当たったときだけ書く。当たらなければ（記録より古いイベント）何も書かず stale を返す。
//    expected は見ない。停止中は書かない（停止中を許すのは運用者だけ）が、Stripe だけは自動で再開できる停止（trial か billing の理由で、
//    purge_on が空）なら、契約と一緒に organizations の suspended_at と suspension_cause を空にして再開する（契約が今と同じでも再開する。
//    書く文の条件は、読んだ suspended_at のまま、理由が trial か billing、purge_on が空）。契約が今と同じで再開もしないときも、順序の記録だけは進める
// 4. 契約が書けていなければ（読んだ後に別の人が先に変えた）409
// 5. 履歴に残す変わった列の前後の値を返す（書くのは呼び出し側）
export async function writeOrganizationPlan(
  db: CommonDb,
  current: OrganizationWithContract,
  terms: PlanTerms,
  expected: ExpectedContract,
  at: Date,
  // 誰が変えるか。運用者だけが停止中も切り替えられる（再開はしない）。組織の管理者と請求管理者は停止中は変えない。
  // 請求管理者は、書く文にも、そのアカウントが今も承諾済みの担当者であることを条件に置く。
  // Stripe は expected を見ず（支払いが済んだ今の契約で上書きする）、停止中は書かない（自動で再開できる停止は再開して書く）
  writer: PlanWriter,
): Promise<PlanWriteResult> {
  const allowSuspended = writer.kind === 'operator';
  const billingAccountId = writer.kind === 'billing' ? writer.accountId : undefined;
  const stripeWriter = writer.kind === 'stripe' ? writer : undefined;
  const stamp = at.toISOString();
  // Stripe のイベントの順序の記録。この文が当たったとき（記録が空か、このイベントの created 以下）だけ、続く契約の文が書く。
  // 同じ秒のイベントも反映するため、以下（<=）にする
  const orderStatement =
    stripeWriter === undefined
      ? []
      : [
          db.statement((q) =>
            q
              .updateTable('stripe_customers')
              .set({ subscription_event_at: stripeWriter.eventAt, updated_at: stamp })
              .where('organization_id', '=', current.id)
              .where('stripe_customer_id', '=', stripeWriter.customerId)
              .where('stripe_subscription_id', '=', stripeWriter.subscriptionId)
              .where((eb) =>
                eb.or([
                  eb('subscription_event_at', 'is', null),
                  eb('subscription_event_at', '<=', stripeWriter.eventAt),
                ]),
              ),
          ),
        ];
  const due =
    current.suspended_at !== null && (isPurgeDue(current.purge_on, at) || Number(current.due_in_database) === 1);
  if (due) throw new ApiError(409, 'purge_due');
  // Stripe が停止中の組織に書くのは、自動で再開できる停止だけ（運用者の停止、理由の無い停止、消す予定日のある停止は書かない）
  const resuming = stripeWriter !== undefined && current.suspended_at !== null;
  if (resuming && !isAutoResumableSuspension(current)) throw new ApiError(403, 'organization_suspended');
  if (current.kind === 'personal') throw new ApiError(409, 'conflict', { reason: 'personal_organization' });
  const { contract } = current;
  const next = {
    plan: terms.plan,
    custom_member_limit: terms.custom_member_limit,
    custom_attachment_quota_bytes: terms.custom_attachment_quota_bytes,
    billing_interval: terms.billing_interval,
    extra_10gb_units: contract?.extra_10gb_units ?? 0,
    extra_50gb_units: contract?.extra_50gb_units ?? 0,
  };
  const limits = contractLimits(next);
  const sameTerms =
    contract !== null &&
    contract.plan === next.plan &&
    contract.billing_interval === next.billing_interval &&
    contract.custom_member_limit === next.custom_member_limit &&
    contract.custom_attachment_quota_bytes === next.custom_attachment_quota_bytes;
  if (
    !resuming &&
    sameTerms &&
    current.member_limit === limits.member_limit &&
    current.attachment_quota_bytes === limits.attachment_quota_bytes
  ) {
    // Stripe は、書かなくても順序の記録を進める（同じ契約のイベントの後に、古いイベントが届いて上書きしないため）
    if (orderStatement.length > 0) await db.batch(orderStatement);
    return {
      contract,
      member_limit: current.member_limit,
      attachment_quota_bytes: current.attachment_quota_bytes,
      trial_ends_on: current.trial_ends_on,
      changes: null,
    };
  }
  const matchesExpected =
    stripeWriter !== undefined ||
    (expected === null
      ? contract === null
      : contract !== null &&
        contract.plan === expected.plan &&
        contract.billing_interval === expected.billing_interval &&
        contract.extra_10gb_units === expected.extra_10gb_units &&
        contract.extra_50gb_units === expected.extra_50gb_units &&
        contract.custom_member_limit === expected.custom_member_limit &&
        contract.custom_attachment_quota_bytes === expected.custom_attachment_quota_bytes);
  if (!matchesExpected) throw new ApiError(409, 'conflict');

  const raised = limits.attachment_quota_bytes > current.attachment_quota_bytes;
  const today = utcDateOf(at);
  // 契約を書く文の条件。組織が、読んだときの上限のままで、消す予定日を過ぎた解約の停止でないこと。
  // 読んだ後に別の人が上限を値で変えていたら書かない（履歴の前の値と、通知の日時を戻すかの判断を、読んだ値で決めているため）。
  // 読んだ後に日付が変わっても、消している途中の組織には足さない。停止中を許さない呼び出しでは、読んだ後に停止されたら書かない
  const organizationAsRead = (eb: ExpressionBuilder<CommonTables, 'organizations'>) =>
    eb.and([
      eb('organizations.id', '=', current.id),
      eb('organizations.member_limit', '=', current.member_limit),
      eb('organizations.attachment_quota_bytes', '=', current.attachment_quota_bytes),
      allowSuspended
        ? eb.or([eb('organizations.suspended_at', 'is', null), purgeNotDue(today)])
        : resuming
          ? // 読んだ停止のまま（読んだ後に運用者が理由を変える、予定日を付ける、再開するといずれも書かない）
            eb.and([
              eb('organizations.suspended_at', '=', current.suspended_at!),
              eb('organizations.suspension_cause', 'in', [...autoResumableCauses]),
              eb('organizations.purge_on', 'is', null),
            ])
          : eb('organizations.suspended_at', 'is', null),
      ...(billingAccountId === undefined ? [] : [activeBillingAdmin(eb, billingAccountId)]),
    ]);
  // Stripe の書き込みは、直前の順序の文が当たったときだけ契約を書く（changes() は直前の文の件数）
  const afterOrder = (eb: ExpressionBuilder<CommonTables, 'organizations'>) =>
    stripeWriter === undefined ? organizationAsRead(eb) : eb.and([organizationAsRead(eb), previousStatementChanged]);

  const results = await db.batch([
    ...orderStatement,
    contract === null
      ? db.statement((q) =>
          q
            .insertInto('organization_contracts')
            .columns([
              'organization_id',
              'plan',
              'billing_interval',
              'extra_10gb_units',
              'extra_50gb_units',
              'custom_member_limit',
              'custom_attachment_quota_bytes',
              'created_at',
              'updated_at',
            ])
            .expression((eb) =>
              eb
                .selectFrom('organizations')
                .select([
                  'organizations.id',
                  eb.val(next.plan).as('plan'),
                  eb.val(next.billing_interval).as('billing_interval'),
                  eb.val(next.extra_10gb_units).as('extra_10gb_units'),
                  eb.val(next.extra_50gb_units).as('extra_50gb_units'),
                  eb.val(next.custom_member_limit).as('custom_member_limit'),
                  eb.val(next.custom_attachment_quota_bytes).as('custom_attachment_quota_bytes'),
                  eb.val(stamp).as('created_at'),
                  eb.val(stamp).as('updated_at'),
                ])
                .where(afterOrder),
            )
            .onConflict((oc) => oc.column('organization_id').doNothing()),
        )
      : db.statement((q) =>
          q
            .updateTable('organization_contracts')
            .set({ ...next, updated_at: stamp })
            .where('organization_id', '=', current.id)
            .where('plan', '=', contract.plan)
            .where('billing_interval', '=', contract.billing_interval)
            .where('extra_10gb_units', '=', contract.extra_10gb_units)
            .where('extra_50gb_units', '=', contract.extra_50gb_units)
            .where('custom_member_limit', 'is', contract.custom_member_limit)
            .where('custom_attachment_quota_bytes', 'is', contract.custom_attachment_quota_bytes)
            .$if(stripeWriter !== undefined, (query) => query.where(previousStatementChanged))
            .where((eb) =>
              eb.exists(eb.selectFrom('organizations').select('organizations.id').where(organizationAsRead)),
            ),
        ),
    db.statement((q) =>
      q
        .updateTable('organizations')
        // 同じ時刻・同じ契約値でも、直前の契約の更新に負けた要求が上限だけを書かないようにする。
        .where(previousStatementChanged)
        .set({
          member_limit: limits.member_limit,
          attachment_quota_bytes: limits.attachment_quota_bytes,
          trial_ends_on: null,
          ...(resuming ? { suspended_at: null, suspension_cause: null } : {}),
          ...(raised ? { attachment_quota_warned_at: null, attachment_quota_warning_pending_at: null } : {}),
          updated_at: stamp,
        })
        .where('id', '=', current.id)
        .where('kind', '=', 'team')
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('organization_contracts')
              .select('organization_contracts.organization_id')
              .where('organization_contracts.organization_id', '=', current.id)
              .where('organization_contracts.plan', '=', next.plan)
              .where('organization_contracts.billing_interval', '=', next.billing_interval)
              .where('organization_contracts.updated_at', '=', stamp),
          ),
        ),
    ),
  ]);
  // 順序の文が当たらなかった（今の記録より古いイベント）。何も書かず、履歴も残さない
  if (stripeWriter !== undefined && results[0]!.changes === 0) {
    return {
      contract: contract ?? next,
      member_limit: current.member_limit,
      attachment_quota_bytes: current.attachment_quota_bytes,
      trial_ends_on: current.trial_ends_on,
      changes: null,
      stale: true,
    };
  }
  const written = results[orderStatement.length]!;
  if (written.changes === 0) {
    // 請求管理者の変更で、読んだ後に担当を解除されていたら、担当外と同じ 404。
    // 停止中を許さない呼び出しで、読んだ後に停止されていたら、入口と同じ 403（競合の 409 と分ける）
    if (!allowSuspended) {
      const row = await db.first(
        db.statement((q) =>
          q
            .selectFrom('organizations')
            .select((eb) => [
              'organizations.suspended_at',
              (billingAccountId === undefined ? eb.lit(1) : activeBillingAdmin(eb, billingAccountId)).as(
                'billing_active',
              ),
            ])
            .where('organizations.id', '=', current.id),
        ),
      );
      if (billingAccountId !== undefined && !Number(row?.billing_active)) throw new ApiError(404, 'not_found');
      if (row?.suspended_at != null) throw new ApiError(403, 'organization_suspended');
    }
    throw new ApiError(409, 'conflict');
  }

  // 契約の条件が変わったときは、プランと支払いの周期を組で残す。同じ条件で上限を揃えたときは上限の前後を表示する。
  const changes: Record<string, readonly [unknown, unknown]> = {};
  if (!sameTerms) {
    changes.plan = [contract?.plan ?? null, next.plan];
    changes.billing_interval = [contract?.billing_interval ?? null, next.billing_interval];
    if (contract?.plan === 'custom' || next.plan === 'custom') {
      changes.custom_member_limit = [contract?.custom_member_limit ?? null, next.custom_member_limit];
      changes.custom_attachment_quota_bytes = [
        contract?.custom_attachment_quota_bytes ?? null,
        next.custom_attachment_quota_bytes,
      ];
    }
  }
  if (current.member_limit !== limits.member_limit) changes.member_limit = [current.member_limit, limits.member_limit];
  if (current.attachment_quota_bytes !== limits.attachment_quota_bytes) {
    changes.attachment_quota_bytes = [current.attachment_quota_bytes, limits.attachment_quota_bytes];
  }
  if (current.trial_ends_on !== null) changes.trial_ends_on = [current.trial_ends_on, null];
  if (raised && current.attachment_quota_warned_at !== null) {
    changes.attachment_quota_warned_at = [current.attachment_quota_warned_at, null];
  }
  return {
    contract: next,
    member_limit: limits.member_limit,
    attachment_quota_bytes: limits.attachment_quota_bytes,
    trial_ends_on: null,
    changes,
    // resuming は停止中を読んだときだけ真で、そのとき suspended_at と suspension_cause は空でない（上の確認と書く文の条件）
    ...(resuming
      ? { resumed: { suspended_at: current.suspended_at!, suspension_cause: current.suspension_cause! } }
      : {}),
  };
}
