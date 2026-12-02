// 0053 の適用前の実スキーマから、値と外部キーを保って3列を落とせるか確かめる。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { withEpicRewardTier } from './legacy-seed.ts';
import { fillSeedDates } from './seed-dates.ts';

const directory = new URL('../migrations/', import.meta.url);
const target = '0053_drop_epics_unused_columns.sql';

test('0053 はエピックの使わない列だけを落とし、残りの値・子の行・索引を保つ', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON');
    for (const file of readdirSync(directory)
      .filter((name) => name.endsWith('.sql') && name < target)
      .sort()) {
      db.exec(`BEGIN;\n${readFileSync(new URL(file, directory), 'utf8')}\nCOMMIT;`);
    }
    const seed = readFileSync(new URL('../seed/data.sql', import.meta.url), 'utf8');
    db.exec(withEpicRewardTier(fillSeedDates(seed, new Date('2026-11-02T12:00:00Z'))));
    const epicId = '019a0000-0000-7000-8000-000000000b01';
    const canceledId = '019a0000-0000-7000-8000-000000000b02';
    db.prepare(
      `UPDATE epics SET
        category_id = (SELECT id FROM categories WHERE workspace_id = epics.workspace_id LIMIT 1),
        start_on = '2026-11-01', link_url = 'https://example.com/epic',
        created_by = '019a0000-0000-7000-8000-000000000302',
        completed_at = '2026-11-01T00:00:00.000Z',
        completed_by = '019a0000-0000-7000-8000-000000000313',
        updated_at = '2026-11-01T00:00:00.000Z', deleted_at = '2026-11-02T00:00:00.000Z'
      WHERE id = ?`,
    ).run(epicId);
    db.prepare(
      `INSERT INTO epics (
        id, workspace_id, title, reward_tier, requester_user_id, created_by, canceled_at, canceled_by,
        position, created_at, updated_at
      )
      SELECT ?, workspace_id, '中止したエピック', 'small', requester_user_id, created_by, updated_at, created_by,
        'a8', created_at, updated_at FROM epics WHERE id = ?`,
    ).run(canceledId, epicId);

    const epics = () => db.prepare('SELECT * FROM epics ORDER BY id').all();
    const childStories = () => db.prepare('SELECT id, epic_id FROM stories WHERE epic_id = ? ORDER BY id').all(epicId);
    const indexes = () =>
      db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'epics' ORDER BY name").all();
    const previous = epics();
    const previousChildren = childStories();
    const previousIndexes = indexes();
    assert.ok(previous.length >= 2);
    assert.ok(previousChildren.length > 0);
    const completed = previous.find((row) => row.id === epicId);
    assert.ok(completed);
    assert.equal(new Set([completed.requester_user_id, completed.created_by, completed.completed_by]).size, 3);
    assert.notEqual(completed.created_at, completed.updated_at);
    assert.throws(
      () => db.prepare('UPDATE epics SET canceled_at = updated_at WHERE id = ?').run(epicId),
      /CHECK constraint failed/,
    );

    db.exec(`BEGIN;\n${readFileSync(new URL(target, directory), 'utf8')}\nCOMMIT;`);

    const removed = new Set(['reward_tier', 'canceled_at', 'canceled_by']);
    assert.deepEqual(
      epics().map((row) => ({ ...row })),
      previous.map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => !removed.has(column)))),
    );
    assert.deepEqual(childStories(), previousChildren);
    assert.deepEqual(
      indexes(),
      previousIndexes.filter((index) => index.name !== 'epics_canceled_by'),
    );
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
});
