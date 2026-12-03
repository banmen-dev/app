import type { GanttRow } from './gantt-display.ts';

export const ganttIssueKinds = ['story', 'bug', 'issueTask'] as const;
export type GanttInsertKind = 'epic' | (typeof ganttIssueKinds)[number];
export type GanttInsertPosition = {
  kind: GanttInsertKind;
  parentId: string | null;
  afterId: string | null;
};
export type GanttFollowingRow = {
  id: string;
  kind: 'epic' | 'story';
  parentId: string | null;
};
export type GanttGap = {
  aboveId: string;
  belowId: string;
  positions: GanttInsertPosition[];
  following: GanttFollowingRow;
};

type Row = Pick<GanttRow, 'id' | 'kind' | 'depth' | 'completed_at' | 'previous_id'>;

// 表示中の行だけを走査し、表示期間外の直前の兄弟は previous_id から補う。
export function ganttGaps(rows: readonly Row[], collapsed: ReadonlySet<string>): Map<string, GanttGap> {
  const gaps = new Map<string, GanttGap>();
  let above: Row | undefined;
  let epic: Row | undefined;
  let issue: Row | undefined;

  for (const below of rows) {
    if (above && below.kind !== 'task') {
      const positions: GanttInsertPosition[] = [];
      const addEpic = () => {
        if (epic) positions.push({ kind: 'epic', parentId: null, afterId: epic.id });
      };
      const addIssues = (parentId: string | null, afterId: string | null) => {
        for (const kind of ganttIssueKinds) positions.push({ kind, parentId, afterId });
      };

      if (below.kind === 'epic') {
        addEpic();
        if (epic?.completed_at === null && !collapsed.has(epic.id) && issue?.depth === 1) {
          addIssues(epic.id, issue.id);
        }
      } else if (below.depth === 0) {
        if (epic) addEpic();
        addIssues(null, issue?.depth === 0 ? issue.id : (below.previous_id ?? null));
      } else if (epic?.completed_at === null && !collapsed.has(epic.id)) {
        addIssues(epic.id, issue?.id ?? below.previous_id ?? null);
      }

      if (positions.length > 0) {
        gaps.set(below.id, {
          aboveId: above.id,
          belowId: below.id,
          positions,
          following: { id: below.id, kind: below.kind, parentId: below.depth === 1 ? (epic?.id ?? null) : null },
        });
      }
    }

    if (below.kind === 'epic') {
      epic = below;
      issue = undefined;
    } else if (below.kind === 'story') {
      if (below.depth === 0) epic = undefined;
      issue = below;
    }
    above = below;
  }
  return gaps;
}
