import { env } from 'cloudflare:workers';
import { expect, test } from 'vitest';
import { orgDb } from '../../src/server/db/index.ts';
import { sourcePayloadStatementForTest } from '../../src/server/db/testing.ts';
import { createOrganization, createTask, createUser, createWorkspace } from '../factories.ts';
import { serializeSourcePayload } from '../../src/server/import/source-payload.ts';

const limit = 512 * 1024;

test('512 KiB ちょうどの応答は切り詰めない', () => {
  const bodyBytes = limit - '{"body":""}'.length;
  const body = 'あ'.repeat(Math.floor(bodyBytes / 3)) + 'a'.repeat(bodyBytes % 3);
  const json = JSON.stringify({ body });
  expect(new TextEncoder().encode(json).byteLength).toBe(limit);
  expect(serializeSourcePayload({ body }, 0)).toEqual({
    json,
    bytes: limit,
    generation: 0,
    isTruncated: 0,
  });
});

test('大きい付随項目を落とし、収まる本文とラベルを元の順で残す', () => {
  const body = 'あ'.repeat(130_000);
  const labels = [{ name: '確認' }];
  const payload = { id: 1, body, extra: 'a'.repeat(150_000), labels, title: '架空の題' };
  const json = JSON.stringify({ id: 1, body, labels, title: '架空の題' });
  expect(serializeSourcePayload(payload, 1)).toEqual({
    json,
    bytes: new TextEncoder().encode(json).byteLength,
    generation: 1,
    isTruncated: 1,
  });
});

test('本文とラベルだけでも上限を超えると大きい項目を落とす', () => {
  const body = 'a'.repeat(320_000);
  const labels = [{ name: 'あ'.repeat(70_000) }];
  const json = JSON.stringify({ labels });
  expect(serializeSourcePayload({ body, labels }, 1)).toEqual({
    json,
    bytes: new TextEncoder().encode(json).byteLength,
    generation: 1,
    isTruncated: 1,
  });
});

test('どの項目も単独で収まらない場合は空の JSON を書く', () => {
  expect(serializeSourcePayload({ body: 'あ'.repeat(175_000), title: 'a'.repeat(limit) }, 1)).toEqual({
    json: '{}',
    bytes: 2,
    generation: 1,
    isTruncated: 1,
  });
});

test('応答の書き込みは別ワークスペースまたは別組織のタスクを拒む', async () => {
  const organization = await createOrganization();
  const otherOrganization = await createOrganization();
  const owner = await createUser(organization);
  const otherOwner = await createUser(otherOrganization);
  const workspace = await createWorkspace(organization, owner.id);
  const otherWorkspace = await createWorkspace(organization, owner.id);
  const otherOrganizationWorkspace = await createWorkspace(otherOrganization, otherOwner.id);
  const task = await createTask(organization, workspace.id, owner.id, { is_imported: 1 });
  const otherTask = await createTask(organization, otherWorkspace.id, owner.id, { is_imported: 1 });
  const otherOrganizationTask = await createTask(otherOrganization, otherOrganizationWorkspace.id, otherOwner.id, {
    is_imported: 1,
  });
  const db = orgDb(env, organization.verified);
  const payload = serializeSourcePayload({ body: '架空の本文' }, 0)!;
  const at = '2026-12-01T00:00:00.000Z';
  const results = await db.batch([
    sourcePayloadStatementForTest(db, workspace.id, task.id, payload, at),
    sourcePayloadStatementForTest(db, workspace.id, otherTask.id, payload, at),
    sourcePayloadStatementForTest(db, otherOrganizationWorkspace.id, otherOrganizationTask.id, payload, at),
  ]);
  expect(results.map(({ changes }) => changes)).toEqual([1, 0, 0]);
});
