// #916: 鍵の入れ替え。古い版の暗号文を現行の鍵で書き直す定期処理を、Workers の D1 と R2 で確かめる。
import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { decryptCredential, encryptCredential } from '../src/server/crypto/credential.ts';
import { orgDb } from '../src/server/db/index.ts';
import { readOutdatedCredentialsForTest, rewriteCredentialForTest } from '../src/server/db/testing.ts';
import { credentialStampOf } from '../src/server/import/credential-stamp.ts';
import worker from '../src/server/index.ts';
import { rotateCredentialKeys } from '../src/server/scheduled/rotate-credential-keys.ts';
import {
  createConnection,
  createOrganization,
  createUser,
  createWorkspace,
  uuidv7,
  type OrganizationFixture,
} from './factories.ts';

const NOW = new Date('2026-11-29T01:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const key = (fill: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(fill)));
const withKeys = (keys: Record<string, string>): Env =>
  Object.assign({}, env, { CONNECTION_CREDENTIAL_KEYS: JSON.stringify(keys) });
const v1 = withKeys({ '1': key(1) });
const v12 = withKeys({ '1': key(1), '2': key(2) });
const v123 = withKeys({ '1': key(1), '2': key(2), '3': key(3) });
const CURSOR_KEY = 'system/rotate-credential-keys-cursor';

// テストの間でストレージは共有されるので、作った接続と進捗を片付ける（前のテストの暗号文が、飛ばした行の数や巡回の終わりを変えないように）
const created: OrganizationFixture[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await env.ATTACHMENTS.delete(CURSOR_KEY);
  for (const organization of created.splice(0)) {
    const db = orgDb(env, organization.verified);
    await db.run(db.statement((q) => q.deleteFrom('connections')));
  }
});

