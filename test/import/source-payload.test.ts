import { expect, test } from 'vitest';
import { serializeSourcePayload } from '../../src/server/import/source-payload.ts';

const limit = 512 * 1024;

test('512 KiB ちょうどの応答は切り詰めない', () => {
  const body = 'a'.repeat(limit - '{"body":""}'.length);
  expect(serializeSourcePayload({ body }, 0)).toEqual({
    json: JSON.stringify({ body }),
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
