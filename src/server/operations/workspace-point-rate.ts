import { isClockFixed, monthIn, now, startOfDayIn } from '../../shared/clock.ts';
import { addDays } from '../../shared/due.ts';
import {
  workspacePointRateList,
  workspacePointRateSet,
} from '../../shared/operations/workspace/workspace-point-rate.ts';
import { previousStatementChanged } from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { uuidv7 } from '../uuid.ts';
import { implement } from './implement.ts';
import { actorUserIdOf, changeLogColumns, openWorkspace, throwIfClosed } from './write-guards.ts';

const rateColumns = ['effective_month', 'hours_per_point'] as const;

export const workspacePointRateListOperation = implement(workspacePointRateList, async ({ db, workspace }) => {
  const { workspaceId, organizationId } = workspace;
  const [workspaces, rates] = await db.batch([
    db.statement((q) =>
      q
        .selectFrom('workspaces')
        .select('timezone')
        .where('id', '=', workspaceId)
        .where('organization_id', '=', organizationId),
    ),
    db.statement((q) =>
      q
        .selectFrom('workspace_point_rates')
        .select(rateColumns)
        .where('workspace_id', '=', workspaceId)
        .orderBy('effective_month', 'desc'),
    ),
  ]);
  const target = workspaces.rows[0];
  if (target === undefined) throw new ApiError(404, 'not_found');
  const currentMonth = monthIn(target.timezone);
  // 月の初日から32日後は必ず翌月に入る。
  const nextMonth = addDays(`${currentMonth}-01`, 32).slice(0, 7);
  return {
    current_month: currentMonth,
    next_month: nextMonth,
    current: rates.rows.find((row) => row.effective_month <= currentMonth) ?? null,
    history: rates.rows,
  };
});

export const workspacePointRateSetOperation = implement(
  workspacePointRateSet,
  async ({ db, workspace, actor, input }) => {
    const { workspaceId, organizationId } = workspace;
    const { effective_month, hours_per_point } = input;
    const next = { effective_month, hours_per_point };
    const before = await db.first(
      db.statement((q) =>
        q
          .selectFrom('workspaces as ws')
          .leftJoin('workspace_point_rates as rate', (join) =>
            join.onRef('rate.workspace_id', '=', 'ws.id').on('rate.effective_month', '=', effective_month),
          )
          .select(['ws.timezone', 'ws.closed_at', 'rate.hours_per_point'])
          .where('ws.id', '=', workspaceId)
          .where('ws.organization_id', '=', organizationId)
          .where('ws.deleted_at', 'is', null),
      ),
    );
    if (before === undefined) throw new ApiError(404, 'not_found');
    if (before.closed_at !== null) throw new ApiError(409, 'workspace_closed');
    const at = now();
    if (effective_month <= monthIn(before.timezone, at)) {
      throw new ApiError(409, 'conflict', { reason: 'point_rate_month_started' });
    }
    if (before.hours_per_point === hours_per_point) return next;

    const stamp = at.toISOString();
    const startsAt = startOfDayIn(before.timezone, `${effective_month}-01`).toISOString();
    const clockFixed = isClockFixed();
    const actorUserId = actorUserIdOf(actor);
    const [written] = await db.batch([
      db.statement((q) =>
        q
          .insertInto('workspace_point_rates')
          .columns(['workspace_id', ...rateColumns, 'created_at'])
          .expression(
            openWorkspace(q, organizationId, workspaceId)
              .clearSelect()
              .select((eb) => [
                'workspaces.id as workspace_id',
                eb.val(effective_month).as('effective_month'),
                eb.val(hours_per_point).as('hours_per_point'),
                eb.val(stamp).as('created_at'),
              ])
              .where('workspaces.deleted_at', 'is', null)
              .where('workspaces.timezone', '=', before.timezone)
              // D1 が書く時点でも適用前であることを確かめる。DEV_NOW の間は止めた時刻を使う。
              .where((eb) =>
                eb(
                  clockFixed ? eb.val(stamp) : eb.fn<string>('strftime', [eb.val('%Y-%m-%dT%H:%M:%fZ'), eb.val('now')]),
                  '<',
                  startsAt,
                ),
              )
              .where((eb) =>
                eb(
                  eb
                    .selectFrom('workspace_point_rates')
                    .select('hours_per_point')
                    .where('workspace_id', '=', workspaceId)
                    .where('effective_month', '=', effective_month),
                  'is',
                  before.hours_per_point,
                ),
              ),
          )
          .onConflict((oc) => oc.columns(['workspace_id', 'effective_month']).doUpdateSet({ hours_per_point })),
      ),
      db.statement((q) =>
        q
          .insertInto('change_logs')
          .columns(changeLogColumns)
          .expression(
            q
              .selectNoFrom((eb) => [
                eb.val(uuidv7(at)).as('id'),
                eb.val(organizationId).as('organization_id'),
                eb.val(workspaceId).as('workspace_id'),
                eb.val(actorUserId).as('actor_user_id'),
                eb.val('workspace').as('entity_type'),
                eb.val(workspaceId).as('entity_id'),
                eb.val('update').as('action'),
                eb
                  .val(
                    JSON.stringify({
                      point_rate: [
                        before.hours_per_point === null
                          ? null
                          : { effective_month, hours_per_point: before.hours_per_point },
                        next,
                      ],
                    }),
                  )
                  .as('changes_json'),
                eb.val(stamp).as('created_at'),
              ])
              .where(previousStatementChanged),
          ),
      ),
    ]);
    if (written.changes > 0) return next;
    await throwIfClosed(db, workspaceId);
    if (effective_month <= monthIn(before.timezone)) {
      throw new ApiError(409, 'conflict', { reason: 'point_rate_month_started' });
    }
    throw new ApiError(409, 'conflict');
  },
);
