// 属性のチップ（AttrChip）の絞り込みの欄。見本（design/kit.js の担当の窓）も同じ規則で絞り込み、Enter で選ぶ
export type AttrOption = { value: string; text: string };

// 欄に打った文字から、絞り込みに使う文字を作る（前後の空白を除き、大文字と小文字を区別しないよう小文字にする）。
// 下の2つの関数の needle は、この関数を通したものを渡す
export function attrSearchNeedle(query: string): string {
  return query.trim().toLocaleLowerCase();
}

// needle を含む候補だけを残す。空なら全部
export function filterAttrOptions<T extends AttrOption>(options: readonly T[], needle: string): readonly T[] {
  return needle === '' ? options : options.filter((option) => option.text.toLocaleLowerCase().includes(needle));
}

// 打った後の Enter で選ぶ候補。空の欄では選ばない（開いた直後の反射の Enter で値を替えないため）。
// 当たった候補に値のある項目（人）があればその先頭を、無ければ値の無い項目（担当なし）を選ぶ
// （「ミ」のように担当なしと人の両方に当たる入力で、担当を外さないため）
export function attrEnterChoice<T extends AttrOption>(shown: readonly T[], needle: string): T | undefined {
  if (needle === '') return undefined;
  return shown.find(({ value }) => value !== '') ?? shown[0];
}