async function fixture(overrides: Parameters<typeof createOrganization>[0] = {}) {
  const organization = await createOrganization(overrides);
  created.push(organization);
  const user = await createUser(organization);
  const workspace = await createWorkspace(organization, user.id);
  return { organization, user, workspace };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

// 指定の鍵の環境で暗号化した認証情報を持つ接続
async function connectionWith(target: Fixture, sealer: Env, plaintext: string, overrides = {}) {
  const id = uuidv7();
  const sealed = await encryptCredential(sealer, plaintext, id);
  return createConnection(target.organization, target.workspace.id, target.user.id, {
    id,
    credential_ciphertext: sealed.ciphertext,
    credential_key_version: sealed.keyVersion,
    credential_last4: plaintext.slice(-4),
    ...overrides,
  });
}

async function rowOf(target: Fixture, id: string) {
  const db = orgDb(env, target.organization.verified);
  const row = await db.first(db.statement((q) => q.selectFrom('connections').selectAll().where('id', '=', id)));
  return row!;
}

async function plainOf(target: Fixture, id: string, keys: Env) {
  const row = await rowOf(target, id);
  return decryptCredential(
    keys,
    { ciphertext: row.credential_ciphertext!, keyVersion: row.credential_key_version! },
    id,
  );
}

describe('古い版の暗号文の書き直し', () => {
  test('現行より古い版の暗号文が現行の版になり、同じ平文に復号できる。組織をまたいで書き直す', async () => {
    const a = await fixture();
    const b = await fixture();
    const first = await connectionWith(a, v1, 'github_pat_架空の1');
    const second = await connectionWith(b, v1, 'github_pat_架空の2');

    await rotateCredentialKeys(v12, NOW);

    for (const [target, row, plain] of [
      [a, first, 'github_pat_架空の1'],
      [b, second, 'github_pat_架空の2'],
    ] as const) {
      const after = await rowOf(target, row.id);
      expect(after.credential_key_version).toBe(2);
      expect(after.credential_ciphertext).not.toBe(row.credential_ciphertext);
      expect(after.credential_last4).toBe(row.credential_last4);
      expect(after.updated_at).toBe(row.updated_at);
      expect(await plainOf(target, row.id, withKeys({ '2': key(2) }))).toBe(plain);
    }
  });

  test('新しい版の暗号文、認証情報の無い接続と削除した接続は触らない。停止中の接続は書き直す', async () => {
    const target = await fixture();
    const current = await connectionWith(target, v12, 'github_pat_架空の3');
    const empty = await createConnection(target.organization, target.workspace.id, target.user.id);
    const deleted = await createConnection(target.organization, target.workspace.id, target.user.id, {
      status: 'stopped',
      stopped_reason: 'member_left',
      deleted_at: '2026-11-01T00:00:00.000Z',
    });
    const stopped = await connectionWith(target, v1, 'github_pat_架空の4', {
      status: 'stopped',
      stopped_reason: 'owner',
    });

    await rotateCredentialKeys(v12, NOW);

    expect(await rowOf(target, current.id)).toEqual(current);
    expect(await rowOf(target, empty.id)).toEqual(empty);
    expect(await rowOf(target, deleted.id)).toEqual(deleted);
    expect((await rowOf(target, stopped.id)).credential_key_version).toBe(2);
  });

  test('停止した組織の接続も書き直す', async () => {
    const target = await fixture({ suspended_at: '2026-11-01T00:00:00.000Z' });
    const row = await connectionWith(target, v1, 'github_pat_架空の5');

    await rotateCredentialKeys(v12, NOW);

    expect((await rowOf(target, row.id)).credential_key_version).toBe(2);
  });

  test('復号できない暗号文は書き換えず、ほかの行は書き直し、警告に鍵も暗号文も出さない', async () => {
    const target = await fixture();
    const lost = await connectionWith(target, v1, 'github_pat_架空の6');
    const kept = await connectionWith(target, v12, 'github_pat_架空の7');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    // 版1の鍵を外し、版3を足した
    const lost1 = withKeys({ '2': key(2), '3': key(3) });

    await rotateCredentialKeys(lost1, NOW);

    expect(await rowOf(target, lost.id)).toEqual(lost);
    expect((await rowOf(target, kept.id)).credential_key_version).toBe(3);
    const logged = JSON.stringify([...warn.mock.calls, ...info.mock.calls]);
    expect(logged).toContain('\\"skipped\\":1');
    expect(logged).not.toContain(lost.credential_ciphertext!);
    expect(logged).not.toContain(lost.id);
  });

  test('3つ以上の版を並べても、すべて最大の版へ書き直す', async () => {
    const target = await fixture();
    const old = await connectionWith(target, v1, 'github_pat_架空の8');
    const mid = await connectionWith(target, v12, 'github_pat_架空の9');

    await rotateCredentialKeys(v123, NOW);

    expect((await rowOf(target, old.id)).credential_key_version).toBe(3);
    expect((await rowOf(target, mid.id)).credential_key_version).toBe(3);
  });
});

describe('同期との両立', () => {
  test('同期の続きの位置の指紋は新しい暗号文の指紋に写り、続きを捨てさせない', async () => {
    const target = await fixture();
    const id = uuidv7();
    const sealed = await encryptCredential(v1, 'github_pat_架空の10', id);
    const stamp = await credentialStampOf(sealed.keyVersion, sealed.ciphertext);
    const state = JSON.stringify({ version: 2, credential: stamp, position: { cursor: 'c' } });
    await createConnection(target.organization, target.workspace.id, target.user.id, {
      id,
      credential_ciphertext: sealed.ciphertext,
      credential_key_version: sealed.keyVersion,
      credential_last4: '0',
      sync_state_json: state,
    });

    await rotateCredentialKeys(v12, NOW);

    const after = await rowOf(target, id);
    const parsed = JSON.parse(after.sync_state_json) as { credential: string; position: { cursor: string } };
    expect(parsed.credential).toBe(await credentialStampOf(after.credential_key_version, after.credential_ciphertext));
    expect(parsed.position).toEqual({ cursor: 'c' });
  });

  test('別の指紋の続きの位置は書き換えない', async () => {
    const target = await fixture();
    const state = JSON.stringify({ version: 2, credential: 'other' });
    const row = await connectionWith(target, v1, 'github_pat_架空の11', { sync_state_json: state });

    await rotateCredentialKeys(v12, NOW);

    expect((await rowOf(target, row.id)).sync_state_json).toBe(state);
  });

  test('読んだ後に認証情報が更新された接続は上書きしない', async () => {
    const target = await fixture();
    const row = await connectionWith(target, v1, 'github_pat_架空の12');
    const replaced = await encryptCredential(v12, 'github_pat_架空の更新', row.id);
    const db = orgDb(env, target.organization.verified);
    await db.run(
      db.statement((q) =>
        q
          .updateTable('connections')
          .set({ credential_ciphertext: replaced.ciphertext, credential_key_version: replaced.keyVersion })
          .where('id', '=', row.id),
      ),
    );
    const stale = await encryptCredential(v12, 'github_pat_架空の12', row.id);

    const changes = await rewriteCredentialForTest(env, target.organization.id, {
      id: row.id,
      from: { ciphertext: row.credential_ciphertext!, keyVersion: 1, stamp: 'x' },
      to: { ciphertext: stale.ciphertext, keyVersion: stale.keyVersion, stamp: 'y' },
    });

    expect(changes).toBe(0);
    expect(await plainOf(target, row.id, v12)).toBe('github_pat_架空の更新');
  });

  test('組織の違う接続は書き直せない', async () => {
    const a = await fixture();
    const b = await fixture();
    const row = await connectionWith(a, v1, 'github_pat_架空の13');
    const sealed = await encryptCredential(v12, 'github_pat_架空の13', row.id);

    const changes = await rewriteCredentialForTest(env, b.organization.id, {
      id: row.id,
      from: { ciphertext: row.credential_ciphertext!, keyVersion: 1, stamp: 'x' },
      to: { ciphertext: sealed.ciphertext, keyVersion: 2, stamp: 'y' },
    });

    expect(changes).toBe(0);
    expect(await rowOf(a, row.id)).toEqual(row);
  });
});

describe('進捗と予算', () => {
  test('1回の上限で止まっても、次の回に続きを書き直す', async () => {
    const target = await fixture();
    const rows = [
      await connectionWith(target, v1, 'github_pat_架空の14'),
      await connectionWith(target, v1, 'github_pat_架空の15'),
      await connectionWith(target, v1, 'github_pat_架空の16'),
    ];
    const versions = async () =>
      Promise.all(rows.map(async (row) => (await rowOf(target, row.id)).credential_key_version));
    vi.spyOn(console, 'info').mockImplementation(() => {});

    await rotateCredentialKeys(v12, NOW, { maxRewrites: 2 });
    expect((await versions()).filter((v) => v === 2)).toHaveLength(2);

    await rotateCredentialKeys(v12, NOW, { maxRewrites: 2 });
    expect(await versions()).toEqual([2, 2, 2]);
  });

  test('書き直しを終えると1日は調べ直さず、1日後に巡り直す。鍵の版が変われば先に巡る', async () => {
    const target = await fixture();
    await rotateCredentialKeys(v12, NOW);
    const late = await connectionWith(target, v1, 'github_pat_架空の17');

    await rotateCredentialKeys(v12, new Date(NOW.getTime() + HOUR));
    expect((await rowOf(target, late.id)).credential_key_version).toBe(1);

    await rotateCredentialKeys(v12, new Date(NOW.getTime() + 24 * HOUR));
    expect((await rowOf(target, late.id)).credential_key_version).toBe(2);

    const next = await connectionWith(target, v12, 'github_pat_架空の18');
    await rotateCredentialKeys(v123, new Date(NOW.getTime() + 25 * HOUR));
    expect((await rowOf(target, next.id)).credential_key_version).toBe(3);
  });

  test('壊れた進捗は先頭から巡り直す', async () => {
    const target = await fixture();
    const row = await connectionWith(target, v1, 'github_pat_架空の19');
    await env.ATTACHMENTS.put(CURSOR_KEY, '{壊れた');

    await rotateCredentialKeys(v12, NOW);

    expect((await rowOf(target, row.id)).credential_key_version).toBe(2);
  });

  test('復号できない行が残る間は、巡回を終えた印を付けない', async () => {
    const target = await fixture();
    await connectionWith(target, v1, 'github_pat_架空の20');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});

    await rotateCredentialKeys(withKeys({ '2': key(2) }), NOW);

    const stored = JSON.parse(await (await env.ATTACHMENTS.get(CURSOR_KEY))!.text()) as { completedAt: string | null };
    expect(stored.completedAt).toBeNull();
  });

  test('鍵が読めないときは例外で止め、行を書き換えない', async () => {
    const target = await fixture();
    const row = await connectionWith(target, v1, 'github_pat_架空の21');
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(rotateCredentialKeys(Object.assign({}, env, { CONNECTION_CREDENTIAL_KEYS: '' }), NOW)).rejects.toThrow(
      '接続の認証情報の鍵の入れ替えに失敗した',
    );
    expect(await rowOf(target, row.id)).toEqual(row);
  });

  test('予算の範囲外は受けない', async () => {
    await expect(rotateCredentialKeys(v12, NOW, { maxRewrites: 0 })).rejects.toThrow('範囲外');
    await expect(rotateCredentialKeys(v12, NOW, { timeBudgetMs: 60_000 })).rejects.toThrow('範囲外');
  });
});

