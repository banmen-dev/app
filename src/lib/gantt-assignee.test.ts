import { describe, expect, test } from 'vitest';
import { assigneeOptions, assigneePeople } from './gantt-assignee.ts';

const labels = {
  unassigned: '担当なし',
  me: (name: string) => `${name}（自分）`,
  left: (name: string) => `${name}（離脱済み）`,
};
const haruka = { id: 'haruka', name: 'ハルカ' };
const minato = { id: 'minato', name: 'ミナト' };
const sora = { id: 'sora', name: 'ソラ' };

describe('assigneeOptions', () => {
  test('担当なし、自分、ほかの人（候補の順）の順に並べ、自分が候補の後ろにいても2番目に置く', () => {
    const people = assigneePeople([haruka, sora, minato], null);
    expect(assigneeOptions(people, 'minato', labels)).toEqual([
      { value: '', text: '担当なし' },
      { value: 'minato', text: 'ミナト（自分）' },
      { value: 'haruka', text: 'ハルカ' },
      { value: 'sora', text: 'ソラ' },
    ]);
  });

  test('自分が候補にいない（所属しない管理者）ときは、自分の行を置かない', () => {
    const people = assigneePeople([haruka], null);
    expect(assigneeOptions(people, 'minato', labels)).toEqual([
      { value: '', text: '担当なし' },
      { value: 'haruka', text: 'ハルカ' },
    ]);
  });

  test('候補を読めていないときは、今の担当だけを抜けた人と言わずに置く', () => {
    const people = assigneePeople(null, haruka);
    expect(people).toEqual([{ id: 'haruka', name: 'ハルカ', left: false }]);
    expect(assigneeOptions(people, 'minato', labels)).toEqual([
      { value: '', text: '担当なし' },
      { value: 'haruka', text: 'ハルカ' },
    ]);
  });

  test('候補を読めて空（[]）なら、今の担当は抜けた人。担当が無ければ担当なしだけを置く', () => {
    expect(assigneePeople([], haruka)).toEqual([{ id: 'haruka', name: 'ハルカ', left: true }]);
    expect(assigneeOptions(assigneePeople([], null), 'minato', labels)).toEqual([{ value: '', text: '担当なし' }]);
  });

  test('候補を読めて、その中にいない今の担当は抜けた人。自分が抜けたときも、自分の行に印を付ける', () => {
    expect(assigneeOptions(assigneePeople([haruka], sora), null, labels)).toEqual([
      { value: '', text: '担当なし' },
      { value: 'haruka', text: 'ハルカ' },
      { value: 'sora', text: 'ソラ（離脱済み）' },
    ]);
    expect(assigneeOptions(assigneePeople([haruka], minato), 'minato', labels)).toEqual([
      { value: '', text: '担当なし' },
      { value: 'minato', text: 'ミナト（離脱済み）（自分）' },
      { value: 'haruka', text: 'ハルカ' },
    ]);
  });
});
