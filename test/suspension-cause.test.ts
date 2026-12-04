// 組織の停止の理由（organizations.suspension_cause。Issue #1907）の書き手。
// - 運用者の停止（organization-suspend）と停止の理由の切り替え（organization-suspension-update）は 'operator'
// - 運用者の再開（organization-resume）は NULL に戻す
// - お試しの期限切れの定期処理（suspendExpiredTrials）は 'trial'。既に止まっている組織の理由は変えない
// どれも対象の組織だけを書き、ほかの組織の理由に触れない
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { commonDb, suspendExpiredTrials } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { setFixedNow } from '../src/shared/clock.ts';
import {
  organizationResume,
  organizationSuspend,
  organizationSuspensionUpdate,
} from '../src/shared/operations/operator/index.ts';
import { createOrganization } from './factories.ts';
import { post } from './operations/harness.ts';
import { getOperator, withNewSession } from './operations/world.ts';

const app = createApp(implementedOperations);
const SUSPENDED_AT = '2026-11-20T00:00:00.000Z';
const LATER_PURGE_ON = '2999-12-31';

afterEach(() => {
  vi.restoreAllMocks();
  setFixedNow(undefined);
});

const operatorToken = async () => (await withNewSession(await getOperator())).token;

async function organizationRow(id: string) {
  const db = commonDb(env);
  return db.first(db.statement((q) => q.selectFrom('organizations').selectAll().where('id', '=', id)));
}

async function causeOf(id: string) {
  return (await organizationRow(id))?.suspension_cause;
}

describe('運用者の停止は理由を operator にする', () => {
  test.each([['temporary'], ['cancellation']] as const)('%s の停止', async (kind) => {
    const organization = await createOrganization();
    const bystander = await createOrganization();
    const res = await post(app, organizationSuspend, {
      token: await operatorToken(),
      body: { slug: organization.slug, kind },
    });
    expect(res.status).toBe(200);
    expect(await causeOf(organization.id)).toBe('operator');
    expect(await organizationRow(bystander.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
  });

  test('既に止まっている組織への停止は 409 で、理由を書き換えない', async () => {
    const organization = await createOrganization({ suspended_at: SUSPENDED_AT, suspension_cause: 'billing' });
    const res = await post(app, organizationSuspend, {
      token: await operatorToken(),
      body: { slug: organization.slug, kind: 'temporary' },
    });
    expect(res.status).toBe(409);
    expect(await causeOf(organization.id)).toBe('billing');
  });
});

describe('停止の理由の切り替えは理由を operator にする（自動で再開しない停止にする）', () => {
  test.each([
    ['解約の停止から解約の予定日へ', 'billing', null, 'cancellation'],
    ['お試しの期限切れの停止から解約の予定日へ', 'trial', null, 'cancellation'],
    ['運用者の解約から一時的な停止へ', 'operator', LATER_PURGE_ON, 'temporary'],
    ['理由の無い解約から一時的な停止へ', null, LATER_PURGE_ON, 'temporary'],
  ] as const)('%s', async (_, cause, purgeOn, kind) => {
    const organization = await createOrganization({
      suspended_at: SUSPENDED_AT,
      suspension_cause: cause,
      purge_on: purgeOn,
    });
    const bystander = await createOrganization({ suspended_at: SUSPENDED_AT, suspension_cause: 'billing' });
    const res = await post(app, organizationSuspensionUpdate, {
      token: await operatorToken(),
      body: { slug: organization.slug, kind },
    });
    expect(res.status).toBe(200);
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: SUSPENDED_AT,
      suspension_cause: 'operator',
    });
    expect(await causeOf(bystander.id)).toBe('billing');
  });

  test('今と同じ理由への切り替え（409）は、理由を書き換えない', async () => {
    const organization = await createOrganization({ suspended_at: SUSPENDED_AT, suspension_cause: 'billing' });
    const res = await post(app, organizationSuspensionUpdate, {
      token: await operatorToken(),
      body: { slug: organization.slug, kind: 'temporary' },
    });
    expect(res.status).toBe(409);
    expect(await causeOf(organization.id)).toBe('billing');
  });
});

describe('運用者の再開は理由を NULL に戻す', () => {
  test.each([['operator'], ['trial'], ['billing'], [null]] as const)('理由 %s からの再開', async (cause) => {
    const organization = await createOrganization({ suspended_at: SUSPENDED_AT, suspension_cause: cause });
    const bystander = await createOrganization({ suspended_at: SUSPENDED_AT, suspension_cause: 'trial' });
    const res = await post(app, organizationResume, {
      token: await operatorToken(),
      body: { slug: organization.slug },
    });
    expect(res.status).toBe(200);
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await organizationRow(bystander.id)).toMatchObject({
      suspended_at: SUSPENDED_AT,
      suspension_cause: 'trial',
    });
  });
});

describe('お試しの期限切れの定期処理は理由を trial にする', () => {
  test('止めた組織は trial になり、止まっていない組織と期限の来ていない組織は NULL のまま', async () => {
    const expired = await createOrganization({ trial_ends_on: '2026-10-30' });
    const notYet = await createOrganization({ trial_ends_on: '2026-11-30' });
    const at = new Date('2026-11-01T01:00:00.000Z');
    const stopped = await suspendExpiredTrials(env, '2026-11-01', at);
    expect(stopped.map((row) => row.id)).toContain(expired.id);
    expect(await organizationRow(expired.id)).toMatchObject({
      suspended_at: at.toISOString(),
      suspension_cause: 'trial',
      purge_on: null,
    });
    expect(await organizationRow(notYet.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
  });

  test('既に止まっている期限切れの組織（運用者、解約、理由の無い停止）の理由は変えない', async () => {
    const cases = [
      await createOrganization({
        trial_ends_on: '2026-10-30',
        suspended_at: SUSPENDED_AT,
        suspension_cause: 'operator',
      }),
      await createOrganization({
        trial_ends_on: '2026-10-30',
        suspended_at: SUSPENDED_AT,
        suspension_cause: 'billing',
      }),
      await createOrganization({ trial_ends_on: '2026-10-30', suspended_at: SUSPENDED_AT }),
    ];
    await suspendExpiredTrials(env, '2026-11-01', new Date('2026-11-01T01:00:00.000Z'));
    expect(await causeOf(cases[0]!.id)).toBe('operator');
    expect(await causeOf(cases[1]!.id)).toBe('billing');
    expect(await causeOf(cases[2]!.id)).toBeNull();
    for (const organization of cases) expect((await organizationRow(organization.id))?.suspended_at).toBe(SUSPENDED_AT);
  });
});
