import { now } from '../../shared/clock.ts';
import type { OutputOf } from '../../shared/operations/define.ts';
import {
  CAPACITY_OVERRIDES_PAGE_SIZE,
  capacityOverrideDelete,
  capacityOverrideSet,
  capacityPeriodUpdate,
  capacitySettings,
  capacitySettingsUpdate,
} from '../../shared/operations/organization/capacity-settings.ts';
import type { OrganizationActor, OrganizationDb, OrganizationTables, QueryCreator } from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { implement } from './implement.ts';
import { cannotEnterOrganization } from './organization-departure.ts';
import { actorUserIdOf } from './write-guards.ts';

type Settings = OutputOf<typeof capacitySettings>['current'];
const defaults: Settings = { daily_hours: 8, tolerance_percent: 12.5, working_weekdays: 62 };
const settingColumns = ['daily_hours', 'tolerance_percent', 'working_weekdays'] as const;
const periodColumns = ['work_start_on', 'work_end_on'] as const;

function monthOf(at: Date): string {
  return at.toISOString().slice(0, 7);
}

function nextMonthOf(at: Date): string {
  const next = new Date(at);
  next.setUTCMonth(at.getUTCMonth() + 1, 1);
  return monthOf(next);
}

// まだアカウントの無い users 行は既存の管理者指名の取り消しで物理削除される。
export function capacityUser(
  query: QueryCreator<OrganizationTables>,
  organizationId: string,
  actor: OrganizationActor,
  requestedId?: string,
) {
  const actorId = actorUserIdOf(actor);
  const userId = requestedId ?? actorId;
  const candidate = query
    .selectFrom('users')
    .where('users.id', '=', userId)
    .where('users.organization_id', '=', organizationId)
    .where('users.account_id', 'is not', null);
  if (userId === actorId) {
    return candidate
      .where('users.disabled_at', 'is', null)
      .where((eb) => eb.not(eb.exists(cannotEnterOrganization(query, organizationId, actorId))));
  }
  if (!actor.isAdmin) throw new ApiError(404, 'not_found');
  // 操作を開始してから管理者の権限が外れた場合も、他人の基準や休みの読み書きは行わない。
  return candidate.where((eb) =>
    eb.exists(
      eb
        .selectFrom('users as admin')
        .select('admin.id')
        .where('admin.id', '=', actorId)
        .where('admin.organization_id', '=', organizationId)
        .where('admin.is_admin', '=', 1)
        .where('admin.disabled_at', 'is', null),
    ),
  );
}

// 設定は適用月の新しい順。設定がない月は既定値で計算するので、初期行を作る必要はない。
function settingsAt(history: OutputOf<typeof capacitySettings>['history'], month: string): Settings {
  const row = history.find((item) => item.effective_month <= month);
  if (row === undefined) return defaults;
  const { daily_hours, tolerance_percent, working_weekdays } = row;
  return { daily_hours, tolerance_percent, working_weekdays };
}

export const capacitySettingsOperation = implement(capacitySettings, async ({ db, actor, input }) => {
  const at = now();
  const currentMonth = monthOf(at);
  const nextMonth = nextMonthOf(at);
  const user = (q: QueryCreator<OrganizationTables>) => capacityUser(q, db.organizationId, actor, input.user_id);
  const before = input.overrides_before;
  const [period, settings, overrides] = await db.batch([
    db.statement((q) => user(q).select(periodColumns)),
    db.statement((q) =>
      q
        .selectFrom('user_capacity_settings')
        .select(['effective_month', ...settingColumns])
        .where('user_id', 'in', user(q).select('users.id'))
        .orderBy('effective_month', 'desc'),
    ),
    db.statement((q) => {
      const page = q
        .selectFrom('user_monthly_overrides')
        .select(['month', 'hours'])
        .where('user_id', 'in', user(q).select('users.id'))
        .orderBy('month', 'desc')
        .limit(CAPACITY_OVERRIDES_PAGE_SIZE + 1);
      return before === undefined ? page : page.where('month', '<', before);
    }),
  ]);
  const dates = period.rows[0];
  if (dates === undefined) throw new ApiError(404, 'not_found');
  const history = settings.rows;
  const overridesPage = overrides.rows.slice(0, CAPACITY_OVERRIDES_PAGE_SIZE);
  const next = overrides.rows.length > overridesPage.length ? overridesPage.at(-1)?.month : undefined;
  return {
    ...dates,
    current_month: currentMonth,
    next_month: nextMonth,
    current: settingsAt(history, currentMonth),
    next: settingsAt(history, nextMonth),
    history,
    overrides: overridesPage,
    ...(next === undefined ? {} : { next_overrides_before: next }),
  };
});

