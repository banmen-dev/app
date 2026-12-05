import { describe, expect, test } from 'vitest';
import { attrEnterChoice, filterAttrOptions } from './attr-chip-search.ts';

const options = [
  { value: '', text: '担当なし' },
  { value: 'minato', text: 'ミナト（自分）' },
  { value: 'haruka', text: 'ハルカ' },
];

describe('filterAttrOptions', () => {
  test('打った文字を含む候補だけを残し、大文字と小文字を区別しない。空なら全部', () => {
    expect(filterAttrOptions(options, '')).toBe(options);
    expect(filterAttrOptions(options, 'ハル').map(({ value }) => value)).toEqual(['haruka']);
    expect(filterAttrOptions([{ value: 'a', text: 'Alice' }], 'ali').map(({ value }) => value)).toEqual(['a']);
  });
});

describe('attrEnterChoice', () => {
  test('担当なしと人の両方に当たるときは、人の先頭を選ぶ', () => {
    const both = [
      { value: '', text: '担当なし（ミ）' },
      { value: 'minato', text: 'ミナト' },
    ];
    expect(attrEnterChoice(filterAttrOptions(both, 'ミ'), 'ミ')?.value).toBe('minato');
  });

  test('人に当たらなければ担当なしを選ぶ', () => {
    expect(attrEnterChoice(filterAttrOptions(options, '担当'), '担当')?.value).toBe('');
  });

  test('空の欄と、何にも当たらないときは選ばない', () => {
    expect(attrEnterChoice(options, '')).toBeUndefined();
    expect(attrEnterChoice(filterAttrOptions(options, 'ソラ'), 'ソラ')).toBeUndefined();
  });
});