describe('範囲と再開', () => {
  test('読み取りは、渡した組織の接続だけを返す', async () => {
    const a = await fixture();
    const b = await fixture();
    const mine = await connectionWith(a, v1, 'github_pat_架空の23');
    const other = await connectionWith(b, v1, 'github_pat_架空の24');

    const rows = await readOutdatedCredentialsForTest(env, a.organization.id, 2, '', 50);

    expect(rows.map((row) => row.id)).toEqual([mine.id]);
    expect(rows.map((row) => row.id)).not.toContain(other.id);
  });

  test('時間の予算が尽きたら書き直さず、印を付けずに位置を残す', async () => {
    const target = await fixture();
    const row = await connectionWith(target, v1, 'github_pat_架空の25');
    vi.spyOn(console, 'info').mockImplementation(() => {});

    await rotateCredentialKeys(v12, NOW, { timeBudgetMs: 0 });

    expect((await rowOf(target, row.id)).credential_key_version).toBe(1);
    const stored = JSON.parse(await (await env.ATTACHMENTS.get(CURSOR_KEY))!.text()) as { completedAt: string | null };
    expect(stored.completedAt).toBeNull();
  });

  test('調べる組織の数の上限で止まり、次の回が続きの組織から書き直す', async () => {
    const [low, high] = [await fixture(), await fixture()].sort((x, y) =>
      x.organization.id < y.organization.id ? -1 : 1,
    );
    const lowRow = await connectionWith(low!, v1, 'github_pat_架空の26');
    const highRow = await connectionWith(high!, v1, 'github_pat_架空の27');
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const versionOf = async (target: Fixture, id: string) => (await rowOf(target, id)).credential_key_version;

    // 上限1では、IDの小さい組織から1つずつ進む。前のテストの組織も並ぶので、低い側が済むまで回す
    let rounds = 0;
    while ((await versionOf(low!, lowRow.id)) === 1 && rounds++ < 100) {
      expect(await versionOf(high!, highRow.id)).toBe(1);
      await rotateCredentialKeys(v12, NOW, { maxOrganizations: 1 });
    }
    expect(await versionOf(low!, lowRow.id)).toBe(2);
    expect(await versionOf(high!, highRow.id)).toBe(1);

    while ((await versionOf(high!, highRow.id)) === 1 && rounds++ < 200) {
      await rotateCredentialKeys(v12, NOW, { maxOrganizations: 1 });
    }
    expect(await versionOf(high!, highRow.id)).toBe(2);
  });

  test('飛ばした行のある回が予算で止まると、後の回が飛ばさず終わっても印を付けない', async () => {
    const [first, second] = [await fixture(), await fixture()].sort((x, y) =>
      x.organization.id < y.organization.id ? -1 : 1,
    );
    await connectionWith(first!, v1, 'github_pat_架空の30');
    const lost = withKeys({ '1': key(9) });
    // 組織 first の行は、鍵が外れて復号できない（版1の列に別の鍵で作った暗号文）
    const bad = await connectionWith(first!, lost, 'github_pat_架空の31', {});
    expect(bad.credential_key_version).toBe(1);
    await connectionWith(second!, v1, 'github_pat_架空の32');
    await connectionWith(second!, v1, 'github_pat_架空の33');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const cursor = async () =>
      JSON.parse(await (await env.ATTACHMENTS.get(CURSOR_KEY))!.text()) as {
        completedAt: string | null;
        pending: boolean;
      };

    for (let round = 0; round < 20; round++) {
      await rotateCredentialKeys(v12, NOW, { maxRewrites: 1 });
      const stored = await cursor();
      // 先頭の組織の飛ばした行が毎回あるので、巡回を終えた印は付かない
      expect(stored.completedAt).toBeNull();
    }
  });

  test('範囲外の上限は受けない', async () => {
    for (const maxOrganizations of [0, 201, 1.5]) {
      await expect(rotateCredentialKeys(v12, NOW, { maxOrganizations })).rejects.toThrow('範囲外');
    }
  });

  test('前の回で飛ばした行は、後の回が終わっても巡回を終えた印を付けない', async () => {
    const target = await fixture();
    await connectionWith(target, v12, 'github_pat_架空の28');
    await env.ATTACHMENTS.put(
      CURSOR_KEY,
      JSON.stringify({ version: 2, organizationId: '', completedAt: null, pending: true }),
    );

    await rotateCredentialKeys(v12, NOW);

    const stored = JSON.parse(await (await env.ATTACHMENTS.get(CURSOR_KEY))!.text()) as {
      completedAt: string | null;
      pending: boolean;
    };
    expect(stored).toMatchObject({ completedAt: null, pending: false });
  });

  test('未来の時刻の印は壊れた進捗として巡り直す', async () => {
    const target = await fixture();
    const row = await connectionWith(target, v1, 'github_pat_架空の29');
    await env.ATTACHMENTS.put(
      CURSOR_KEY,
      JSON.stringify({ version: 2, organizationId: '', completedAt: '2099-01-01T00:00:00.000Z', pending: false }),
    );

    await rotateCredentialKeys(v12, NOW);

    expect((await rowOf(target, row.id)).credential_key_version).toBe(2);
  });
});

describe('定期処理の入口', () => {
  test('毎時 0 分の cron で走る', async () => {
    const target = await fixture();
    // テストの鍵は版1だけなので、版2を足した環境で走らせる
    const row = await connectionWith(target, v1, 'github_pat_架空の22');
    expect(row.credential_key_version).toBe(1);

    await worker.scheduled(createScheduledController({ scheduledTime: NOW.getTime(), cron: '0 * * * *' }), v12);

    expect((await rowOf(target, row.id)).credential_key_version).toBe(2);
  });
});
