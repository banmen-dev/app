// 組織の変更の履歴（docs/data-model.md の change_logs の「組織の変更の履歴」）。管理者だけが読む。
// 出す行は、ワークスペースの外の行（workspace_id が空）と、ワークスペースの作成、終了、再開の行。所属や招待など、
// ワークスペースの中の行は出さない。changes_json はそのまま返さず、種類ごとに画面の文に要る値だけを取り出す
import { WAITING_PASSWORD_USER_NAME_IN_LOG, WAITING_USER_NAME_IN_LOG } from '../../shared/claim-token.ts';
import {
  ORGANIZATION_HISTORY_PAGE_SIZE,
  organizationHistory,
} from '../../shared/operations/organization/organization-history.ts';
import type { OutputOf } from '../../shared/operations/define.ts';
import {
  billingIntervals,
  organizationPlans,
  type BillingInterval,
  type OrganizationPlan,
} from '../../shared/organization-plan.ts';
import { organizationHistoryRowFilter, type OrganizationDb } from '../db/index.ts';
import { implement } from './implement.ts';

type Entry = OutputOf<typeof organizationHistory>['entries'][number];
type HistoryEvent = Entry['event'];
type Cursor = NonNullable<OutputOf<typeof organizationHistory>['next']>;

type HistoryRow = {
  entity_type: string;
  entity_id: string;
  actor_user_id: string | null;
  action: string;
  changes_json: string;
  // users の今の名前。login_subject の無い行（Google の招待でログインを待つ行。name はメールアドレス）は null にして読む
  entity_user_name: string | null;
  workspace_name: string | null;
  // 運用者の操作か（operator の列が空でない）。SQLite の真偽は 0 と 1
  by_operator: unknown;
  // 請求管理者の操作か（billing_account_id の列が空でない）。SQLite の真偽は 0 と 1
  by_billing_admin: unknown;
};

type Changes = Record<string, unknown>;

function parseChanges(json: string): Changes {
  try {
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Changes) : {};
  } catch {
    return {};
  }
}

