import { describe, expect, test } from 'vitest';
import { isStartAfterDue } from './start-on.ts';

const detail = { path: 'start_on', code: 'start_after_due', message: '開始日は期日以前の日付にする' };

describe('isStartAfterDue', () => {
  test('400 の invalid_input で、details の先頭の path が start_on なら真', () => {
    expect(isStartAfterDue(400, { code: 'invalid_input', message: '入力が正しくありません', details: [detail] })).toBe(
      true,
    );
  });

  test('ほかの欄の 400、400 以外、details の無い失敗は偽', () => {
    const other = { path: 'title', code: 'too_small', message: '短い' };
    expect(isStartAfterDue(400, { code: 'invalid_input', message: 'x', details: [other] })).toBe(false);
    expect(isStartAfterDue(409, { code: 'invalid_input', message: 'x', details: [detail] })).toBe(false);
    expect(isStartAfterDue(400, { code: 'invalid_input', message: 'x' })).toBe(false);
    expect(isStartAfterDue(400, { code: 'conflict', message: 'x', details: [detail] })).toBe(false);
    expect(isStartAfterDue(400, { code: 'invalid_input', message: 'x', details: [] })).toBe(false);
    expect(isStartAfterDue(0, null)).toBe(false);
  });
});
