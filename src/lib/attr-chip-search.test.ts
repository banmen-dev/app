import { describe, expect, test } from 'vitest';
import { attrEnterChoice, attrSearchNeedle, filterAttrOptions } from './attr-chip-search.ts';

const options = [
  { value: '', text: '担当なし' },
  { value: 'minato', text: 'ミナト（自分）' },
  { value: 'haruka', text: 'ハルカ' },
];

describe('attrSearchNeedle', () => {
  test('前後の空白を除いて小文字にする。空白だけなら空', () => {
    expect(attrSearchNeedle('  ALi ')).toBe('ali');
    expect(attrSearchNeedle('   ')).toBe('');
  });
});

describe('filterAttrOptions', () => {
  test('打った文字を含む候補だけを残し、大文字と小文字を区別しない。空なら全部', () => {
    expect(filterAttrOptions(options, '')).toBe(options);
    expect(filterAttrOptions(options, 'ハル').map(({ value }) => value)).toEqual(['haruka']);
    expect(
      filterAttrOptions([{ value: 'a', text: 'Alice' }], attrSearchNeedle('ALI')).map(({ value }) => value),
    ).toEqual(['a']);
  });
});

describe('attrEnterChoice', () => {
  test('担当なしと人の両方に当たるときは、当たった人のうち先頭を選ぶ', () => {
    const both = [
      { value: '', text: '担当なし（ミ）' },
      { value: 'minato', text: 'ミナト' },
      { value: 'misaki', text: 'ミサキ' },
      { value: 'haruka', text: 'ハルカ' },
    ];
    const shown = filterAttrOptions(both, 'ミ');
    expect(shown.map(({ value }) => value)).toEqual(['', 'minato', 'misaki']);
    expect(attrEnterChoice(shown, 'ミ')?.value).toBe('minato');
  });

  test('人に当たらなければ担当なしを選ぶ', () => {
    expect(attrEnterChoice(filterAttrOptions(options, '担当'), '担当')?.value).toBe('');
  });

  test('空の欄（空白だけを含む）と、何にも当たらないときは選ばない', () => {
    expect(attrEnterChoice(options, '')).toBeUndefined();
    expect(attrEnterChoice(options, attrSearchNeedle('  '))).toBeUndefined();
    expect(attrEnterChoice(filterAttrOptions(options, 'ソラ'), 'ソラ')).toBeUndefined();
  });
});