// 月の指定を断る前に対象への権限を確認して、他組織の ID と存在しない ID を同じ結果にそろえる。
async function rejectMonth(db: OrganizationDb, actor: OrganizationActor, userId?: string): Promise<never> {
  const user = await db.first(
    db.statement((q) => capacityUser(q, db.organizationId, actor, userId).select('users.id')),
  );
  if (user === undefined) throw new ApiError(404, 'not_found');
  throw new ApiError(409, 'conflict');
}

export const capacitySettingsUpdateOperation = implement(capacitySettingsUpdate, async ({ db, actor, input }) => {
  const at = now();
  const { user_id, effective_month, daily_hours, tolerance_percent, working_weekdays } = input;
  if (effective_month !== nextMonthOf(at)) await rejectMonth(db, actor, user_id);
  const [result] = await db.batch([
    db.statement((q) =>
      q
        .insertInto('user_capacity_settings')
        .columns(['user_id', 'effective_month', ...settingColumns, 'created_at'])
        .expression(
          capacityUser(q, db.organizationId, actor, user_id).select((eb) => [
            'users.id as user_id',
            eb.val(effective_month).as('effective_month'),
            eb.val(daily_hours).as('daily_hours'),
            eb.val(tolerance_percent).as('tolerance_percent'),
            eb.val(working_weekdays).as('working_weekdays'),
            eb.val(at.toISOString()).as('created_at'),
          ]),
        )
        .onConflict((oc) =>
          oc.columns(['user_id', 'effective_month']).doUpdateSet({
            daily_hours,
            tolerance_percent,
            working_weekdays,
          }),
        )
        .returning(['effective_month', ...settingColumns]),
    ),
  ]);
  const row = result.rows[0];
  if (row === undefined) throw new ApiError(404, 'not_found');
  return row;
});

export const capacityPeriodUpdateOperation = implement(capacityPeriodUpdate, async ({ db, actor, input }) => {
  const { user_id, work_start_on, work_end_on } = input;
  const [result] = await db.batch([
    db.statement((q) =>
      q
        .updateTable('users')
        .set({ work_start_on, work_end_on, updated_at: now().toISOString() })
        .where('id', 'in', capacityUser(q, db.organizationId, actor, user_id).select('users.id'))
        .returning(periodColumns),
    ),
  ]);
  const row = result.rows[0];
  if (row === undefined) throw new ApiError(404, 'not_found');
  return row;
});

export const capacityOverrideSetOperation = implement(capacityOverrideSet, async ({ db, actor, input }) => {
  const at = now();
  const { user_id, month, hours } = input;
  if (month < monthOf(at)) await rejectMonth(db, actor, user_id);
  const timestamp = at.toISOString();
  const [result] = await db.batch([
    db.statement((q) =>
      q
        .insertInto('user_monthly_overrides')
        .columns(['user_id', 'month', 'hours', 'created_at', 'updated_at'])
        .expression(
          capacityUser(q, db.organizationId, actor, user_id).select((eb) => [
            'users.id as user_id',
            eb.val(month).as('month'),
            eb.val(hours).as('hours'),
            eb.val(timestamp).as('created_at'),
            eb.val(timestamp).as('updated_at'),
          ]),
        )
        .onConflict((oc) => oc.columns(['user_id', 'month']).doUpdateSet({ hours, updated_at: timestamp }))
        .returning(['month', 'hours']),
    ),
  ]);
  const row = result.rows[0];
  if (row === undefined) throw new ApiError(404, 'not_found');
  return row;
});

export const capacityOverrideDeleteOperation = implement(capacityOverrideDelete, async ({ db, actor, input }) => {
  const { user_id, month } = input;
  if (month < monthOf(now())) await rejectMonth(db, actor, user_id);
  const user = (q: QueryCreator<OrganizationTables>) =>
    capacityUser(q, db.organizationId, actor, user_id).select('users.id');
  // 一度消した月の再送は成功する。対象ユーザーの確認も同じバッチで行う。
  const [target] = await db.batch([
    db.statement(user),
    db.statement((q) =>
      q.deleteFrom('user_monthly_overrides').where('user_id', 'in', user(q)).where('month', '=', month),
    ),
  ]);
  if (target.rows[0] === undefined) throw new ApiError(404, 'not_found');
  return { month };
});