// `{"列名": [前, 後]}` の前と後。形が違えば undefined
function pairOf(changes: Changes, column: string): readonly [unknown, unknown] | undefined {
  const value = changes[column];
  return Array.isArray(value) && value.length === 2 ? [value[0], value[1]] : undefined;
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

// ログインを待つ行の仮の名前と、メールアドレスに見えるもの（@ を含む）は使わない
function loggedPersonName(changes: Changes, side: 0 | 1): string | null {
  const logged = textOrNull(pairOf(changes, 'name')?.[side]);
  if (
    logged === null ||
    logged === WAITING_USER_NAME_IN_LOG ||
    logged === WAITING_PASSWORD_USER_NAME_IN_LOG ||
    logged.includes('@')
  )
    return null;
  return logged;
}

// 記録にそのときの名前があればそれを、無ければ users の今の名前（ログインを待つ行は null で読む）
function personName(changes: Changes, row: HistoryRow): string | null {
  return loggedPersonName(changes, 1) ?? row.entity_user_name;
}

// 本人が自分の行に書いた記録（Google の招待の URL から結んだとき。src/server/db/cross-organization.ts の claimLogStatement）
function bySelf(row: HistoryRow): boolean {
  return row.actor_user_id !== null && row.actor_user_id === row.entity_id;
}

function userEvent(action: string, changes: Changes, row: HistoryRow): HistoryEvent {
  const isAdmin = pairOf(changes, 'is_admin');
  const disabledAt = pairOf(changes, 'disabled_at');
  // 運用者の指名（users の作成）。Google の招待は、ログインするまで名前が分からない
  if (action === 'create') {
    return isAdmin?.[1] === 1 ? { kind: 'admin_designated', name: personName(changes, row) } : { kind: 'other' };
  }
  // 運用者が管理者を指名し直したときに消した、まだログインしていない前の指名（src/server/db/operator-reassign-admin.ts）。
  // 行は消えているので、名前は記録の前の値から取る。人がした users の削除は other のまま
  if (action === 'delete') {
    return row.actor_user_id === null && row.by_operator && isAdmin?.[0] === 1 && isAdmin[1] === null
      ? { kind: 'admin_designation_removed', name: loggedPersonName(changes, 0) }
      : { kind: 'other' };
  }
  if (action !== 'update') return { kind: 'other' };
  // 指名 URL で待つ行を結んだとき（本人が、待つ行の空の sub を埋めた）
  const loginSubject = pairOf(changes, 'login_subject');
  if (loginSubject !== undefined) {
    return loginSubject[0] === null && bySelf(row)
      ? { kind: 'admin_login_linked', name: personName(changes, row) }
      : { kind: 'other' };
  }
  // 指名 URL で結んだ人が、同じ組織に既にいた（本人の行を管理者にして無効を解いた、統合の記録。
  // 列は is_admin と disabled_at だけ）。別の管理者が有効に戻して管理者にした記録とは、した人で分ける。
  // 管理者の無効化（user-disable）は、同じ文で解除するので is_admin（1 から 0）と disabled_at（空から日時）の両方を持ち、無効化と読む
  if (isAdmin !== undefined && disabledAt !== undefined) {
    if (isAdmin[1] === 1 && disabledAt[1] === null && bySelf(row) && Object.keys(changes).length === 2) {
      return { kind: 'admin_designation_merged', name: row.entity_user_name };
    }
    if (isAdmin[0] === 1 && isAdmin[1] === 0 && disabledAt[0] === null && disabledAt[1] !== null) {
      return { kind: 'user_disabled', name: row.entity_user_name };
    }
    return { kind: 'other' };
  }
  if (isAdmin !== undefined) {
    if (isAdmin[1] === 1) return { kind: 'admin_designated', name: row.entity_user_name };
    if (isAdmin[0] === 1) return { kind: 'admin_revoked', name: row.entity_user_name };
  }
  if (disabledAt !== undefined) {
    if (disabledAt[0] === null && disabledAt[1] !== null) return { kind: 'user_disabled', name: row.entity_user_name };
    if (disabledAt[0] !== null && disabledAt[1] === null) return { kind: 'user_enabled', name: row.entity_user_name };
  }
  return { kind: 'other' };
}

const isPlan = (value: unknown): value is OrganizationPlan =>
  typeof value === 'string' && (organizationPlans as readonly string[]).includes(value);
const isInterval = (value: unknown): value is BillingInterval =>
  typeof value === 'string' && (billingIntervals as readonly string[]).includes(value);

// 運用者の契約の変更（organization-plan-update）。プランと支払いの周期は組で残している。組がそろわない行と、知らない値の行は扱わない
function planChange(changes: Changes): HistoryEvent | undefined {
  const plan = pairOf(changes, 'plan');
  const interval = pairOf(changes, 'billing_interval');
  if (plan === undefined || interval === undefined) return undefined;
  const [planFrom, planTo] = plan;
  const [intervalFrom, intervalTo] = interval;
  if (!isPlan(planTo) || !isInterval(intervalTo)) return undefined;
  const customTerms = (index: 0 | 1) => {
    const fields: { custom_member_limit?: number | null; custom_attachment_quota_bytes?: number | null } = {};
    for (const key of ['custom_member_limit', 'custom_attachment_quota_bytes'] as const) {
      const pair = pairOf(changes, key);
      if (
        pair !== undefined &&
        (pair[index] === null || (typeof pair[index] === 'number' && Number.isInteger(pair[index])))
      )
        fields[key] = pair[index] as number | null;
    }
    return fields;
  };
  const to = { plan: planTo, billing_interval: intervalTo, ...customTerms(1) };
  if (planFrom === null && intervalFrom === null) return { kind: 'organization_plan_changed', from: null, to };
  if (!isPlan(planFrom) || !isInterval(intervalFrom)) return undefined;
  return {
    kind: 'organization_plan_changed',
    from: { plan: planFrom, billing_interval: intervalFrom, ...customTerms(0) },
    to,
  };
}

function storageChange(changes: Changes): HistoryEvent | undefined {
  const ten = pairOf(changes, 'extra_10gb_units');
  const fifty = pairOf(changes, 'extra_50gb_units');
  const interval = pairOf(changes, 'billing_interval');
  if (!ten || !fifty || !interval || !isInterval(interval[1])) return undefined;
  if (interval[0] !== null && !isInterval(interval[0])) return undefined;
  if (![...ten, ...fifty].every((value) => typeof value === 'number' && Number.isInteger(value) && value >= 0))
    return undefined;
  return {
    kind: 'organization_storage_changed',
    from: {
      extra_10gb_units: ten[0] as number,
      extra_50gb_units: fifty[0] as number,
      billing_interval: interval[0],
    },
    to: { extra_10gb_units: ten[1] as number, extra_50gb_units: fifty[1] as number, billing_interval: interval[1] },
  };
}

function limitChange(changes: Changes, column: string): [number, number] | undefined {
  const [from, to] = pairOf(changes, column) ?? [];
  if (
    typeof from === 'number' &&
    typeof to === 'number' &&
    Number.isSafeInteger(from) &&
    Number.isSafeInteger(to) &&
    from >= 0 &&
    to >= 0 &&
    from !== to
  ) {
    return [from, to];
  }
}

function organizationEvent(changes: Changes, row: HistoryRow): HistoryEvent {
  switch (row.action) {
    case 'create':
      return { kind: 'organization_created', name: textOrNull(pairOf(changes, 'name')?.[1]) };
    case 'suspend':
      return { kind: 'organization_suspended', purge_on: textOrNull(pairOf(changes, 'purge_on')?.[1]) };
    case 'resume':
      return { kind: 'organization_resumed' };
    case 'update': {
      const purgeOn = pairOf(changes, 'purge_on');
      if (purgeOn !== undefined) return { kind: 'organization_suspension_changed', purge_on: textOrNull(purgeOn[1]) };
      const storage = storageChange(changes);
      if (storage !== undefined) return storage;
      const plan = planChange(changes);
      if (plan !== undefined) return plan;
      // 契約・追加容量の記録にも上限は入る。契約の項目が壊れた行を上限の直接変更として扱わない。
      // 上限だけの行は、運用者の上限の変更か、同じ契約のまま上限だけを揃えた契約の変更（運用者、組織の管理者、請求管理者）が書く。
      // 定期処理の行と、した人を2つ以上持つ壊れた行は上限の変更にしない
      const byOne =
        [Boolean(row.by_operator), row.actor_user_id !== null, Boolean(row.by_billing_admin)].filter(Boolean).length ===
        1;
      if (byOne && !('plan' in changes || 'billing_interval' in changes)) {
        const memberLimit = limitChange(changes, 'member_limit');
        const quotaBytes = limitChange(changes, 'attachment_quota_bytes');
        if (memberLimit !== undefined || quotaBytes !== undefined) {
          return {
            kind: 'organization_quota_changed',
            ...(memberLimit === undefined ? {} : { member_limit: memberLimit }),
            ...(quotaBytes === undefined ? {} : { attachment_quota_bytes: quotaBytes }),
          };
        }
      }
      // vocabulary は言葉づかいを選べた頃に残した行の項目
      if ('vocabulary' in changes || 'theme' in changes) return { kind: 'organization_settings_changed' };
      return { kind: 'other' };
    }
    default:
      return { kind: 'other' };
  }
}

function workspaceEvent(action: string, changes: Changes, row: HistoryRow): HistoryEvent {
  switch (action) {
    case 'create':
      return {
        kind: 'workspace_created',
        workspace_name: textOrNull(pairOf(changes, 'name')?.[1]) ?? row.workspace_name,
      };
    case 'close':
      return { kind: 'workspace_closed', workspace_name: row.workspace_name };
    case 'reopen':
      return { kind: 'workspace_reopened', workspace_name: row.workspace_name };
    case 'delete':
      return {
        kind: 'workspace_deleted',
        workspace_name: textOrNull(pairOf(changes, 'name')?.[0]) ?? row.workspace_name,
      };
    default:
      return { kind: 'other' };
  }
}

// entity_type と action（と changes_json の列）の組を、画面の文の種類にする。知らない組は other
function historyEvent(row: HistoryRow): HistoryEvent {
  const changes = parseChanges(row.changes_json);
  switch (row.entity_type) {
    case 'organization':
      return organizationEvent(changes, row);
    case 'user':
      return userEvent(row.action, changes, row);
    case 'workspace':
      return workspaceEvent(row.action, changes, row);
    case 'delegatee':
      if (row.action === 'create') return { kind: 'delegatee_created', name: textOrNull(pairOf(changes, 'name')?.[1]) };
      if (row.action === 'update') return { kind: 'delegatee_renamed', name: textOrNull(pairOf(changes, 'name')?.[1]) };
      if (row.action === 'delete') return { kind: 'delegatee_deleted' };
      return { kind: 'other' };
    default:
      return { kind: 'other' };
  }
}

// Stripe が書いた停止と再開の行か（した人は呼び出し側が空と確かめる）。理由（suspension_cause）の前後の値で見分ける。
// 停止は理由が billing へ変わった行、再開は billing か trial から空へ変わった行。運用者の理由（operator）や理由の列が無い行は違う
function byStripeSuspension(row: HistoryRow): boolean {
  if (row.entity_type !== 'organization' || (row.action !== 'suspend' && row.action !== 'resume')) return false;
  const cause = pairOf(parseChanges(row.changes_json), 'suspension_cause');
  if (cause === undefined) return false;
  return row.action === 'suspend'
    ? cause[1] === 'billing'
    : (cause[0] === 'billing' || cause[0] === 'trial') && cause[1] === null;
}

// 1回に PAGE_SIZE + 1 行を読み、余った1行で続きがあるかを決める。並びは created_at と id の新しい順で、同じ日時は id で決める。
// 部分索引 change_logs_organization_history (organization_id, created_at, id) を、組織の等号と created_at <= カーソルの範囲で使い、
// 並べ替えも索引の順で済ませる。部分索引を使わせるため、出す行の条件は索引と同じ式（organizationHistoryRowFilter）で書く。
// した人と対象の名前は、同じ文で users と workspaces を組織で絞って結んで引く（どちらも組織の中の表）
// テスト（test/organization-history.test.ts）が実行計画を見るので、文を組む関数を分ける
export function organizationHistoryStatement(db: OrganizationDb, before: Cursor | null) {
  const organizationId = db.organizationId;
  return db.statement((q) =>
    q
      .selectFrom('change_logs as cl')
      .leftJoin('users as au', (join) =>
        join.onRef('au.id', '=', 'cl.actor_user_id').on('au.organization_id', '=', organizationId),
      )
      .leftJoin('users as eu', (join) =>
        join
          .onRef('eu.id', '=', 'cl.entity_id')
          .on('cl.entity_type', '=', 'user')
          .on('eu.organization_id', '=', organizationId),
      )
      .leftJoin('workspaces as w', (join) =>
        join
          .onRef('w.id', '=', 'cl.entity_id')
          .on('cl.entity_type', '=', 'workspace')
          .on('w.organization_id', '=', organizationId),
      )
      .select((eb) => [
        'cl.id',
        'cl.created_at',
        'cl.entity_type',
        'cl.entity_id',
        'cl.action',
        'cl.changes_json',
        'cl.actor_user_id',
        // 運用者のログインの ID と請求管理者のアカウントの ID は読まず、運用者か請求管理者の操作かどうかだけを読む
        eb('cl.operator', 'is not', null).as('by_operator'),
        eb('cl.billing_account_id', 'is not', null).as('by_billing_admin'),
        eb.case().when('au.login_subject', 'is not', null).then(eb.ref('au.name')).else(null).end().as('actor_name'),
        eb
          .case()
          .when('eu.login_subject', 'is not', null)
          .then(eb.ref('eu.name'))
          .else(null)
          .end()
          .as('entity_user_name'),
        'w.name as workspace_name',
      ])
      .where('cl.organization_id', '=', organizationId)
      .where(organizationHistoryRowFilter('cl'))
      .$if(before !== null, (query) =>
        query
          .where('cl.created_at', '<=', before!.created_at)
          .where((eb) => eb.or([eb('cl.created_at', '<', before!.created_at), eb('cl.id', '<', before!.id)])),
      )
      .orderBy('cl.created_at', 'desc')
      .orderBy('cl.id', 'desc')
      .limit(ORGANIZATION_HISTORY_PAGE_SIZE + 1),
  );
}

export const organizationHistoryOperation = implement(organizationHistory, async ({ db, input }) => {
  const rows = await db.rows(organizationHistoryStatement(db, input.before ?? null));

  const page = rows.slice(0, ORGANIZATION_HISTORY_PAGE_SIZE);
  const last = page.at(-1);
  const entries: Entry[] = page.map((row) => {
    const event = historyEvent(row);
    // した人が空の行のうち、契約のプランと支払いの周期を変えた行は、Stripe が反映した変更（Issue #1902）。
    // 停止と再開の行は、停止の理由が billing へ変わった停止、billing か trial から空に変わった再開が Stripe（解約と買い直し。Issue #1907）。
    // ほかの定期処理の行（お試しの期限切れの停止など）は、自動の処理のまま
    const automatic: Entry['actor'] =
      event.kind === 'organization_plan_changed' || byStripeSuspension(row) ? { kind: 'stripe' } : { kind: 'system' };
    return {
      id: row.id,
      created_at: row.created_at,
      actor:
        row.actor_user_id !== null
          ? { kind: 'user', id: row.actor_user_id, name: row.actor_name }
          : row.by_operator
            ? { kind: 'operator' }
            : row.by_billing_admin
              ? { kind: 'billing_admin' }
              : automatic,
      event,
    };
  });
  return {
    entries,
    next:
      rows.length > ORGANIZATION_HISTORY_PAGE_SIZE && last !== undefined
        ? { created_at: last.created_at, id: last.id }
        : null,
  };
});
