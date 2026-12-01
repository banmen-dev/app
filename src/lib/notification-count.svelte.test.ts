import { expect, test } from 'vitest';
import { NotificationCount } from './notification-count.svelte.ts';

test('枠の読み込みが遅れても一覧と既読後の件数を保つ', () => {
  const count = new NotificationCount();
  const receiveShell = count.observe();
  expect(count.count).toBeNull();
  count.observe()(2);
  receiveShell(1);
  expect(count.count).toBe(2);

  const receiveList = count.observe();
  count.afterWrite(0);
  receiveList(2);
  expect(count.count).toBe(0);
  count.observe()(1);
  expect(count.count).toBe(1);
});

test('同じ組織の既読保存を直列化し、次の一覧は保存完了を待てる', async () => {
  const count = new NotificationCount();
  const finish = count.beginWrite();
  expect(finish).not.toBeNull();
  expect(count.beginWrite()).toBeNull();
  expect(count.pendingWrite).not.toBeNull();
  const waiting = count.pendingWrite;
  finish?.();
  await waiting;
  expect(count.pendingWrite).toBeNull();
  count.beginWrite()?.();
});

test('旧版の既読応答では表示中の件数から1件減らす', () => {
  const count = new NotificationCount();
  count.afterWrite(undefined);
  expect(count.count).toBeNull();
  count.observe()(1);
  count.afterWrite(undefined);
  expect(count.count).toBe(0);
});
