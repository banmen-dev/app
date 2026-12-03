import { describe, expect, it } from 'vitest';
import { ganttGaps } from './gantt-insert.ts';

type Row = Parameters<typeof ganttGaps>[0][number];
const row = (id: string, kind: Row['kind'], depth = 0, previous_id?: string | null): Row => ({
  id,
  kind,
  depth,
  previous_id,
  completed_at: null,
});
const epic = row('epic', 'epic');
const nextEpic = row('next-epic', 'epic');
const child = row('child', 'story', 1);
const child2 = row('child2', 'story', 1);
const root = row('root', 'story');
const root2 = row('root2', 'story');
const subtask = row('subtask', 'task', 2);
const subtask2 = row('subtask2', 'task', 2);
const rootTask = row('root-task', 'task');
const rootTask2 = row('root-task2', 'task');

const addEpic = { kind: 'epic', parentId: null, afterId: 'epic' };
const addIssues = (parentId: string | null, afterId: string | null) =>
  ['story', 'bug', 'issueTask'].map((kind) => ({ kind, parentId, afterId }));

describe('ガントの行間の起票位置', () => {
  it.each([
    ['子のないエピックの後ろ', [epic, nextEpic], nextEpic, [addEpic]],
    ['開いたエピックの最初の子の前', [epic, child], child, addIssues('epic', null)],
    ['エピックの子どうしの間', [epic, child, child2], child2, addIssues('epic', 'child')],
    ['エピックの子どうしの間（サブタスクの後ろ）', [epic, child, subtask, child2], child2, addIssues('epic', 'child')],
    [
      'エピックの末尾の子と次のエピックの間',
      [epic, child, nextEpic],
      nextEpic,
      [addEpic, ...addIssues('epic', 'child')],
    ],
    [
      'エピックの末尾のサブタスクと次のエピックの間',
      [epic, child, subtask, nextEpic],
      nextEpic,
      [addEpic, ...addIssues('epic', 'child')],
    ],
    ['最後のエピックと最初の親なしの課題の間', [epic, child, root], root, [addEpic, ...addIssues(null, null)]],
    ['親なしの課題どうしの間', [root, root2], root2, addIssues(null, 'root')],
    ['課題と最初のサブタスクの間', [epic, child, subtask], subtask, undefined],
    ['サブタスクどうしの間', [epic, child, subtask, subtask2], subtask2, undefined],
    ['親なしのサブタスクどうしの間', [rootTask, rootTask2], rootTask2, undefined],
  ] as const)('%s', (_label, rows, below, expected) => {
    expect(ganttGaps(rows, new Set()).get(below.id)?.positions).toEqual(expected);
  });

  it('下の行の種類と親を控え、送信前に同じ親にいることを確かめられる', () => {
    const gaps = ganttGaps([epic, child, nextEpic, root], new Set());
    expect(gaps.get(child.id)?.following).toEqual({ id: child.id, kind: 'story', parentId: epic.id });
    expect(gaps.get(nextEpic.id)?.following).toEqual({ id: nextEpic.id, kind: 'epic', parentId: null });
    expect(gaps.get(root.id)?.following).toEqual({ id: root.id, kind: 'story', parentId: null });
  });

  it('折り畳んだエピックと次のエピックの間はエピックだけを選べる', () => {
    expect(ganttGaps([epic, nextEpic], new Set([epic.id])).get(nextEpic.id)?.positions).toEqual([addEpic]);
  });

  it('完了したエピックの配下には作れず、次のエピックとの境目ではエピックだけを作れる', () => {
    const done = { ...epic, completed_at: '2026-12-03' };
    const gaps = ganttGaps([done, child, child2, nextEpic], new Set());
    expect(gaps.has(child.id)).toBe(false);
    expect(gaps.has(child2.id)).toBe(false);
    expect(gaps.get(nextEpic.id)?.positions).toEqual([addEpic]);
  });

  it('表示期間外の直前の兄弟は、上に同じ親の行が見えていないときに使う', () => {
    const firstVisibleChild = { ...child, previous_id: 'hidden-child' };
    const secondVisibleChild = { ...child2, previous_id: 'another-hidden-child' };
    const firstVisibleRoot = { ...root, previous_id: 'hidden-root' };
    const gaps = ganttGaps([epic, firstVisibleChild, secondVisibleChild, firstVisibleRoot], new Set());
    expect(gaps.get(child.id)?.positions).toEqual(addIssues('epic', 'hidden-child'));
    expect(gaps.get(child2.id)?.positions).toEqual(addIssues('epic', 'child'));
    expect(gaps.get(root.id)?.positions).toEqual([addEpic, ...addIssues(null, 'hidden-root')]);
  });
});
