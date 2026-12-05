import { now } from '../../shared/clock.ts';
import type { OutputOf } from '../../shared/operations/define.ts';
import {
  USER_TIME_OFF_PAGE_SIZE,
  userTimeOffDelete,
  userTimeOffList,
  userTimeOffSet,
} from '../../shared/operations/organization/user-time-off.ts';
import type { OrganizationActor, OrganizationTables, QueryCreator } from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { capacityUser } from './capacity-settings.ts';
import { implement } from './implement.ts';
import { cannotEnterOrganization } from './organization-departure.ts';
import { actorUserIdOf } from './write-guards.ts';

type TimeOffKind = OutputOf<typeof userTimeOffSet>['kind'];
const columns = ['off_on', 'kind'] as const;

function timeOffUser(
  query: QueryCreator<OrganizationTables>,
  organizationId: string,
  actor: OrganizationActor,
  requestedId?: string,
) {
  const user = capacityUser(query, organizationId, actor, requestedId);
  const actorId = actorUserIdOf(actor);
  if (requestedId !== undefined && requestedId !== actorId) return user;
  // 入口を通った後で最後の所属がなくなった場合も、本人の読み書きを止める。
  return user.where((eb) => eb.not(eb.exists(cannotEnterOrganization(query, organizationId, actorId))));
}

export const userTimeOffListOperation = implement(userTimeOffList, async ({ db, actor, input }) => {
  const user = (q: QueryCreator<OrganizationTables>) =>
    timeOffUser(q, db.organizationId, actor, input.user_id).select('users.id');
  const { before } = input;
  const [target, result] = await db.batch([
    db.statement(user),
    db.statement((q) => {
      const page = q
        .selectFrom('user_time_off')
        .select(columns)
        .where('user_id', '=', user(q))
        .orderBy('off_on', 'desc')
        .limit(USER_TIME_OFF_PAGE_SIZE + 1);
      return before === undefined ? page : page.where('off_on', '<', before);
    }),
  ]);
  if (target.rows[0] === undefined) throw new ApiError(404, 'not_found');
  // kind の取りうる値は user_time_off の CHECK と同じ。
  const time_off = result.rows
    .slice(0, USER_TIME_OFF_PAGE_SIZE)
    .map(({ off_on, kind }) => ({ off_on, kind: kind as TimeOffKind }));
  const next_before = result.rows.length > time_off.length ? time_off.at(-1)?.off_on : undefined;
  return { time_off, next_before };
});

export const userTimeOffSetOperation = implement(userTimeOffSet, async ({ db, actor, input }) => {
  const { user_id, off_on, kind } = input;
  const createdAt = now().toISOString();
  const [result] = await db.batch([
    db.statement((q) =>
      q
        .insertInto('user_time_off')
        .columns(['user_id', ...columns, 'created_at'])
        .expression(
          timeOffUser(q, db.organizationId, actor, user_id).select((eb) => [
            'users.id as user_id',
            eb.val(off_on).as('off_on'),
            eb.val(kind).as('kind'),
            eb.val(createdAt).as('created_at'),
          ]),
        )
        .onConflict((oc) => oc.columns(['user_id', 'off_on']).doUpdateSet({ kind }))
        .returning('off_on'),
    ),
  ]);
  const row = result.rows[0];
  if (row === undefined) throw new ApiError(404, 'not_found');
  return { off_on: row.off_on, kind };
});

export const userTimeOffDeleteOperation = implement(userTimeOffDelete, async ({ db, actor, input }) => {
  const { user_id, off_on } = input;
  const user = (q: QueryCreator<OrganizationTables>) =>
    timeOffUser(q, db.organizationId, actor, user_id).select('users.id');
  const [target] = await db.batch([
    db.statement(user),
    db.statement((q) => q.deleteFrom('user_time_off').where('user_id', 'in', user(q)).where('off_on', '=', off_on)),
  ]);
  if (target.rows[0] === undefined) throw new ApiError(404, 'not_found');
  return { off_on };
});
